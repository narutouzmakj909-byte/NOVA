"use strict";
const { PROVIDER_ORDER } = require("./providers");

const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const MODEL_RE = /^[A-Za-z0-9._:\/-]{1,100}$/;

function validateChat(body) {
  body = body && typeof body === "object" ? body : {};
  const provider = body.provider == null || body.provider === "" ? "openrouter" : body.provider;
  if (provider !== "auto" && !PROVIDER_ORDER.includes(provider)) return { error: "AI provider aan sax ahayn." };
  if (!Array.isArray(body.messages) || body.messages.length === 0) return { error: "Fariin ma jirto." };
  // Only user/assistant roles are accepted from the browser: a client can never inject a system role.
  const messages = body.messages.slice(-40).map(m => ({
    role: m && m.role === "assistant" ? "assistant" : "user",
    content: clip(m && m.content, 8000)
  })).filter(m => m.content.trim());
  if (!messages.length) return { error: "Fariin ma jirto." };
  let model;
  if (body.model != null && body.model !== "") {
    if (typeof body.model !== "string" || !MODEL_RE.test(body.model)) return { error: "Model aan sax ahayn." };
    model = body.model;
  }
  const memory = Array.isArray(body.memory) ? body.memory.slice(0, 100).map(x => clip(x, 500)).filter(Boolean) : [];
  let search = {};
  if (body.search && typeof body.search === "object") {
    const s = JSON.stringify(body.search);
    search = s.length > 12000 ? { truncated: s.slice(0, 12000) } : body.search;
  }
  return { value: { messages, provider, model, lang: body.lang === "so" ? "so" : "en", memory, search } };
}

function validateText(v, max) {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t) return { error: "Qoraal geli." };
  if (t.length > max) return { error: "Qoraalku aad buu u dheer yahay. Yaree." };
  return { value: t };
}

const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };

module.exports = { validateChat, validateText, clamp, clip };
