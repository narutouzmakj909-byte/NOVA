import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createRouter, PROVIDER_ORDER } = require('../lib/providers.js');
const { streamChatToSse } = require('../lib/sse-chat.js');

const enc = new TextEncoder();
const allKeys = Object.fromEntries(PROVIDER_ORDER.map(p => [p, 'k-' + p]));
const mk = (fetchImpl, extra = {}, keys = allKeys) => createRouter({ keys, fetchImpl, sleep: async () => {}, ...extra });
const msgs = [{ role: 'user', content: 'x' }];
const wait = ms => new Promise(r => setTimeout(r, ms));

// A controllable SSE body. push() sends bytes, end() closes, fail() errors the stream.
function controlled(status = 200) {
  let c; let cancelled = false;
  const body = new ReadableStream({ start(ctl) { c = ctl; }, cancel() { cancelled = true; } });
  return {
    res: { ok: status < 400, status, headers: new Headers(), body, json: async () => ({ error: { message: 'SECRET-UPSTREAM' } }) },
    push: s => c.enqueue(enc.encode(s)), end: () => c.close(), fail: () => c.error(new Error('socket reset')),
    get cancelled() { return cancelled; }
  };
}
const sseOf = (status, text) => ({ ok: status < 400, status, headers: new Headers(), body: new Response(text).body, json: async () => ({ error: {} }) });
const oaiEvents = parts => parts.map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('') + 'data: [DONE]\n\n';

test('OpenAI-compatible providers stream deltas with stream:true and key only in headers', async () => {
  for (const provider of ['openrouter', 'openai', 'deepseek', 'groq', 'apinex']) {
    let seen;
    const r = mk(async (url, init) => {
      if (provider === 'apinex' && url.endsWith('/models')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: [{ id: 'free/gpt-6-luna', allowFree: true }] }) };
      if (provider === 'apinex' && url.endsWith('/subscription')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ allowed: true, tokens_remaining: 1000 }) };
      seen = { url, init }; return sseOf(200, oaiEvents(['Hel', 'lo']));
    });
    const deltas = [];
    const out = await r.chatStream({ messages: msgs, system: 's', provider, onDelta: d => deltas.push(d) });
    assert.deepEqual(deltas, ['Hel', 'lo']);
    assert.equal(out.text, 'Hello'); assert.equal(out.provider, provider); assert.equal(out.fallback, false);
    assert.equal(JSON.parse(seen.init.body).stream, true);
    assert.equal(seen.url.includes('k-' + provider), false);
  }
});

test('Claude streams content_block_delta text and ignores other events', async () => {
  let body;
  const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
  const r = mk(async (url, init) => {
    body = JSON.parse(init.body);
    return sseOf(200, ev('message_start', { type: 'message_start' }) + ev('ping', { type: 'ping' }) +
      ev('content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Sal' } }) +
      ev('content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'aan' } }) +
      ev('message_stop', { type: 'message_stop' }));
  });
  const out = await r.chatStream({ messages: msgs, system: 's', provider: 'claude' });
  assert.equal(out.text, 'Salaan'); assert.equal(body.stream, true);
});

test('Gemini streams through streamGenerateContent?alt=sse with the key in a header', async () => {
  let seen;
  const r = mk(async (url, init) => { seen = { url, init };
    return sseOf(200, [`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hi ' }] } }] })}\n\n`, `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'there' }] } }] })}\n\n`].join('')); });
  const out = await r.chatStream({ messages: msgs, system: 's', provider: 'gemini' });
  assert.equal(out.text, 'Hi there');
  assert.match(seen.url, /gemini-3\.8-flash:streamGenerateContent\?alt=sse$/);
  assert.equal(seen.init.headers['x-goog-api-key'], 'k-gemini');
  assert.equal(seen.url.includes('k-gemini'), false);
});

test('SSE parsing survives split chunks, CRLF, comments and malformed events', async () => {
  const c = controlled();
  const r = mk(async () => c.res);
  const deltas = [];
  const p = r.chatStream({ messages: msgs, system: 's', provider: 'openai', onDelta: d => deltas.push(d) });
  const ev = t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}`;
  c.push(': keepalive\r\n\r\n'); c.push(ev('A').slice(0, 10)); await wait(2);
  c.push(ev('A').slice(10) + '\r\n\r\ndata: {broken json\n\n'); await wait(2);
  c.push(ev('B') + '\n\n' + 'data: [DONE]\n\n');
  const out = await p;
  assert.deepEqual(deltas, ['A', 'B']); assert.equal(out.text, 'AB');
});

test('cancelling mid-stream rejects with "cancelled", cancels the reader, and does not retry, fall back or count as a failure', async () => {
  const c = controlled(); let calls = 0;
  const r = mk(async () => { calls++; return c.res; });
  const ctl = new AbortController(); const deltas = [];
  const p = r.chatStream({ messages: msgs, system: 's', provider: 'openrouter', allowFallback: true, signal: ctl.signal, onDelta: d => deltas.push(d) });
  c.push(oaiEvents(['one']).replace('data: [DONE]\n\n', '')); await wait(5);
  ctl.abort();
  await assert.rejects(p, e => e.code === 'cancelled');
  await wait(5);
  assert.equal(calls, 1); assert.equal(c.cancelled, true);
  assert.equal(r.stats.openrouter.failures, 0); assert.equal(r.stats.openrouter.cancelled, 1);
  assert.deepEqual(deltas, ['one']);
});

test('aborting before the request starts never contacts any provider', async () => {
  let calls = 0; const ctl = new AbortController(); ctl.abort();
  const r = mk(async () => { calls++; return sseOf(200, oaiEvents(['x'])); });
  await assert.rejects(r.chatStream({ messages: msgs, system: 's', provider: 'openai', signal: ctl.signal }), e => e.code === 'cancelled');
  await assert.rejects(r.chat({ messages: msgs, system: 's', provider: 'openai', signal: ctl.signal }), e => e.code === 'cancelled');
  assert.equal(calls, 0);
});

test('non-streaming chat() cancels an in-flight request via the abort signal', async () => {
  const r = mk((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
  const ctl = new AbortController();
  const p = r.chat({ messages: msgs, system: 's', provider: 'openai', allowFallback: true, signal: ctl.signal });
  await wait(2); ctl.abort();
  await assert.rejects(p, e => e.code === 'cancelled');
});

test('stalled stream reports "stalled" with the partial text and is not retried or replayed', async () => {
  const c = controlled(); let calls = 0;
  const r = mk(async () => { calls++; return c.res; }, { idleTimeoutMs: 25 });
  const p = r.chatStream({ messages: msgs, system: 's', provider: 'openai', allowFallback: true });
  c.push(oaiEvents(['partial']).replace('data: [DONE]\n\n', ''));
  await assert.rejects(p, e => e.code === 'stalled' && e.emitted === true && e.partial === 'partial');
  assert.equal(calls, 1, 'no retry and no fallback after output was shown');
  assert.equal(r.stats.openai.failures, 1);
});

test('connect timeout is reported as timeout', async () => {
  const r = mk((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' })))), { timeoutMs: 20 });
  await assert.rejects(r.chatStream({ messages: msgs, system: 's', provider: 'openai' }), e => e.message === 'all_providers_failed' && e.failures[0] === 'openai: timeout');
});

test('disconnect mid-stream surfaces a normalized network error carrying the partial text', async () => {
  const c = controlled(); const r = mk(async () => c.res);
  const p = r.chatStream({ messages: msgs, system: 's', provider: 'groq' });
  c.push(oaiEvents(['half']).replace('data: [DONE]\n\n', '')); await wait(5); c.fail();
  await assert.rejects(p, e => e.provider === 'groq' && e.partial === 'half' && e.emitted === true && !/socket reset|SECRET/.test(e.message));
});

test('upstream error event mid-stream is normalized and never leaks upstream text', async () => {
  const r = mk(async () => sseOf(200, `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok ' } }] })}\n\ndata: ${JSON.stringify({ error: { message: 'SECRET-UPSTREAM' } })}\n\n`));
  await assert.rejects(r.chatStream({ messages: msgs, system: 's', provider: 'openai' }), e => e.code === 'upstream_error' && e.partial === 'ok ' && !e.message.includes('SECRET'));
});

test('empty stream is an error, not a blank answer', async () => {
  const r = mk(async () => sseOf(200, 'data: [DONE]\n\n'));
  await assert.rejects(r.chatStream({ messages: msgs, system: 's', provider: 'openai' }), e => e.failures[0] === 'openai: empty_response (200)');
});

test('retries only before the first byte: 500 then success', async () => {
  let n = 0;
  const r = mk(async () => (++n === 1 ? sseOf(500, '') : sseOf(200, oaiEvents(['fine']))));
  const out = await r.chatStream({ messages: msgs, system: 's', provider: 'openai' });
  assert.equal(out.text, 'fine'); assert.equal(n, 2);
});

test('explicit provider is never replaced on streaming failure; fallback works only when opted in and before output', async () => {
  const urls = [];
  const failing = async url => { urls.push(url); return url.includes('openrouter') ? sseOf(401, '') : sseOf(200, oaiEvents(['via openai'])); };
  await assert.rejects(mk(failing).chatStream({ messages: msgs, system: 's', provider: 'openrouter' }), e => e.message === 'all_providers_failed');
  assert.ok(urls.every(u => u.includes('openrouter')));
  urls.length = 0;
  const out = await mk(failing).chatStream({ messages: msgs, system: 's', provider: 'openrouter', allowFallback: true });
  assert.equal(out.provider, 'openai'); assert.equal(out.fallback, true);
  // "auto" is the other opt-in path
  const auto = await mk(failing).chatStream({ messages: msgs, system: 's', provider: 'auto' });
  assert.equal(auto.provider, 'openai');
});

test('concurrent streams are independent and cancelling one does not affect the other', async () => {
  const a = controlled(), b = controlled();
  const r = mk(async (url, init) => (JSON.parse(init.body).messages.at(-1).content === 'A' ? a.res : b.res));
  const ca = new AbortController();
  const pa = r.chatStream({ messages: [{ role: 'user', content: 'A' }], system: 's', provider: 'openai', signal: ca.signal });
  const da = [], db = [];
  const pb = r.chatStream({ messages: [{ role: 'user', content: 'B' }], system: 's', provider: 'openai', onDelta: d => db.push(d) });
  b.push(oaiEvents(['b1']).replace('data: [DONE]\n\n', '')); await wait(5);
  ca.abort();
  await assert.rejects(pa, e => e.code === 'cancelled');
  b.push(oaiEvents(['b2']));
  const out = await pb;
  assert.equal(out.text, 'b1b2'); assert.deepEqual(db, ['b1', 'b2']);
});

// ---------- SSE endpoint helper ----------
function fakeRes() {
  const res = new EventEmitter();
  Object.assign(res, { chunks: [], writableEnded: false, headers: {}, code: 0,
    status(c) { this.code = c; return this; }, set(h) { Object.assign(this.headers, h); return this; },
    write(s) { this.chunks.push(s); return true; }, end() { this.writableEnded = true; this.emit('close'); } });
  return res;
}
const events = res => res.chunks.filter(c => c.startsWith('data:')).map(c => JSON.parse(c.slice(5)));

test('SSE endpoint emits start, deltas and a final done event with headers set for streaming', async () => {
  const res = fakeRes();
  const router = mk(async () => sseOf(200, oaiEvents(['a', 'b'])));
  await streamChatToSse({ req: new EventEmitter(), res, router, input: { messages: msgs, provider: 'openai' }, system: 's' });
  const ev = events(res);
  assert.deepEqual(ev.map(e => e.type), ['start', 'delta', 'delta', 'done']);
  assert.equal(ev.at(-1).text, 'ab'); assert.equal(ev.at(-1).fallback, false);
  assert.match(res.headers['Content-Type'], /text\/event-stream/); assert.equal(res.writableEnded, true);
});

test('SSE endpoint aborts the upstream provider request when the client disconnects', async () => {
  const c = controlled(); const res = fakeRes();
  const router = mk(async () => c.res);
  const done = streamChatToSse({ req: new EventEmitter(), res, router, input: { messages: msgs, provider: 'openai' }, system: 's' });
  c.push(oaiEvents(['x']).replace('data: [DONE]\n\n', '')); await wait(5);
  res.emit('close'); // browser went away
  await done; await wait(5);
  assert.equal(c.cancelled, true);
  assert.equal(events(res).some(e => e.type === 'done' || e.type === 'error'), false);
});

test('SSE endpoint reports partial failures and all-provider failures without leaking secrets', async () => {
  const r1 = fakeRes();
  await streamChatToSse({ req: new EventEmitter(), res: r1, system: 's', input: { messages: msgs, provider: 'openai' },
    router: mk(async () => sseOf(200, `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: ${JSON.stringify({ error: { message: 'SECRET-UPSTREAM' } })}\n\n`)) });
  const e1 = events(r1).at(-1);
  assert.equal(e1.type, 'error'); assert.equal(e1.partial, true); assert.equal(e1.code, 'upstream_error');
  const r2 = fakeRes();
  await streamChatToSse({ req: new EventEmitter(), res: r2, system: 's', input: { messages: msgs, provider: 'openai' }, router: mk(async () => sseOf(401, 'SECRET-UPSTREAM')) });
  const e2 = events(r2).at(-1);
  assert.equal(e2.code, 'all_providers_failed'); assert.equal(e2.partial, false); assert.equal(e2.details, undefined, 'internal provider failures must not be exposed to the client');
  assert.equal(JSON.stringify([...r1.chunks, ...r2.chunks]).includes('SECRET'), false);
});
