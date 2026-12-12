import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const reg = require("../lib/registry.js");
const prov = require("../lib/providers.js");

test("registry covers exactly the seven providers in router order", () => {
  assert.deepEqual(reg.PROVIDER_ORDER, prov.PROVIDER_ORDER);
  assert.deepEqual(Object.keys(reg.PROVIDERS).sort(), [...prov.PROVIDER_ORDER].sort());
});
test("registry default models equal the router defaults (no silent model change)", () => {
  assert.deepEqual(reg.defaultModels(), prov.DEFAULT_MODELS);
});
test("exactly one default model per provider and no legacy default", () => {
  for (const p of reg.PROVIDER_ORDER) {
    const d = reg.MODELS.filter(m => m.provider === p && m.default);
    assert.equal(d.length, 1, p);
    assert.equal(d[0].legacy, false);
  }
});
test("model ids are unique and every model belongs to a known provider", () => {
  const ids = reg.MODELS.map(m => m.provider + "/" + m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of reg.MODELS) assert.ok(reg.PROVIDERS[m.provider]);
});
test("capabilities only claim what the adapters implement (no vision/tools)", () => {
  for (const p of Object.values(reg.PROVIDERS)) {
    assert.equal(p.capabilities.streaming, true);
    assert.equal(p.capabilities.cancellation, true);
    assert.equal(p.capabilities.vision, false);
    assert.equal(p.capabilities.tools, false);
  }
});
test("describe: missing key => api_key_missing, never exposes key values", () => {
  const d = reg.describe({ keys: { openai: "sk-SECRET-VALUE" } });
  assert.equal(d.providers.find(p => p.id === "openai").state, "available");
  assert.equal(d.providers.find(p => p.id === "groq").state, "api_key_missing");
  assert.ok(!JSON.stringify(d).includes("SECRET"));
});
test("describe: explicit selection never falls back unless opted in; auto always orders", () => {
  assert.equal(reg.describe({ selected: "claude" }).policy.fallback, "disabled");
  assert.equal(reg.describe({ selected: "claude", allowExplicitFallback: true }).policy.fallback, "opt-in-enabled");
  assert.equal(reg.describe({ selected: "auto" }).policy.fallback, "automatic-order");
});
test("findModel returns null for unknown ids instead of inventing one", () => {
  assert.equal(reg.findModel("claude", "claude-made-up"), null);
  assert.ok(reg.findModel("claude", "claude-haiku-5-5"));
});
