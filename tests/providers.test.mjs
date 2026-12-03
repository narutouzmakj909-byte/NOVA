import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createRouter, PROVIDER_ORDER, DEFAULT_MODELS } = require('../lib/providers.js');

const ok = body => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
const bad = (status, h = {}) => ({ ok: false, status, headers: new Headers(h), json: async () => ({ error: { message: 'SECRET-UPSTREAM-DETAIL' } }) });
const oai = text => ok({ choices: [{ message: { content: text } }] });
const allKeys = Object.fromEntries(PROVIDER_ORDER.map(p => [p, 'k-' + p]));
const mk = (fetchImpl, keys = allKeys, extra = {}) => createRouter({ keys, fetchImpl, sleep: async () => {}, ...extra });

test('defaults and provider order are unchanged from NOVA 1.x', () => {
  assert.deepEqual(PROVIDER_ORDER, ['openrouter', 'openai', 'claude', 'gemini', 'deepseek', 'groq']);
  assert.equal(DEFAULT_MODELS.groq, 'openai/gpt-oss-120b');
  assert.equal(DEFAULT_MODELS.claude, 'claude-3-5-haiku-latest');
});

test('preferred provider answers first, response shape is backward compatible', async () => {
  const r = mk(async url => { assert.match(url, /openrouter/); return oai('hi'); });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter' });
  assert.equal(out.text, 'hi'); assert.equal(out.provider, 'openrouter'); assert.equal(out.fallback, false); assert.equal(out.requestedProvider, 'openrouter');
});

test('falls back through providers; requested model only used for the first provider', async () => {
  const seen = [];
  const r = mk(async (url, init) => {
    seen.push({ url, model: JSON.parse(init.body).model });
    if (url.includes('openrouter')) return bad(401);
    return oai('from openai');
  });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'openrouter', model: 'custom/model' });
  assert.equal(out.provider, 'openai'); assert.equal(out.fallback, true);
  assert.equal(seen[0].model, 'custom/model'); assert.equal(seen[1].model, 'gpt-4o-mini');
});

test('skips providers without keys and reports normalized failures without leaking upstream text', async () => {
  const r = mk(async () => bad(500), { openrouter: 'k', claude: 'k' });
  await assert.rejects(r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'auto' }), e => {
    assert.ok(e.failures.some(f => f.startsWith('openai: no_api_key')));
    assert.ok(e.failures.some(f => f.startsWith('openrouter: upstream_error')));
    assert.ok(!JSON.stringify(e.failures).includes('SECRET-UPSTREAM-DETAIL'));
    return true;
  });
});

test('retries once on 429 then succeeds on the same provider', async () => {
  let n = 0, slept = 0;
  const r = mk(async () => (++n === 1 ? bad(429, { 'retry-after': '1' }) : oai('ok')), allKeys, { sleep: async ms => { slept = ms; } });
  const out = await r.chat({ messages: [{ role: 'user', content: 'x' }], system: 's', provider: 'groq' });
  assert.equal(out.provider, 'groq'); assert.equal(n, 2); assert.equal(slept, 1000);
  assert.equal(r.stats.groq.failures, 0);
});

test('auth errors are not retried; timeouts are normalized', async () => {
  let n = 0;
  const r = mk(async () => { n++; return bad(403); }, { openai: 'k' });
  await assert.rejects(r.call('openai', [{ role: 'user', content: 'x' }], 's'), e => e.code === 'auth_failed');
  assert.equal(n, 1);
  const r2 = mk(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }, { openai: 'k' });
  await assert.rejects(r2.call('openai', [{ role: 'user', content: 'x' }], 's'), e => e.code === 'timeout');
});

test('claude and gemini request shapes; gemini key is in a header, never in the URL', async () => {
  const calls = {};
  const r = mk(async (url, init) => {
    if (url.includes('anthropic')) { calls.claude = { url, init }; return ok({ content: [{ text: 'c' }] }); }
    calls.gemini = { url, init }; return ok({ candidates: [{ content: { parts: [{ text: 'g' }] } }] });
  });
  assert.equal((await r.call('claude', [{ role: 'user', content: 'x' }], 's')).text, 'c');
  assert.equal((await r.call('gemini', [{ role: 'user', content: 'x' }], 's')).text, 'g');
  assert.equal(calls.claude.init.headers['x-api-key'], 'k-claude');
  assert.ok(!calls.gemini.url.includes('k-gemini') && !calls.gemini.url.includes('key='));
  assert.equal(calls.gemini.init.headers['x-goog-api-key'], 'k-gemini');
});

test('provider test performs a real request and does not treat a key as proof of connectivity', async () => {
  let called = 0;
  const r = mk(async () => { called++; return bad(401); });
  const t = await r.test('openai');
  assert.equal(called, 1); assert.equal(t.ok, false); assert.equal(t.code, 'auth_failed');
  assert.deepEqual(await mk(async () => oai('ok'), {}).test('openai'), { ok: false, code: 'no_api_key' });
  const good = await mk(async () => oai('ok')).test('groq');
  assert.equal(good.ok, true); assert.ok('latencyMs' in good);
});

test('stats track requests, failures and latency; log lines contain no secrets', async () => {
  const lines = [];
  const r = mk(async () => oai('x'), allKeys, { log: l => lines.push(JSON.stringify(l)) });
  await r.call('groq', [{ role: 'user', content: 'x' }], 's');
  assert.equal(r.stats.groq.requests, 1); assert.ok(r.stats.groq.lastOkAt);
  assert.ok(!lines.join('').includes('k-groq'));
});
