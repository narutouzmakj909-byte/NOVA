"use strict";
// Streams a router.chatStream() result to the browser as server-sent events.
// Events (one JSON object per `data:` line):
//   {type:"start"} {type:"delta",text} {type:"done",text,provider,model,fallback,requestedProvider}
//   {type:"error",error,code,partial,details?}
// Closing the connection aborts the upstream provider request. Provider text, keys and raw upstream
// errors are never forwarded in error events.

const HEARTBEAT_MS = 15000;
const MESSAGES = {
  auth_failed: "AI provider-ka ma aqbalin furaha API-ga.",
  rate_limited: "AI provider-ka aad buu u mashquulsan yahay. Mar kale isku day.",
  timeout: "AI provider-ku wuu daahay.",
  stalled: "AI jawaabtii way istaagtay.",
  upstream_error: "AI provider-ku wuu fashilmay.",
  bad_request_or_model: "Model-ka ama codsiga AI ma ansaxin.",
  empty_response: "AI provider-ku jawaab madhan buu soo celiyay.",
  network_error: "AI provider-ka lama gaari karo."
};

async function streamChatToSse({ req, res, router, input, system, allowFallback = false, log = () => {}, heartbeatMs = HEARTBEAT_MS }) {
  const ctl = new AbortController();
  let closed = false, finished = false;
  const onClose = () => { closed = true; if (!finished) ctl.abort(); };
  if (typeof res.on === "function") res.on("close", onClose);
  if (req && typeof req.on === "function") req.on("aborted", onClose);

  res.status && res.status(200);
  res.set && res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  });
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  const send = obj => { if (closed || res.writableEnded) return; try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { closed = true; ctl.abort(); } };
  const beat = setInterval(() => { if (!closed && !res.writableEnded) { try { res.write(": ping\n\n"); } catch { /* closed */ } } }, heartbeatMs);
  beat.unref && beat.unref();
  send({ type: "start" });

  try {
    const out = await router.chatStream({
      messages: input.messages, system, provider: input.provider, model: input.model,
      allowFallback, signal: ctl.signal, onDelta: text => send({ type: "delta", text })
    });
    finished = true;
    log({ evt: "chat_stream", provider: out.provider, fallback: out.fallback, ms: out.latencyMs });
    send({ type: "done", text: out.text, provider: out.provider, model: out.model, fallback: out.fallback, requestedProvider: out.requestedProvider });
  } catch (e) {
    finished = true;
    if (e && e.code === "cancelled") {
      log({ evt: "chat_stream_cancelled" });
    } else if (e && e.message === "all_providers_failed") {
      log({ evt: "chat_stream_failed", failures: e.failures });
      send({ type: "error", code: "all_providers_failed", partial: false, error: "Dhammaan AI providers way fashilmeen ama API keys-koodu ma jiraan.",  });
    } else {
      const code = (e && e.code) || "error";
      log({ evt: "chat_stream_failed", code, partial: !!(e && e.emitted) });
      send({ type: "error", code, partial: !!(e && e.emitted), error: MESSAGES[code] || "AI jawaabta way fashilantay." });
    }
  } finally {
    clearInterval(beat);
    if (typeof res.removeListener === "function") res.removeListener("close", onClose);
    if (!res.writableEnded && typeof res.end === "function") res.end();
  }
}

module.exports = { streamChatToSse };
