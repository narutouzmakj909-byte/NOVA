import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Runs the REAL llm()/api()/readSSE() code from index.html against a fake fetch.
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const grab = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); };
const code = grab('async function api(url,body', 'function fail(e)') + grab('// Live (streamed) assistant text', 'async function webSearch');

function env(fetchImpl, extraCfg = {}) {
  const live = [];
  const sandbox = {
    API_BASE: 'https://nova.test', A: { llmCtl: null, live: '', noStream: false }, cfg: { provider: 'openrouter', lang: 'en', mem: false, ...extraCfg }, mem: [],
    t: k => k, $: () => null, window: { PG: 'home', ReadableStream }, document: { querySelector: () => null },
    fetch: fetchImpl, AbortController, TextDecoder, Promise, setTimeout, console, JSON, Object, Error, TypeError
  };
  vm.createContext(sandbox);
  vm.runInContext(code + ';this.llm=llm;this.cancelLLM=cancelLLM;this.liveText=t=>{};', sandbox);
  sandbox.liveSpy = live;
  return sandbox;
}
const enc = new TextEncoder();
const sse = (...events) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');
function streamRes(text, status = 200) { return { ok: status < 400, status, body: new Response(text).body, json: async () => ({ error: 'x' }) }; }
function held(signal) { // a body that never ends until aborted
  let c; const body = new ReadableStream({ start(ctl) { c = ctl; } });
  signal && signal.addEventListener('abort', () => { try { c.error(new DOMException('aborted', 'AbortError')); } catch {} });
  return { push: s => c.enqueue(enc.encode(s)), res: { ok: true, status: 200, body, json: async () => ({}) } };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

test('front end uses /api/chat/stream and returns the final done payload', async () => {
  const urls = [];
  const e = env(async url => { urls.push(url); return streamRes(sse({ type: 'start' }, { type: 'delta', text: 'Hel' }, { type: 'delta', text: 'lo' }, { type: 'done', text: 'Hello', provider: 'openrouter', model: 'm', fallback: false })); });
  const out = await e.llm([{ role: 'user', content: 'hi' }]);
  assert.equal(out.text, 'Hello'); assert.equal(out.provider, 'openrouter');
  assert.deepEqual(urls, ['https://nova.test/api/chat/stream']);
  assert.equal(e.A.llmCtl, null);
});

test('older backend without /api/chat/stream falls back to /api/chat once and remembers it', async () => {
  const urls = [];
  const e = env(async (url) => { urls.push(url); return url.endsWith('/stream') ? { ok: false, status: 404, body: null, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ text: 'plain', provider: 'groq' }) }; });
  assert.equal((await e.llm([{ role: 'user', content: 'a' }])).text, 'plain');
  await e.llm([{ role: 'user', content: 'b' }]);
  assert.deepEqual(urls, ['https://nova.test/api/chat/stream', 'https://nova.test/api/chat', 'https://nova.test/api/chat']);
});

test('a new request cancels the previous one and the stale request can never resolve with text', async () => {
  const signals = []; const bodies = [];
  const e = env(async (url, init) => {
    signals.push(init.signal);
    if (signals.length === 1) { const h = held(init.signal); h.push(sse({ type: 'delta', text: 'OLD' })); return h.res; }
    return streamRes(sse({ type: 'delta', text: 'NEW' }, { type: 'done', text: 'NEW', provider: 'openrouter', model: 'm', fallback: false }));
  });
  const first = e.llm([{ role: 'user', content: '1' }]).then(r => ({ r }), er => ({ er }));
  await wait(10);
  const second = await e.llm([{ role: 'user', content: '2' }]);
  const f = await first;
  assert.equal(signals[0].aborted, true);
  assert.equal(second.text, 'NEW');
  assert.ok(f.er && f.er.name === 'AbortError', 'the replaced request ends as an abort, never as a normal answer');
  assert.equal(f.r, undefined);
});

test('Stop (cancelLLM) aborts an in-flight stream and surfaces an AbortError', async () => {
  let sig;
  const e = env(async (url, init) => { sig = init.signal; const h = held(init.signal); h.push(sse({ type: 'delta', text: 'partial' })); return h.res; });
  const p = e.llm([{ role: 'user', content: 'x' }]).then(() => 'resolved', er => er.name);
  await wait(10); e.cancelLLM();
  assert.equal(await p, 'AbortError'); assert.equal(sig.aborted, true); assert.equal(e.A.llmCtl, null);
});

test('a mid-stream provider error keeps the partial text on the error and never switches provider', async () => {
  const urls = [];
  const e = env(async url => { urls.push(url); return streamRes(sse({ type: 'delta', text: 'half ' }, { type: 'error', code: 'stalled', partial: true, error: 'AI jawaabtii way istaagtay.' })); });
  await assert.rejects(e.llm([{ role: 'user', content: 'x' }]), er => er.partial === 'half ' && /istaagtay/.test(er.message));
  assert.equal(urls.length, 1);
});

test('a stream that ends without a done event is reported as interrupted with the partial text', async () => {
  const e = env(async () => streamRes(sse({ type: 'delta', text: 'abc' })));
  await assert.rejects(e.llm([{ role: 'user', content: 'x' }]), er => er.partial === 'abc' && /interrupted/.test(er.message));
});
