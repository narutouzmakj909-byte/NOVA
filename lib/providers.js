"use strict";
// NOVA provider router: six providers, automatic fallback, timeouts, retry,
// normalized errors, latency/usage tracking. No secrets are ever logged or returned.

const DEFAULT_MODELS = {
  openrouter: "openrouter/free",
  openai: "gpt-4o-mini",
  claude: "claude-3-5-haiku-latest",
  gemini: "gemini-3.8-flash",
  deepseek: "deepseek-chat",
  groq: "openai/gpt-oss-120b"
};
const PROVIDER_ORDER = ["openrouter", "openai", "claude", "gemini", "deepseek", "groq"];
const OPENAI_COMPAT = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1"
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

function createRouter({
  keys,
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 45000,
  retries = 1,
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  log = () => {},
  now = () => Date.now()
}) {
  const stats = Object.fromEntries(PROVIDER_ORDER.map(p => [p, {
    requests: 0, failures: 0, lastError: null, lastLatencyMs: null, avgLatencyMs: null, lastOkAt: null
  }]));

  function record(p, ok, ms, err) {
    const s = stats[p]; s.requests++;
    if (ok) { s.lastLatencyMs = ms; s.avgLatencyMs = s.avgLatencyMs == null ? ms : Math.round(s.avgLatencyMs * 0.7 + ms * 0.3); s.lastOkAt = new Date().toISOString(); s.lastError = null; }
    else { s.failures++; s.lastError = err && err.code ? err.code : "error"; }
    log({ evt: "provider", provider: p, ok, ms, code: ok ? undefined : s.lastError });
  }

  async function http(provider, url, init) {
    let res;
    try { res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }); }
    catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw new ProviderError(provider, "timeout", 0);
      throw new ProviderError(provider, "network_error", 0, { retryable: true });
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok) throw classify(provider, res.status, res.headers && res.headers.get && res.headers.get("retry-after"));
    if (data == null) throw new ProviderError(provider, "invalid_response", res.status);
    return data;
  }

  async function once(provider, messages, system, model, test) {
    const key = keys[provider];
    if (OPENAI_COMPAT[provider]) {
      const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
      if (provider === "openrouter") { headers["HTTP-Referer"] = "https://nova-2tv2.onrender.com"; headers["X-Title"] = "NOVA AI"; }
      const d = await http(provider, `${OPENAI_COMPAT[provider]}/chat/completions`, {
        method: "POST", headers,
        body: JSON.stringify({ model, messages: [{ role: "system", content: system }, ...messages] })
      });
      return d.choices?.[0]?.message?.content || "";
    }
    if (provider === "claude") {
      const d = await http(provider, "https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({
          model, max_tokens: test ? 16 : 1500, system,
          messages: messages.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") }))
        })
      });
      return d.content?.map(x => x.text || "").join("") || "";
    }
    if (provider === "gemini") {
      const d = await http(provider, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        // key in a header, not the URL, so it cannot leak into logs or proxies
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] })),
          ...(test ? { generationConfig: { maxOutputTokens: 16 } } : {})
        })
      });
      return d.candidates?.[0]?.content?.parts?.map(x => x.text || "").join("") || "";
    }
    throw new ProviderError(provider, "unknown_provider", 0);
  }

  // One provider with retry on rate-limit / 5xx / network errors.
  async function call(provider, messages, system, requestedModel, { test = false } = {}) {
    const model = requestedModel || DEFAULT_MODELS[provider];
    const t0 = now();
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const text = await once(provider, messages, system, model, test);
        const ms = now() - t0; record(provider, true, ms);
        return { text, model, latencyMs: ms };
      } catch (e) {
        last = e instanceof ProviderError ? e : new ProviderError(provider, "internal_error", 0);
        if (!(last.retryable && attempt < retries)) break;
        await sleep(last.retryAfterMs || 600);
      }
    }
    record(provider, false, now() - t0, last);
    throw last;
  }

  async function chat({ messages, system, provider = "openrouter", model }) {
    const candidates = provider === "auto" ? PROVIDER_ORDER : [provider, ...PROVIDER_ORDER.filter(p => p !== provider)];
    const failures = [];
    for (const current of candidates) {
      if (!keys[current]) { failures.push(`${current}: no_api_key`); continue; }
      try {
        const selectedModel = current === provider ? model : null; // chosen model only for the first provider
        const r = await call(current, messages, system, selectedModel);
        return { text: r.text || "No response received.", provider: current, model: r.model,
                 fallback: current !== provider, requestedProvider: provider, latencyMs: r.latencyMs };
      } catch (e) { failures.push(e.message); }
    }
    const err = new Error("all_providers_failed"); err.failures = failures; throw err;
  }

  // Real connectivity test: sends a tiny request, never just "key exists".
  async function test(provider) {
    if (!keys[provider]) return { ok: false, code: "no_api_key" };
    try {
      const r = await call(provider, [{ role: "user", content: "Reply with the single word: ok" }],
        "You are a connectivity test. Answer in one word.", null, { test: true });
      return { ok: true, provider, model: r.model, latencyMs: r.latencyMs };
    } catch (e) { return { ok: false, provider, code: e.code || "error", status: e.status || 0 }; }
  }

  return { chat, test, call, stats };
}

module.exports = { DEFAULT_MODELS, PROVIDER_ORDER, ProviderError, createRouter };
