"use strict";
// NOVA provider router: six providers, automatic fallback, timeouts, retry,
// normalized errors, latency/usage tracking. No secrets are ever logged or returned.

const DEFAULT_MODELS = {
  openrouter: "openrouter/free",
  openai: "gpt-4o-mini",
  claude: "claude-haiku-5-5",
  gemini: "gemini-3.8-flash",
  deepseek: "deepseek-chat",
  groq: "openai/gpt-oss-120b",
  // "auto" means select only an APInex model currently eligible for the free daily allowance.
  apinex: "auto"
};


// APInex is an optional final fallback so existing provider priority remains unchanged.
const PROVIDER_ORDER = ["openrouter", "openai", "claude", "gemini", "deepseek", "groq", "apinex"];
const OPENAI_COMPAT = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  apinex: "https://api.apinex.bond/v1"
};

class ProviderError extends Error {
  constructor(provider, code, status, { retryable = false, retryAfterMs = 0 } = {}) {
    super(`${provider}: ${code}${status ? ` (${status})` : ""}`);
    this.name = "ProviderError";
    this.provider = provider; this.code = code; this.status = status || 0;
    this.retryable = retryable; this.retryAfterMs = retryAfterMs;
  }
}

function classify(provider, status, retryAfterHeader) {
  const ra = Number(retryAfterHeader);
  const retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 2000) : 0;
  if (status === 401 || status === 403) return new ProviderError(provider, "auth_failed", status);
  if (status === 429) return new ProviderError(provider, "rate_limited", status, { retryable: true, retryAfterMs });
  if (status === 408 || status >= 500) return new ProviderError(provider, "upstream_error", status, { retryable: true, retryAfterMs });
  if (status === 400 || status === 404) return new ProviderError(provider, "bad_request_or_model", status);
  return new ProviderError(provider, "request_failed", status);
}

// Links an optional caller signal to an internal controller so we can tell WHY a request ended
// ("cancelled" by the caller, "timeout" waiting for the provider, "stalled" mid-stream).
function link(external) {
  const ctl = new AbortController();
  let reason = null;
  const abort = r => { if (!ctl.signal.aborted) { reason = r; ctl.abort(); } };
  const onExternal = () => abort("cancelled");
  if (external) {
    if (external.aborted) abort("cancelled");
    else external.addEventListener("abort", onExternal, { once: true });
  }
  return { signal: ctl.signal, abort, get reason() { return reason; }, dispose() { external && external.removeEventListener("abort", onExternal); } };
}

function mapAbort(provider, l, e, emitted = false) {
  if (e instanceof ProviderError) return e;
  if (l.reason === "cancelled") return new ProviderError(provider, "cancelled", 0);
  if (l.reason === "stalled") return new ProviderError(provider, "stalled", 0, { retryable: !emitted });
  if (l.reason === "timeout" || (e && (e.name === "TimeoutError" || e.name === "AbortError"))) return new ProviderError(provider, "timeout", 0);
  return new ProviderError(provider, "network_error", 0, { retryable: !emitted });
}

// Parses a server-sent-events byte stream into data payload strings.
function sseBlockData(block) {
  const data = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  return data.length ? data.join("\n") : null;
}

function createRouter({
  keys,
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 45000,
  idleTimeoutMs = 30000,
  retries = 1,
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  log = () => {},
  now = () => Date.now()
}) {
  const stats = Object.fromEntries(PROVIDER_ORDER.map(p => [p, {
    requests: 0, failures: 0, cancelled: 0, lastError: null, lastLatencyMs: null, avgLatencyMs: null, lastOkAt: null
  }]));
  let apinexCatalogCache = { at: 0, models: [] };
  let apinexSubscriptionCache = { at: 0, exhausted: false, checked: false };

  async function listApinexFreeModels({ force = false } = {}) {
    if (!keys.apinex) return { models: [], available: false, reason: "no_api_key" };
    const nowMs = now();
    if (!force && nowMs - apinexCatalogCache.at < 5 * 60 * 1000 && apinexCatalogCache.models.length) {
      let sub = apinexSubscriptionCache;
      if (!sub.checked || nowMs - sub.at >= 15000) {
        let exhausted = false, checked = false;
        try {
          const subRes = await fetchImpl(`${OPENAI_COMPAT.apinex}/subscription`, {
            method: "GET", headers: { Authorization: `Bearer ${keys.apinex}`, Accept: "application/json" }
          });
          if (subRes.ok) {
            const state = await subRes.json(); checked = true;
            const remaining = Number(state?.tokens_remaining);
            exhausted = state?.allowed === false || (Number.isFinite(remaining) && remaining <= 0);
          }
        } catch { /* keep catalog filtering; chat request still obeys upstream quota errors */ }
        apinexSubscriptionCache = { at: now(), exhausted, checked };
        sub = apinexSubscriptionCache;
      }
      if (sub.checked && sub.exhausted) return { models: [], available: false, reason: "free_allowance_exhausted" };
      return { models: apinexCatalogCache.models, available: true, cached: true };
    }
    let response;
    try {
      response = await fetchImpl(`${OPENAI_COMPAT.apinex}/models`, {
        method: "GET", headers: { Authorization: `Bearer ${keys.apinex}`, Accept: "application/json" }
      });
    } catch { return { models: [], available: false, reason: "catalog_unavailable" }; }
    if (!response.ok) return { models: [], available: false, reason: response.status === 401 || response.status === 403 ? "auth_failed" : "catalog_unavailable" };
    let payload;
    try { payload = await response.json(); } catch { return { models: [], available: false, reason: "invalid_catalog" }; }
    const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
    const seen = new Set();
    const models = rows.map(row => {
      if (typeof row === "string") return { id: row, name: row, allowFree: undefined };
      if (!row || typeof row.id !== "string") return null;
      return { id: row.id, name: typeof row.name === "string" ? row.name : row.id,
        allowFree: typeof row.allowFree === "boolean" ? row.allowFree : typeof row.allow_free === "boolean" ? row.allow_free : undefined,
        type: row.type, chat: row.chat, capabilities: row.capabilities };
    }).filter(Boolean).filter(row => {
      if (!row.id.startsWith("free/") || row.id === "free/jev-1.13" || seen.has(row.id)) return false;
      if (row.allowFree === false || row.chat === false || row.type === "decision" || row.type === "decisions") return false;
      // Fail closed: APInex must explicitly mark a model as eligible for free use.
      if (row.allowFree !== true) return false;
      seen.add(row.id); return true;
    }).map(({ id, name }) => ({ id, name }));
    apinexCatalogCache = { at: nowMs, models };

    // APInex documents a shared daily allowance. Check it and stop on exhaustion;
    // rotating model IDs must not be used to evade an account-wide quota or RPM cap.
    let exhausted = false, checked = false;
    try {
      const subRes = await fetchImpl(`${OPENAI_COMPAT.apinex}/subscription`, {
        method: "GET", headers: { Authorization: `Bearer ${keys.apinex}`, Accept: "application/json" }
      });
      if (subRes.ok) {
        const sub = await subRes.json(); checked = true;
        const remaining = Number(sub?.tokens_remaining);
        exhausted = sub?.allowed === false || (Number.isFinite(remaining) && remaining <= 0);
      }
    } catch { /* catalog is still safe: only documented free-eligible IDs are exposed */ }
    apinexSubscriptionCache = { at: now(), exhausted, checked };
    if (exhausted) return { models: [], available: false, reason: "free_allowance_exhausted" };
    return { models, available: models.length > 0, reason: models.length ? null : "no_free_chat_models" };
  }

  async function apinexCall(messages, system, requestedModel, { test = false, signal, onDelta } = {}) {
    let catalog = await listApinexFreeModels();
    if (!catalog.available) throw new ProviderError("apinex", catalog.reason || "no_free_chat_models", 0);
    let models = [...catalog.models];
    if (requestedModel && requestedModel !== "auto") {
      let idx = models.findIndex(m => m.id === requestedModel);
      if (idx < 0 && catalog.cached) {
        catalog = await listApinexFreeModels({ force: true });
        if (!catalog.available) throw new ProviderError("apinex", catalog.reason || "no_free_chat_models", 0);
        models = [...catalog.models]; idx = models.findIndex(m => m.id === requestedModel);
      }
      if (idx < 0) throw new ProviderError("apinex", "model_not_free_or_unavailable", 0);
      const [chosen] = models.splice(idx, 1); models.unshift(chosen);
    }
    let last;
    for (const entry of models) {
      if (signal?.aborted) throw new ProviderError("apinex", "cancelled", 0);
      try {
        const result = onDelta
          ? await callStream("apinex", messages, system, entry.id, { signal, onDelta, maxRetries: 0 })
          : await call("apinex", messages, system, entry.id, { test, signal, maxRetries: 0 });
        return result;
      } catch (err) {
        last = err;
        // 401/403 are credentials/access failures. 429 is shared RPM/quota protection;
        // 402 indicates billing/allowance exhaustion. Never rotate around these limits.
        if ([401, 402, 403, 429].includes(err.status) || ["auth_failed", "rate_limited", "free_allowance_exhausted", "cancelled"].includes(err.code) || err.emitted) throw err;
        // A model-specific 400/404 or upstream failure may be skipped for another
        // currently eligible free chat model; paid IDs are never considered.
      }
    }
    throw last || new ProviderError("apinex", "no_free_chat_models", 0);
  }

  function record(p, ok, ms, err) {
    const s = stats[p];
    if (!ok && err && err.code === "cancelled") { s.cancelled++; log({ evt: "provider", provider: p, ok: false, ms, code: "cancelled" }); return; }
    s.requests++;
    if (ok) { s.lastLatencyMs = ms; s.avgLatencyMs = s.avgLatencyMs == null ? ms : Math.round(s.avgLatencyMs * 0.7 + ms * 0.3); s.lastOkAt = new Date().toISOString(); s.lastError = null; }
    else { s.failures++; s.lastError = err && err.code ? err.code : "error"; }
    log({ evt: "provider", provider: p, ok, ms, code: ok ? undefined : s.lastError });
  }

  // Builds the provider request plus the extractors for full and streamed responses.
  function build(provider, messages, system, model, { test = false, stream = false } = {}) {
    const key = keys[provider];
    if (OPENAI_COMPAT[provider]) {
      const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
      if (provider === "openrouter") { headers["HTTP-Referer"] = "https://nova-2tv2.onrender.com"; headers["X-Title"] = "NOVA AI"; }
      return {
        url: `${OPENAI_COMPAT[provider]}/chat/completions`,
        init: { method: "POST", headers, body: JSON.stringify({ model, messages: [{ role: "system", content: system }, ...messages], ...(stream ? { stream: true } : {}) }) },
        text: d => d.choices?.[0]?.message?.content || "",
        delta: d => d.choices?.[0]?.delta?.content || ""
      };
    }
    if (provider === "claude") {
      return {
        url: "https://api.anthropic.com/v1/messages",
        init: {
          method: "POST",
          headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
          body: JSON.stringify({
            model, max_tokens: test ? 16 : 1500, system, ...(stream ? { stream: true } : {}),
            messages: messages.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") }))
          })
        },
        text: d => d.content?.map(x => x.text || "").join("") || "",
        delta: d => (d.type === "content_block_delta" && d.delta?.type === "text_delta" && d.delta.text) || ""
      };
    }
    if (provider === "gemini") {
      const base = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
      return {
        url: stream ? `${base}:streamGenerateContent?alt=sse` : `${base}:generateContent`,
        init: {
          method: "POST",
          // key in a header, not the URL, so it cannot leak into logs or proxies
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] })),
            ...(test ? { generationConfig: { maxOutputTokens: 16 } } : {})
          })
        },
        text: d => d.candidates?.[0]?.content?.parts?.map(x => x.text || "").join("") || "",
        delta: d => d.candidates?.[0]?.content?.parts?.map(x => x.text || "").join("") || ""
      };
    }
    throw new ProviderError(provider, "unknown_provider", 0);
  }

  async function http(provider, url, init, external) {
    const l = link(external);
    const timer = setTimeout(() => l.abort("timeout"), timeoutMs);
    try {
      let res;
      try { res = await fetchImpl(url, { ...init, signal: l.signal }); }
      catch (e) { throw mapAbort(provider, l, e); }
      let data = null;
      try { data = await res.json(); } catch { /* non-JSON body or aborted read */ }
      if (l.reason === "cancelled") throw new ProviderError(provider, "cancelled", 0);
      if (l.reason === "timeout") throw new ProviderError(provider, "timeout", 0);
      if (!res.ok) throw classify(provider, res.status, res.headers && res.headers.get && res.headers.get("retry-after"));
      if (data == null) throw new ProviderError(provider, "invalid_response", res.status);
      return data;
    } finally { clearTimeout(timer); l.dispose(); }
  }

  async function once(provider, messages, system, model, test, signal) {
    const req = build(provider, messages, system, model, { test });
    return req.text(await http(provider, req.url, req.init, signal));
  }

  // One streamed attempt. Emits text deltas as they arrive; the caller owns retry/fallback policy.
  async function streamOnce(provider, messages, system, model, external, onDelta) {
    const req = build(provider, messages, system, model, { stream: true });
    const l = link(external);
    let timer = setTimeout(() => l.abort("timeout"), timeoutMs); // time to first response headers
    const aborted = new Promise((_, reject) => l.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
    aborted.catch(() => {});
    let reader = null, text = "", emitted = false, finished = false;
    const emit = d => { text += d; emitted = true; try { onDelta(d); } catch { /* consumer errors never break the stream */ } };
    const handleBlock = block => {
      const payload = sseBlockData(block);
      if (payload == null) return;
      if (payload.trim() === "[DONE]") { finished = true; return; }
      let parsed;
      try { parsed = JSON.parse(payload); } catch { return; } // malformed event: skip, never forward
      if (parsed && (parsed.error || parsed.type === "error")) throw new ProviderError(provider, "upstream_error", 0);
      const d = req.delta(parsed || {});
      if (d) emit(d);
      if (parsed && parsed.type === "message_stop") finished = true;
    };
    try {
      let res;
      try { res = await Promise.race([fetchImpl(req.url, { ...req.init, signal: l.signal }), aborted]); }
      catch (e) { throw mapAbort(provider, l, e); }
      if (!res.ok) throw classify(provider, res.status, res.headers && res.headers.get && res.headers.get("retry-after"));
      if (!res.body || typeof res.body.getReader !== "function") throw new ProviderError(provider, "invalid_response", res.status);
      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => l.abort("stalled"), idleTimeoutMs); };
      arm();
      while (!finished) {
        let chunk;
        try { chunk = await Promise.race([reader.read(), aborted]); }
        catch (e) { throw mapAbort(provider, l, e, emitted); }
        if (chunk.done) break;
        arm();
        buf = (buf + decoder.decode(chunk.value, { stream: true })).replace(/\r\n/g, "\n");
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) { const block = buf.slice(0, idx); buf = buf.slice(idx + 2); handleBlock(block); }
      }
      if (buf.trim()) handleBlock(buf);
      if (!text) throw new ProviderError(provider, "empty_response", 200);
      return text;
    } catch (e) {
      const err = e instanceof ProviderError ? e : mapAbort(provider, l, e, emitted);
      err.emitted = emitted; err.partial = text;
      if (emitted) err.retryable = false; // never retry (or replay) after the user has seen output
      throw err;
    } finally {
      clearTimeout(timer); l.dispose();
      if (reader) { try { reader.cancel().catch(() => {}); } catch { /* already closed */ } }
    }
  }

  // One provider with retry on rate-limit / 5xx / network errors.
  async function call(provider, messages, system, requestedModel, { test = false, signal, maxRetries = retries } = {}) {
    const model = requestedModel || DEFAULT_MODELS[provider];
    const t0 = now();
    let last;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const text = await once(provider, messages, system, model, test, signal);
        const ms = now() - t0; record(provider, true, ms);
        return { text, model, latencyMs: ms };
      } catch (e) {
        last = e instanceof ProviderError ? e : new ProviderError(provider, "internal_error", 0);
        if (!(last.retryable && attempt < maxRetries)) break;
        await sleep(last.retryAfterMs || 600);
        if (signal && signal.aborted) { last = new ProviderError(provider, "cancelled", 0); break; }
      }
    }
    record(provider, false, now() - t0, last);
    throw last;
  }

  async function callStream(provider, messages, system, requestedModel, { signal, onDelta, maxRetries = retries } = {}) {
    const model = requestedModel || DEFAULT_MODELS[provider];
    const t0 = now();
    let last;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const text = await streamOnce(provider, messages, system, model, signal, onDelta || (() => {}));
        const ms = now() - t0; record(provider, true, ms);
        return { text, model, latencyMs: ms };
      } catch (e) {
        last = e instanceof ProviderError ? e : new ProviderError(provider, "internal_error", 0);
        if (!(last.retryable && !last.emitted && attempt < maxRetries)) break;
        await sleep(last.retryAfterMs || 600);
        if (signal && signal.aborted) { last = new ProviderError(provider, "cancelled", 0); break; }
      }
    }
    record(provider, false, now() - t0, last);
    throw last;
  }

  function candidatesFor(provider, allowFallback) {
    return provider === "auto" ? PROVIDER_ORDER
      : allowFallback ? [provider, ...PROVIDER_ORDER.filter(p => p !== provider)]
      : [provider];
  }

  // An explicitly selected provider is never silently replaced. Fallback happens only for
  // provider "auto" or when the caller opts in with allowFallback.
  async function chat({ messages, system, provider = "openrouter", model, allowFallback = false, signal }) {
    const failures = [];
    for (const current of candidatesFor(provider, allowFallback)) {
      if (signal && signal.aborted) throw new ProviderError(current, "cancelled", 0);
      if (!keys[current]) { failures.push(`${current}: no_api_key`); continue; }
      try {
        const selectedModel = current === provider ? model : null; // chosen model only for the first provider
        const r = current === "apinex"
          ? await apinexCall(messages, system, selectedModel, { signal })
          : await call(current, messages, system, selectedModel, { signal });
        return { text: r.text || "No response received.", provider: current, model: r.model,
                 fallback: current !== provider, requestedProvider: provider, latencyMs: r.latencyMs };
      } catch (e) { if (e.code === "cancelled") throw e; failures.push(e.message); }
    }
    const err = new Error("all_providers_failed"); err.failures = failures; throw err;
  }

  // Streaming variant of chat(). Fallback is only possible BEFORE any text was emitted; once the
  // user has seen output, a failure surfaces as an error carrying the partial text.
  async function chatStream({ messages, system, provider = "openrouter", model, allowFallback = false, signal, onDelta }) {
    const failures = [];
    for (const current of candidatesFor(provider, allowFallback)) {
      if (signal && signal.aborted) throw new ProviderError(current, "cancelled", 0);
      if (!keys[current]) { failures.push(`${current}: no_api_key`); continue; }
      try {
        const selectedModel = current === provider ? model : null;
        const r = current === "apinex"
          ? await apinexCall(messages, system, selectedModel, { signal, onDelta })
          : await callStream(current, messages, system, selectedModel, { signal, onDelta });
        return { text: r.text, provider: current, model: r.model,
                 fallback: current !== provider, requestedProvider: provider, latencyMs: r.latencyMs };
      } catch (e) {
        if (e.code === "cancelled" || e.emitted) throw e;
        failures.push(e.message);
      }
    }
    const err = new Error("all_providers_failed"); err.failures = failures; throw err;
  }

  // Real connectivity test: sends a tiny request, never just "key exists".
  async function test(provider) {
    if (!keys[provider]) return { ok: false, code: "no_api_key" };
    try {
      const messages = [{ role: "user", content: "Reply with the single word: ok" }];
      const system = "You are a connectivity test. Answer in one word.";
      const r = provider === "apinex"
        ? await apinexCall(messages, system, null, { test: true })
        : await call(provider, messages, system, null, { test: true });
      return { ok: true, provider, model: r.model, latencyMs: r.latencyMs };
    } catch (e) { return { ok: false, provider, code: e.code || "error", status: e.status || 0 }; }
  }

  return { chat, chatStream, test, call, stats, listApinexFreeModels };
}

module.exports = { DEFAULT_MODELS, PROVIDER_ORDER, ProviderError, createRouter };
