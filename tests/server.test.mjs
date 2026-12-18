import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

// route real server.js against the Express stand-in
const Module = require('module'); const orig = Module._resolveFilename;
const stubs = { express: 'express-stub.cjs', cors: 'cors-stub.cjs', dotenv: 'dotenv-stub.cjs' };
Module._resolveFilename = function (req, ...a) { return stubs[req] ? path.join(here, 'helpers', stubs[req]) : orig.call(this, req, ...a); };
Object.assign(process.env, { OPENROUTER_API_KEY: 'SECRET-or', GROQ_API_KEY: 'SECRET-groq', APINEX_API_KEY: 'SECRET-apinex', ELEVENLABS_API_KEY: 'SECRET-el', ELEVENLABS_VOICE_ID: 'defaultVoice1234', ELEVENLABS_VOICES: 'defaultVoice1234:NOVA,otherVoice56789:LUNA,thirdVoice901234:KAEL,f6ylgw2vlcB6KTUvdG01:VOICE 1,FFcFF31L72wokoFK9wSW:VOICE 3', TAVILY_API_KEY: 'SECRET-tv' });
const { app } = require('../server.js');
Module._resolveFilename = orig;

const call = (method, p, body, headers) => app.handle({ method, path: p, body, headers });
const realFetch = globalThis.fetch;
const mockFetch = fn => { globalThis.fetch = async (u, i) => fn(String(u), i); };
test.afterEach(() => { globalThis.fetch = realFetch; });
const jsonRes = (b, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => b, arrayBuffer: async () => new TextEncoder().encode('AUDIO').buffer });
const chatBody = { messages: [{ role: 'user', content: 'hi' }], provider: 'openrouter' };

test('GET /api/status: original fields kept, booleans only, no secret values anywhere', async () => {
  const r = await call('GET', '/api/status');
  assert.equal(r.code, 200); const b = r.body;
  assert.deepEqual(Object.keys(b.providers), ['openrouter', 'openai', 'claude', 'gemini', 'deepseek', 'groq', 'apinex']);
  assert.equal(b.providers.openrouter, true); assert.equal(b.providers.claude, false); assert.equal(b.providers.apinex, true);
  assert.equal(b.tts, true); assert.equal(b.somaliTts, true); assert.equal(b.search, true); assert.equal(b.fallback, false); assert.deepEqual(b.fallbackPolicy, { auto: true, explicitProvider: false, envFlag: 'NOVA_ALLOW_FALLBACK' }); assert.equal(b.streaming, true); assert.ok(b.defaultModels.groq);
  assert.deepEqual(b.realtimeProviders, { gemini: !!process.env.GEMINI_API_KEY, openai: !!process.env.OPENAI_API_KEY });
  assert.equal(b.geminiLiveModel, process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live');
  assert.ok(!JSON.stringify(b).includes('SECRET'));
});


test('GET /api/apinex/models exposes only free eligible chat models and never the API key', async () => {
  mockFetch(url => {
    if (url.endsWith('/models')) return jsonRes({ data: [
      { id: 'free/gpt-6-luna', name: 'Free GPT', allowFree: true },
      { id: 'free/claude-opus-4.6', name: 'Subscription Claude', allowFree: false },
      { id: 'paid/gpt-6.1-sol', name: 'Paid GPT' },
      { id: 'free/jev-1.13', name: 'Decision model' }
    ] });
    if (url.endsWith('/subscription')) return jsonRes({ allowed: true, tokens_remaining: 1000 });
    throw new Error('unexpected upstream request');
  });
  const r = await call('GET', '/api/apinex/models');
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.models.map(m => m.id), ['free/gpt-6-luna']);
  assert.ok(!JSON.stringify(r.body).includes('SECRET-apinex'));
});

test('POST /api/chat: validation, success shape, fallback to next provider with a key', async () => {
  assert.equal((await call('POST', '/api/chat', undefined)).code, 400, 'missing body does not crash');
  assert.equal((await call('POST', '/api/chat', { ...chatBody, provider: 'nope' })).code, 400);
  let urls = [];
  mockFetch(url => { urls.push(url); return url.includes('openrouter') ? jsonRes({ error: {} }, 401) : jsonRes({ choices: [{ message: { content: 'hello from groq' } }] }); });
  const r = await call('POST', '/api/chat', { ...chatBody, provider: 'auto' });
  assert.equal(r.code, 200); assert.deepEqual(Object.keys(r.body).sort(), ['fallback', 'model', 'provider', 'requestedProvider', 'text']);
  assert.equal(r.body.provider, 'groq'); assert.equal(r.body.fallback, true); assert.equal(r.body.text, 'hello from groq');
  assert.ok(!urls.some(u => u.includes('openai.com')), 'providers without keys are never called');
});

test('POST /api/chat: all providers failing -> 503 with safe details only', async () => {
  mockFetch(() => jsonRes({ error: { message: 'SECRET-upstream' } }, 500));
  const r = await call('POST', '/api/chat', chatBody);
  assert.equal(r.code, 503); assert.ok(r.body.error); assert.ok(!JSON.stringify(r.body).includes('SECRET'));
});

test('POST /api/test performs a real request: 502 on upstream failure, success only when the call works', async () => {
  assert.equal((await call('POST', '/api/test', { provider: 'claude' })).code, 400);
  let n = 0; mockFetch(() => { n++; return jsonRes({}, 401); });
  const bad = await call('POST', '/api/test', { provider: 'groq' }); assert.equal(bad.code, 502); assert.equal(n, 1);
  mockFetch(() => jsonRes({ choices: [{ message: { content: 'ok' } }] }));
  const good = await call('POST', '/api/test', { provider: 'groq' }); assert.equal(good.body.success, true); assert.equal(good.body.provider, 'groq');
});

test('GET /api/voices: safe account failure diagnostics, retry, and configured NOVA label', async () => {
  mockFetch(() => jsonRes({ error: { message: 'SECRET-el' } }, 401));
  const failed = await call('GET', '/api/voices');
  assert.equal(failed.code, 200);
  assert.equal(failed.body.source, 'configured');
  assert.match(failed.body.warning, /HTTP 401 Unauthorized/);
  assert.ok(!JSON.stringify(failed.body).includes('SECRET'));
  const novaFallback = failed.body.voices.find(v => v.id === 'defaultVoice1234');
  assert.equal(novaFallback.label, 'NOVA');
  assert.equal(novaFallback.default, true);

  mockFetch(() => jsonRes({ voices: [
    { voice_id: 'accountVoice12345', name: 'Unconfigured Account Voice' },
    { voice_id: 'otherVoice56789', name: 'Account LUNA Name' }
  ] }));
  const recovered = await call('GET', '/api/voices');
  assert.equal(recovered.body.source, 'account');
  assert.deepEqual(recovered.body.voices.map(v => v.id), [
    'defaultVoice1234', 'otherVoice56789', 'thirdVoice901234',
    'f6ylgw2vlcB6KTUvdG01', 'FFcFF31L72wokoFK9wSW'
  ]);
  assert.deepEqual(recovered.body.voices.map(v => v.label), ['NOVA', 'LUNA', 'KAEL', 'VOICE 1', 'VOICE 3']);
  assert.equal(recovered.body.voices.filter(v => v.default).length, 1);
  assert.equal(recovered.body.voices[0].default, true);
  assert.ok(!recovered.body.voices.some(v => v.id === 'accountVoice12345'));
});

test('POST /api/tts: validation, voice allowlist, clamped settings, safe errors', async () => {
  assert.equal((await call('POST', '/api/tts', { text: '' })).code, 400);
  let sent;
  mockFetch((u, i = {}) => {
    if (u.includes('/v2/voices')) return jsonRes({ voices: [{ voice_id: 'accountVoice12345', name: 'Account Voice' }] });
    sent = { u, body: i.body ? JSON.parse(i.body) : null, key: i.headers && i.headers['xi-api-key'] };
    return jsonRes({});
  });
  const rejected = await call('POST', '/api/tts', { text: 'hello', voice_id: 'evilVoice123456' });
  assert.equal(rejected.code, 400, 'unknown voice IDs must not silently fall back');
  const accountRejected = await call('POST', '/api/tts', { text: 'hello', voice_id: 'accountVoice12345' });
  assert.equal(accountRejected.code, 400, 'unconfigured account voices must be rejected');
  const r = await call('POST', '/api/tts', { text: 'hello', speed: 9, stability: 5, style: 0.4 });
  assert.equal(r.code, 200); assert.equal(r.headers['Content-Type'], 'audio/mpeg');
  assert.ok(sent.u.endsWith('/defaultVoice1234')); assert.equal(sent.body.voice_settings.speed, 1.2); assert.equal(sent.body.voice_settings.stability, 1); assert.equal(sent.body.voice_settings.style, 0.4);
  await call('POST', '/api/tts', { text: 'hello', voice_id: 'otherVoice56789' }); assert.ok(sent.u.endsWith('/otherVoice56789'));
  await call('POST', '/api/tts', { text: 'hello', voice_id: 'thirdVoice901234' }); assert.ok(sent.u.endsWith('/thirdVoice901234'));
  const legacy = await call('POST', '/api/tts', { text: 'hello' }); assert.equal(sent.body.voice_settings.stability, 0.5); assert.ok(!('style' in sent.body.voice_settings));
  mockFetch(() => ({ ok: false, status: 401, text: async () => 'SECRET-body', json: async () => ({}) }));
  const e = await call('POST', '/api/tts', { text: 'hello' }); assert.equal(e.code, 401); assert.ok(!JSON.stringify(e.body).includes('SECRET'));
  const v = await call('GET', '/api/voices');
  assert.deepEqual(v.body.voices.map(x => x.id), [
    'defaultVoice1234', 'otherVoice56789', 'thirdVoice901234',
    'f6ylgw2vlcB6KTUvdG01', 'FFcFF31L72wokoFK9wSW'
  ]);
});

test('POST /api/tts/somali: validation, host allowlist (SSRF guard), success', async () => {
  assert.equal((await call('POST', '/api/tts/somali', { text: 'x'.repeat(1001) })).code, 400);
  mockFetch(() => jsonRes({ code: 0, audio: 'https://evil.example.com/a.mp3' }));
  assert.equal((await call('POST', '/api/tts/somali', { text: 'salaan' })).code, 500);
  mockFetch(u => (u.includes('/tts/convert') ? jsonRes({ code: 0, audio: 'https://cdn.textreadtts.com/a.mp3' }) : { ...jsonRes({}), url: u }));
  const ok = await call('POST', '/api/tts/somali', { text: 'salaan' }); assert.equal(ok.code, 200); assert.equal(ok.headers['Content-Type'], 'audio/mpeg');
});

test('POST /api/search: validated, mapped, key never forwarded to client', async () => {
  assert.equal((await call('POST', '/api/search', { q: '' })).code, 400);
  mockFetch(() => jsonRes({ results: [{ title: 'T', url: 'https://u', content: 'C', score: 1, raw: 'x' }] }));
  const r = await call('POST', '/api/search', { q: 'news' });
  assert.deepEqual(r.body, { results: [{ title: 'T', url: 'https://u', content: 'C' }] });
});

test('server source files and secrets are not reachable; only the allowlist is served', async () => {
  for (const p of ['/server.js', '/.env', '/package.json', '/lib/providers.js', '/.git/config']) { const r = await call('GET', p); assert.equal(r.code, 404, p); assert.ok(!r.file, p); }
  for (const p of ['/', '/index.html', '/manifest.json', '/sw.js', '/nova-icon.svg']) assert.ok((await call('GET', p)).file, p);
  assert.equal((await call('GET', '/api/unknown')).code, 404);
});

test('CORS allowlist: Capacitor and localhost allowed, arbitrary sites not', async () => {
  const ok = await call('GET', '/api/status', undefined, { origin: 'https://localhost' }); assert.equal(ok.headers['Access-Control-Allow-Origin'], 'https://localhost');
  const evil = await call('GET', '/api/status', undefined, { origin: 'https://evil.example' }); assert.ok(!evil.headers['Access-Control-Allow-Origin']);
});

test('security headers present and rate limit enforced on /api/test', async () => {
  const s = await call('GET', '/api/status'); assert.equal(s.headers['X-Content-Type-Options'], 'nosniff');
  mockFetch(() => jsonRes({ choices: [{ message: { content: 'ok' } }] }));
  let last; for (let i = 0; i < 10; i++) last = await app.handle({ method: 'POST', path: '/api/test', body: { provider: 'groq' }, ip: '5.5.5.5' });
  assert.equal(last.code, 429); assert.ok(last.headers['Retry-After']);
});

test('POST /api/chat/stream: validates like /api/chat and rejects bad providers before any streaming starts', async () => {
  assert.equal((await call('POST', '/api/chat/stream', undefined)).code, 400);
  assert.equal((await call('POST', '/api/chat/stream', { ...chatBody, provider: 'nope' })).code, 400);
  assert.equal((await call('POST', '/api/chat/stream', { provider: 'openrouter', messages: [] })).code, 400);
});

test('GET /api/status reports the effective fallback policy and follows NOVA_ALLOW_FALLBACK', async () => {
  const before = process.env.NOVA_ALLOW_FALLBACK;
  try {
    process.env.NOVA_ALLOW_FALLBACK = '1';
    let b = (await call('GET', '/api/status')).body;
    assert.equal(b.fallback, true); assert.equal(b.fallbackPolicy.explicitProvider, true); assert.equal(b.fallbackPolicy.auto, true);
    delete process.env.NOVA_ALLOW_FALLBACK;
    b = (await call('GET', '/api/status')).body;
    assert.equal(b.fallback, false); assert.equal(b.fallbackPolicy.explicitProvider, false);
  } finally { if (before === undefined) delete process.env.NOVA_ALLOW_FALLBACK; else process.env.NOVA_ALLOW_FALLBACK = before; }
});

test('POST /api/chat with an explicitly selected provider never calls another provider when it fails', async () => {
  const urls = [];
  mockFetch(url => { urls.push(url); return jsonRes({ error: {} }, 401); });
  const r = await call('POST', '/api/chat', chatBody);
  assert.equal(r.code, 503);
  assert.ok(urls.length >= 1 && urls.every(u => u.includes('openrouter')));
});
