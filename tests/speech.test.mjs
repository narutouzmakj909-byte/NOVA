import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
globalThis.window = globalThis.window || new EventTarget();
const { NovaSpeechRecognition, normalizeNativeError } = await import('../src/voice/SpeechRecognition.js');

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const a = html.indexOf('function listenV2'), b = html.indexOf('// --- speaking', a);
assert.ok(a > 0 && b > a);
const src = html.slice(a, b);

// the REAL listen()/listenV2()/startVoice()/stopVoice()/interrupt() from index.html, with the real wrapper and fake engines
function app(speech, realtime = null) {
  const log = [];
  const nova2 = { speech, ...(realtime ? { realtime } : {}) };
  const ctx = {
    window: Object.assign(new EventTarget(), { NOVA2: nova2 }), NOVA2: nova2, A: { voice: false, rec: null, busy: false, gen: 0, retry: 0, heard: null }, cfg: { lang: 'en' },
    state: 'idle', SR: function () {}, $: () => ({ textContent: '', classList: { toggle() {} } }),
    t: k => k, setState: s => { ctx.state = s; log.push(['state', s]); }, micUI() {}, stopSpeech: () => log.push(['stopSpeech']),
    turn: x => log.push(['turn', x]), fail: e => log.push(['fail', e.message]), setTimeout: f => { log.push(['relisten']); }
  };
  vm.createContext(ctx); vm.runInContext(src, ctx); return { ctx, log };
}
class FakeWeb { constructor() { FakeWeb.last = this; } start() { this.onstart(); } abort() { this.aborted = true; } }
const result = (t, fin) => ({ results: [Object.assign([{ transcript: t }], { isFinal: fin })] });

test('mic button -> startVoice -> web speech -> final text becomes turn() (real index.html code)', () => {
  const { ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }));
  vm.runInContext('startVoice()', ctx);
  assert.deepEqual(log[0], ['state', 'listening']);
  FakeWeb.last.onresult(result('hello nova', false)); FakeWeb.last.onresult(result('hello nova', true)); FakeWeb.last.onend();
  assert.deepEqual(log.find(l => l[0] === 'turn'), ['turn', 'hello nova']);
});

test('silence relistens; permission denied stops voice with the mic message; network error is reported', () => {
  let { ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }));
  vm.runInContext('startVoice()', ctx); FakeWeb.last.onerror({ error: 'no-speech' }); FakeWeb.last.onend();
  assert.ok(log.some(l => l[0] === 'relisten')); assert.ok(!log.some(l => l[0] === 'fail'));
  ({ ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null })));
  vm.runInContext('startVoice()', ctx); FakeWeb.last.onerror({ error: 'not-allowed' }); FakeWeb.last.onend();
  assert.deepEqual(log.find(l => l[0] === 'fail'), ['fail', 'mic']); assert.equal(ctx.A.voice, false);
  ({ ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null })));
  vm.runInContext('startVoice()', ctx); FakeWeb.last.onerror({ error: 'network' }); FakeWeb.last.onend();
  assert.match(log.find(l => l[0] === 'fail')[1], /internet/);
});

test('barge-in: speaking while NOVA talks interrupts its speech', () => {
  const { ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }));
  vm.runInContext('startVoice()', ctx); ctx.state = 'speaking';
  FakeWeb.last.onresult(result('wait', false));
  assert.ok(log.some(l => l[0] === 'stopSpeech'));
});

test('stopping voice aborts recognition and a stale end event cannot restart listening', () => {
  const { ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }));
  vm.runInContext('startVoice()', ctx); const first = FakeWeb.last;
  vm.runInContext('stopVoice()', ctx); assert.ok(first.aborted);
  first.onend(); assert.ok(!log.some(l => l[0] === 'relisten' || l[0] === 'turn'));
});

test('unsupported browser: clear error, voice turned off', () => {
  const { ctx, log } = app(new NovaSpeechRecognition({ Impl: null, Native: null }));
  vm.runInContext('startVoice()', ctx); assert.deepEqual(log.find(l => l[0] === 'fail'), ['fail', 'nosr']); assert.equal(ctx.A.voice, false);
});

function fakePlugin({ available = true, granted = 'granted', startError = null } = {}) {
  const l = {}; const p = { calls: [],
    available: async () => ({ available }), checkPermissions: async () => ({ speechRecognition: granted }), requestPermissions: async () => ({ speechRecognition: 'denied' }),
    addListener: async (n, f) => { l[n] = f; return { remove() { delete l[n]; } }; },
    start: async o => { p.calls.push(o); if (startError) throw new Error(startError); }, stop: async () => { p.stopped = true; }, emit: (n, d) => l[n] && l[n](d), listeners: l };
  return p;
}
const tick = () => new Promise(r => setTimeout(r, 5));

test('Android native plugin path: partial results -> final on stop, Somali locale, listeners removed', async () => {
  const p = fakePlugin(); const { ctx, log } = app(new NovaSpeechRecognition({ Impl: null, Native: p, lang: 'so' }));
  ctx.cfg.lang = 'so'; vm.runInContext('startVoice()', ctx); await tick();
  assert.equal(p.calls[0].language, 'so-SO'); assert.equal(p.calls[0].partialResults, true);
  p.emit('partialResults', { matches: ['salaan'] }); p.emit('partialResults', { matches: ['salaan nova'] }); p.emit('listeningState', { status: 'stopped' });
  assert.deepEqual(log.find(l => l[0] === 'turn'), ['turn', 'salaan nova']); assert.deepEqual(Object.keys(p.listeners), []);
});

test('Android native plugin: denied permission and unavailable engine are reported, not swallowed', async () => {
  let { ctx, log } = app(new NovaSpeechRecognition({ Impl: null, Native: fakePlugin({ granted: 'prompt' }) }));
  vm.runInContext('startVoice()', ctx); await tick(); assert.deepEqual(log.find(l => l[0] === 'fail'), ['fail', 'mic']);
  ({ ctx, log } = app(new NovaSpeechRecognition({ Impl: null, Native: fakePlugin({ available: false }) })));
  vm.runInContext('startVoice()', ctx); await tick(); assert.deepEqual(log.find(l => l[0] === 'fail'), ['fail', 'nosr']);
  assert.equal(normalizeNativeError(new Error('No match')), 'no_speech'); assert.equal(normalizeNativeError('Missing permission'), 'permission_denied');
});

test('engine choice: native plugin wins in the APK, web speech in browsers', () => {
  assert.equal(new NovaSpeechRecognition({ Impl: FakeWeb, Native: fakePlugin() }).engine, 'native');
  assert.equal(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }).engine, 'web');
  assert.equal(new NovaSpeechRecognition({ Impl: null, Native: null }).supported, false);
});


test('Realtime frontend: mic starts the integrated session', async () => {
  const calls = [];
  const realtime = {
    active: false,
    async start() { calls.push('start'); this.active = true; },
    stop(reason) { calls.push(['stop', reason]); this.active = false; },
    interrupt() { calls.push('interrupt'); }
  };
  const { ctx } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }), realtime);

  await vm.runInContext('startVoice()', ctx);

  assert.deepEqual(calls, ['start']);
  assert.equal(ctx.A.voice, true);
  assert.equal(ctx.state, 'idle');
});

test('Realtime frontend: stopVoice stops the session and resets voice state', () => {
  const calls = [];
  const realtime = {
    active: true,
    start() {},
    stop(reason) { calls.push(['stop', reason]); this.active = false; },
    interrupt() {}
  };
  const { ctx, log } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }), realtime);
  ctx.A.voice = true;

  vm.runInContext('stopVoice()', ctx);

  assert.deepEqual(calls, [['stop', 'user']]);
  assert.equal(ctx.A.voice, false);
  assert.equal(ctx.state, 'idle');
  assert.ok(log.some(item => item[0] === 'stopSpeech'));
});

test('Realtime frontend: interrupt uses Realtime barge-in when session is active', () => {
  const calls = [];
  const realtime = {
    active: true,
    start() {},
    stop() {},
    interrupt() { calls.push('interrupt'); }
  };
  const { ctx } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }), realtime);
  ctx.state = 'speaking';

  vm.runInContext('interrupt()', ctx);

  assert.deepEqual(calls, ['interrupt']);
  assert.equal(ctx.state, 'listening');
});

test('Realtime frontend: startup failure preserves error state and turns voice off', async () => {
  const realtime = {
    active: false,
    async start() { throw new Error('Realtime unavailable'); },
    stop() {},
    interrupt() {}
  };
  const { ctx } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }), realtime);

  await vm.runInContext('startVoice()', ctx);

  assert.equal(ctx.A.voice, false);
  assert.equal(ctx.state, 'error');
});

test('Realtime frontend: legacy voice remains available when Realtime is absent', () => {
  const { ctx } = app(new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }));

  vm.runInContext('startVoice()', ctx);

  assert.equal(ctx.A.voice, true);
  assert.equal(ctx.state, 'listening');
  assert.ok(FakeWeb.last);
});
