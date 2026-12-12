"use strict";
// NOVA provider & model registry (single source of truth for provider capability metadata).
// Capabilities describe what NOVA's adapters in lib/providers.js actually implement, not what a vendor offers.
// Model IDs: only IDs already shipped in NOVA 2.0 or listed by Anthropic for Claude. `verified` is "official-docs"
// only when an official source was available while this file was written; otherwise "unverified" (no network
// access in the build sandbox). Nothing here is ever substituted for a user's selected model.

const PROVIDER_ORDER = ["openrouter", "openai", "claude", "gemini", "deepseek", "groq", "apinex"];

const PROVIDERS = {
  openrouter: { name: "OpenRouter", envKey: "OPENROUTER_API_KEY", api: "openai-compatible", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: ["Model availability depends on the OpenRouter catalogue; the default is a free router and may be rate limited."] },
  openai: { name: "OpenAI", envKey: "OPENAI_API_KEY", api: "openai-compatible", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: ["Also used for OpenAI Realtime voice tokens (separate from chat)."] },
  claude: { name: "Claude (Anthropic)", envKey: "CLAUDE_API_KEY", api: "anthropic-messages", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: ["Responses are capped at 1500 output tokens by the NOVA adapter."] },
  gemini: { name: "Gemini (Google)", envKey: "GEMINI_API_KEY", api: "gemini-generate-content", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: ["Key is sent in the x-goog-api-key header, never in the URL.", "Gemini Live voice is a separate WebSocket path (see /api/status geminiLiveModel)."] },
  deepseek: { name: "DeepSeek", envKey: "DEEPSEEK_API_KEY", api: "openai-compatible", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: [] },
  groq: { name: "Groq", envKey: "GROQ_API_KEY", api: "openai-compatible", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: [] },
  apinex: { name: "APInex", envKey: "APINEX_API_KEY", api: "openai-compatible", capabilities: { chat: true, streaming: true, cancellation: true, vision: false, tools: false }, limitations: ["Dynamically loads only APInex daily-free chat models; paid and subscription-only models are excluded.", "The daily free allowance and account RPM limits are shared; exhausted quotas are not bypassed by rotating model IDs.", "Added as the final automatic fallback to preserve existing provider priority."] }
};

// verified: "official-docs" | "unverified". legacy: kept selectable for compatibility, never a default.
const MODELS = [
  { id: "openrouter/free", provider: "openrouter", name: "OpenRouter Free Router", default: true, legacy: false, verified: "unverified" },
  { id: "gpt-4o-mini", provider: "openai", name: "GPT-4o mini", default: true, legacy: false, verified: "unverified" },
  { id: "claude-haiku-5-5", provider: "claude", name: "Claude Haiku 5.5", default: true, legacy: false, verified: "official-docs" },
  { id: "claude-sonnet-5-5", provider: "claude", name: "Claude Sonnet 5.5", default: false, legacy: false, verified: "official-docs" },
  { id: "claude-opus-5-5", provider: "claude", name: "Claude Opus 5.5", default: false, legacy: false, verified: "official-docs" },
  { id: "gemini-3.8-flash", provider: "gemini", name: "Gemini 3.8 Flash", default: true, legacy: false, verified: "unverified" },
  { id: "deepseek-chat", provider: "deepseek", name: "DeepSeek Chat", default: true, legacy: false, verified: "unverified" },
  { id: "openai/gpt-oss-120b", provider: "groq", name: "GPT-OSS 120B (Groq)", default: true, legacy: false, verified: "unverified" },
  { id: "auto", provider: "apinex", name: "Automatic · APInex free models only", default: true, legacy: false, verified: "official-docs" }
];

const defaultModels = () => Object.fromEntries(PROVIDER_ORDER.map(p => [p, MODELS.find(m => m.provider === p && m.default).id]));

// Describes provider state for the UI. `selected` is what the user chose ("auto" or a provider id).
// Never reports a key value; `configured` is a boolean only.
function describe({ keys = {}, allowExplicitFallback = false, selected = "auto" } = {}) {
  const providers = PROVIDER_ORDER.map(id => ({
    id, ...PROVIDERS[id], configured: !!keys[id],
    state: keys[id] ? "available" : "api_key_missing",
    defaultModel: defaultModels()[id],
    models: MODELS.filter(m => m.provider === id)
  }));
  const isAuto = selected === "auto";
  return {
    providers,
    policy: {
      selection: isAuto ? "automatic" : "explicit",
      selected,
      fallback: isAuto ? "automatic-order" : (allowExplicitFallback ? "opt-in-enabled" : "disabled"),
      envFlag: "NOVA_ALLOW_FALLBACK"
    }
  };
}

const findModel = (provider, id) => MODELS.find(m => m.provider === provider && m.id === id) || null;

module.exports = { PROVIDER_ORDER, PROVIDERS, MODELS, defaultModels, describe, findModel };
