"use strict";

const MAX_MESSAGE_BYTES = 256 * 1024;
const MAX_ACTIVE_CONNECTIONS = 20;
const WINDOW_MS = 60_000;
const MAX_CONNECTIONS_PER_WINDOW = 10;
const UPSTREAM_HANDSHAKE_TIMEOUT_MS = 15_000;
const CLIENT_SETUP_TIMEOUT_MS = 15_000;
const UPSTREAM_SETUP_TIMEOUT_MS = 12_000;
const CLOSE_GRACE_MS = 1_000;
const MAX_PENDING_MESSAGES = 8;

function writeHttpError(socket, status, message) {
  if (socket.destroyed) return;
  const body = `${message}\n`;
  socket.end(
    `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
  );
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnlyKeys(value, allowed) {
  return Object.keys(value).every(key => allowed.has(key));
}

function validateSetup(setup) {
  if (!isRecord(setup)) return false;
  if (setup.model !== undefined && (typeof setup.model !== "string" || setup.model.length > 160)) return false;
  const allowedSetupKeys = new Set([
    "model", "generationConfig", "systemInstruction",
    "inputAudioTranscription", "outputAudioTranscription"
  ]);
  if (!hasOnlyKeys(setup, allowedSetupKeys)) return false;

  if (setup.generationConfig !== undefined) {
    if (!isRecord(setup.generationConfig)) return false;
    const allowedGenerationKeys = new Set([
      "responseModalities", "speechConfig", "temperature", "topP",
      "topK", "maxOutputTokens"
    ]);
    if (!hasOnlyKeys(setup.generationConfig, allowedGenerationKeys)) return false;
    const generation = setup.generationConfig;
    if (generation.responseModalities !== undefined && (!Array.isArray(generation.responseModalities) || generation.responseModalities.length < 1 || generation.responseModalities.length > 2 || generation.responseModalities.some(value => !["AUDIO", "TEXT"].includes(value)))) return false;
    if (generation.temperature !== undefined && (typeof generation.temperature !== "number" || !Number.isFinite(generation.temperature) || generation.temperature < 0 || generation.temperature > 2)) return false;
    if (generation.topP !== undefined && (typeof generation.topP !== "number" || !Number.isFinite(generation.topP) || generation.topP < 0 || generation.topP > 1)) return false;
    if (generation.topK !== undefined && (!Number.isInteger(generation.topK) || generation.topK < 1 || generation.topK > 1000)) return false;
    if (generation.maxOutputTokens !== undefined && (!Number.isInteger(generation.maxOutputTokens) || generation.maxOutputTokens < 1 || generation.maxOutputTokens > 8192)) return false;
    const speech = setup.generationConfig.speechConfig;
    if (speech !== undefined) {
      if (!isRecord(speech) || !hasOnlyKeys(speech, new Set(["voiceConfig"]))) return false;
      if (speech.voiceConfig !== undefined) {
        if (!isRecord(speech.voiceConfig) || !hasOnlyKeys(speech.voiceConfig, new Set(["prebuiltVoiceConfig"]))) return false;
        const prebuilt = speech.voiceConfig.prebuiltVoiceConfig;
        if (prebuilt !== undefined && (!isRecord(prebuilt) || !hasOnlyKeys(prebuilt, new Set(["voiceName"])) || typeof prebuilt.voiceName !== "string" || prebuilt.voiceName.length < 1 || prebuilt.voiceName.length > 64)) return false;
      }
    }
  }

  if (setup.systemInstruction !== undefined) {
    const instruction = setup.systemInstruction;
    if (!isRecord(instruction) || !hasOnlyKeys(instruction, new Set(["parts"])) || !Array.isArray(instruction.parts) || instruction.parts.length < 1 || instruction.parts.length > 16) return false;
    for (const part of instruction.parts) {
      if (!isRecord(part) || !hasOnlyKeys(part, new Set(["text"])) || typeof part.text !== "string" || part.text.length > 8_000) return false;
    }
  }

  for (const key of ["inputAudioTranscription", "outputAudioTranscription"]) {
    if (setup[key] !== undefined && (!isRecord(setup[key]) || Object.keys(setup[key]).length !== 0)) return false;
  }
  return true;
}

function attachGeminiLiveProxy(server, {
  WebSocket,
  WebSocketServer,
  apiKey,
  model = "gemini-3.8-live",
  allowedOrigins = new Set(),
  clientSetupTimeoutMs = CLIENT_SETUP_TIMEOUT_MS,
  upstreamSetupTimeoutMs = UPSTREAM_SETUP_TIMEOUT_MS,
  handshakeTimeoutMs = UPSTREAM_HANDSHAKE_TIMEOUT_MS
} = {}) {
  if (!WebSocket || !WebSocketServer) throw new TypeError("WebSocket dependencies are required.");

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  let activeConnections = 0;
  let windowStartedAt = Date.now();
  let windowConnectionCount = 0;

  const takeSlot = () => {
    const now = Date.now();
    if (now - windowStartedAt >= WINDOW_MS) {
      windowStartedAt = now;
      windowConnectionCount = 0;
    }
    if (windowConnectionCount >= MAX_CONNECTIONS_PER_WINDOW || activeConnections >= MAX_ACTIVE_CONNECTIONS) return false;
    windowConnectionCount++;
    return true;
  };

  server.on("upgrade", (req, socket, head) => {
    let pathname;
    try { pathname = new URL(req.url, "http://localhost").pathname; }
    catch { return writeHttpError(socket, "400 Bad Request", "Invalid request."); }

    if (pathname !== "/api/gemini/live") return socket.destroy();
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) return writeHttpError(socket, "403 Forbidden", "Origin not allowed.");
    if (!apiKey) return writeHttpError(socket, "503 Service Unavailable", "Gemini Live is not configured.");
    if (!takeSlot()) return writeHttpError(socket, "429 Too Many Requests", "Too many Live sessions.");

    wss.handleUpgrade(req, socket, head, client => {
      activeConnections++;
      let released = false;
      let closed = false;
      let setupSeen = false;
      let setupComplete = false;
      let setupSentUpstream = false;
      let closeInitiator = null;
      let upstream;
      const pending = [];
      let clientSetupTimer;
      let upstreamSetupTimer;
      let handshakeTimer;
      let forceCloseTimer;

      const clearTimer = name => {
        if (name === "clientSetup") { clearTimeout(clientSetupTimer); clientSetupTimer = undefined; }
        if (name === "upstreamSetup") { clearTimeout(upstreamSetupTimer); upstreamSetupTimer = undefined; }
        if (name === "handshake") { clearTimeout(handshakeTimer); handshakeTimer = undefined; }
        if (name === "forceClose") { clearTimeout(forceCloseTimer); forceCloseTimer = undefined; }
      };
      const release = () => {
        if (released) return;
        released = true;
        activeConnections = Math.max(0, activeConnections - 1);
      };
      const terminate = socketLike => {
        try {
          if (socketLike && typeof socketLike.terminate === "function") socketLike.terminate();
          else if (socketLike && socketLike.readyState < WebSocket.CLOSING) socketLike.close();
        } catch {}
      };
      const closePair = (code = 1000, reason = "Session closed") => {
        if (closed) return;
        closeInitiator = closeInitiator || "relay";
        closed = true;
        clearTimer("clientSetup");
        clearTimer("upstreamSetup");
        clearTimer("handshake");
        pending.length = 0;
        release();
        try { if (upstream && upstream.readyState < WebSocket.CLOSING) upstream.close(code, reason); } catch {}
        try { if (client && client.readyState < WebSocket.CLOSING) client.close(code, reason); } catch {}
        forceCloseTimer = setTimeout(() => {
          terminate(upstream);
          terminate(client);
        }, CLOSE_GRACE_MS);
        forceCloseTimer.unref?.();
      };
      const sendSetupError = (message, code) => {
        if (closed) return;
        let safeMessage = typeof message === "string"
          ? message
          : "Google rejected the Gemini Live setup.";
        if (apiKey) safeMessage = safeMessage.split(apiKey).join("[redacted]");
        safeMessage = safeMessage
          .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]")
          .slice(0, 500);
        const safeCode = (typeof code === "string" || typeof code === "number")
          ? String(code).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80)
          : "";
        const payload = JSON.stringify({
          error: {
            message: safeMessage,
            ...(safeCode ? { code: safeCode } : {})
          }
        });
        if (client.readyState === WebSocket.OPEN) {
          try {
            client.send(payload);
          } catch {}
        }
        closePair(1011, "Gemini Live setup failed.");
      };
      const scheduleForceClose = target => {
        clearTimer("forceClose");
        forceCloseTimer = setTimeout(() => terminate(target), CLOSE_GRACE_MS);
        forceCloseTimer.unref?.();
      };
      const logUpstreamDiagnostic = (event, details = {}) => {
        try {
          console.warn(JSON.stringify({
            evt: "gemini_live_upstream",
            event,
            ...details
          }));
        } catch {}
      };

      const startUpstreamSetupTimer = () => {
        clearTimer("upstreamSetup");
        upstreamSetupTimer = setTimeout(() => {
          logUpstreamDiagnostic("setup_timeout", {
            timeoutMs: upstreamSetupTimeoutMs
          });
          sendSetupError("Gemini Live upstream setup timed out. Google did not complete setup before the server timeout.", "UPSTREAM_SETUP_TIMEOUT");
        }, upstreamSetupTimeoutMs);
        upstreamSetupTimer.unref?.();
      };

      clientSetupTimer = setTimeout(() => closePair(1008, "Gemini setup was not received."), clientSetupTimeoutMs);
      clientSetupTimer.unref?.();

      try {
        const endpoint = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
        upstream = new WebSocket(endpoint, {
          headers: { "x-goog-api-key": apiKey },
          maxPayload: MAX_MESSAGE_BYTES,
          handshakeTimeout: handshakeTimeoutMs
        });
      } catch {
        closePair(1011, "Upstream connection failed.");
        return;
      }

      handshakeTimer = setTimeout(() => closePair(1011, "Gemini connection timed out."), handshakeTimeoutMs + 1_000);
      handshakeTimer.unref?.();

      const relayClientMessage = raw => {
        let message;
        try {
          const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
          message = JSON.parse(text);
        } catch {
          closePair(1007, "Invalid JSON.");
          return;
        }
        if (!isRecord(message)) return closePair(1008, "Invalid message.");

        if (Object.prototype.hasOwnProperty.call(message, "setup")) {
          if (Object.keys(message).length !== 1 || setupSeen || !validateSetup(message.setup)) return closePair(1008, "Invalid setup.");
          setupSeen = true;
          clearTimer("clientSetup");
          message.setup.model = `models/${String(model).replace(/^models\//, "")}`;
          message.setup.generationConfig = {
            ...(message.setup.generationConfig || {}),
            responseModalities: ["AUDIO"]
          };
        } else {
          const keys = Object.keys(message);
          const allowedMessageKey = keys.length === 1 && ["realtimeInput", "clientContent", "toolResponse"].includes(keys[0]);
          if (!setupSeen || !allowedMessageKey || !isRecord(message[keys[0]])) return closePair(1008, "Unsupported Live message.");
        }

        const encoded = JSON.stringify(message);
        if (Buffer.byteLength(encoded) > MAX_MESSAGE_BYTES) return closePair(1009, "Message too large.");
        if (upstream.readyState === WebSocket.OPEN) {
          try { upstream.send(encoded); }
          catch { closePair(1011, "Upstream send failed."); return; }
          if (message.setup) {
            setupSentUpstream = true;
            startUpstreamSetupTimer();
          }
        } else if (pending.length < MAX_PENDING_MESSAGES) {
          pending.push(encoded);
        } else {
          closePair(1008, "Upstream is not ready.");
        }
      };

      client.on("message", (data, isBinary) => {
        if (closed) return;
        if (isBinary) return closePair(1003, "Text messages only.");
        relayClientMessage(data);
      });

      upstream.on("open", () => {
        if (closed) return terminate(upstream);
        clearTimer("handshake");
        while (pending.length && upstream.readyState === WebSocket.OPEN && !closed) {
          const encoded = pending.shift();
          try { upstream.send(encoded); }
          catch { closePair(1011, "Upstream send failed."); return; }
          try {
            if (JSON.parse(encoded).setup) {
              setupSentUpstream = true;
              if (!setupComplete && !upstreamSetupTimer) startUpstreamSetupTimer();
            }
          } catch {}
        }
      });

      upstream.on("message", (data, isBinary) => {
        if (closed) return;
        if (!setupComplete) {
          try {
            const parsed = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : String(data));
            if (parsed && parsed.setupComplete) {
              setupComplete = true;
              clearTimer("upstreamSetup");
            }
            if (parsed && parsed.error) {
              const upstreamError = isRecord(parsed.error) ? parsed.error : {};
              return sendSetupError(
                upstreamError.message || "Google rejected the Gemini Live setup.",
                upstreamError.status || upstreamError.code
              );
            }
          } catch {}
        }
        if (client.readyState === WebSocket.OPEN) {
          // Gemini Live sends JSON inside binary frames. Relay as text so every client
          // (browser Blob handling, Android WebView) receives a plain string.
          try {
            if (isBinary && Buffer.isBuffer(data)) client.send(data.toString("utf8"), { binary: false });
            else client.send(data, { binary: isBinary });
          }
          catch { closePair(1011, "Client send failed."); }
        }
      });

      upstream.on("unexpected-response", (_request, response) => {
        const status = Number(response.statusCode) || 0;
        const contentType = typeof response.headers?.["content-type"] === "string"
          ? response.headers["content-type"].slice(0, 100)
          : "";

        logUpstreamDiagnostic("handshake_rejected", {
          httpStatus: status,
          contentType
        });

        let body = "";
        let bodyBytes = 0;
        let settled = false;

        const finishResponse = () => {
          if (settled) return;
          settled = true;

          let detail = "";
          try {
            const parsed = JSON.parse(body);
            if (isRecord(parsed?.error) && typeof parsed.error.message === "string") {
              detail = parsed.error.message.slice(0, 300);
            }
          } catch {}

          const message = `Google Gemini Live handshake rejected (HTTP ${status || "unknown"})${detail ? `: ${detail}` : ""}`;
          sendSetupError(message, `GOOGLE_HTTP_${status || "ERROR"}`);
        };

        response.on("data", chunk => {
          if (bodyBytes >= 8192) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
          const remaining = 8192 - bodyBytes;
          const part = buffer.subarray(0, remaining);
          body += part.toString("utf8");
          bodyBytes += part.length;
        });
        response.on("end", finishResponse);
        response.on("error", () => {
          logUpstreamDiagnostic("handshake_response_read_error", {
            httpStatus: status
          });
          finishResponse();
        });
      });

      upstream.on("error", error => {
        const name = typeof error?.name === "string"
          ? error.name.slice(0, 80)
          : "Error";
        const code = typeof error?.code === "string"
          ? error.code.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80)
          : "";

        logUpstreamDiagnostic("socket_error", {
          name,
          ...(code ? { code } : {})
        });

        if (!closed) {
          sendSetupError(
            "Gemini Live upstream connection failed. Check the server diagnostic event for the connection error.",
            code || "UPSTREAM_SOCKET_ERROR"
          );
        }
      });

      upstream.on("close", (code) => {
        logUpstreamDiagnostic("socket_close", {
          code: Number(code) || 0,
          closeInitiator: closeInitiator || "upstream_or_unknown",
          setupSeen,
          setupSentUpstream,
          setupComplete,
          clientReadyState: client.readyState,
          upstreamReadyState: upstream.readyState
        });
        clearTimer("forceClose");
        clearTimer("clientSetup");
        clearTimer("upstreamSetup");
        clearTimer("handshake");
        release();
        if (!closed) {
          closeInitiator = closeInitiator || "upstream";
          if (!setupComplete) {
            logUpstreamDiagnostic("upstream_closed_before_setup", {
              setupSeen,
              setupSentUpstream,
              setupComplete: false
            });
            sendSetupError(
              "Gemini Live upstream closed before setup completed.",
              "UPSTREAM_CLOSED_BEFORE_SETUP"
            );
          } else {
            closed = true;
            try { if (client.readyState < WebSocket.CLOSING) client.close(1011, "Gemini Live session ended."); } catch {}
            scheduleForceClose(client);
          }
        }
      });
      client.on("close", () => {
        clearTimer("forceClose");
        clearTimer("clientSetup");
        clearTimer("upstreamSetup");
        clearTimer("handshake");
        release();
        if (!closed) {
          closeInitiator = "client";
          logUpstreamDiagnostic("client_closed", {
            setupSeen,
            setupSentUpstream,
            setupComplete
          });
          closed = true;
          try { if (upstream && upstream.readyState < WebSocket.CLOSING) upstream.close(1000, "Client disconnected."); } catch {}
          scheduleForceClose(upstream);
        }
      });
      client.on("error", () => closePair(1011, "Client connection failed."));
    });
  });

  return wss;
}

module.exports = { attachGeminiLiveProxy };
