import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
globalThis.window = globalThis.window || new EventTarget();

const { NovaSpeechRecognition, normalizeNativeError } =
  await import('../src/voice/SpeechRecognition.js');

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const a = html.indexOf('function listenV2');
const b = html.indexOf('// --- speaking', a);
assert.ok(a > 0 && b > a);
const src = html.slice(a, b);

function app({
  geminiLive = null,
  provider = 'gemini',
  waitForProvider = true,
  realtime = null
} = {}) {
  const log = [];
  const nova2 = {
    ...(geminiLive ? { geminiLive } : {}),
    ...(realtime ? { realtime } : {}),
    realtimeProvider: waitForProvider ? 'checking' : provider
  };

  if (waitForProvider) {
    nova2.realtimeProviderReady = Promise.resolve().then(() => {
      nova2.realtimeProvider = provider;
      return provider;
    });
  }

  const ctx = {
    window: Object.assign(new EventTarget(), { NOVA2: nova2 }),
    NOVA2: nova2,
    A: { voice: false, rec: null, busy: false, gen: 0, retry: 0, heard: null },
    cfg: { lang: 'en' },
    state: 'idle',
    SR: function () {},
    $: () => ({ textContent: '', classList: { toggle() {} } }),
    t: k => k,
    setState: s => { ctx.state = s; log.push(['state', s]); },
    micUI: () => log.push(['micUI']),
    stopSpeech: () => log.push(['stopSpeech']),
    turn: x => log.push(['turn', x]),
    fail: e => { ctx.state = 'error'; log.push(['fail', e.message]); },
    setTimeout: f => { log.push(['relisten']); }
  };

  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { ctx, log, nova2 };
}

function fakeGemini({ startError = null, active = false } = {}) {
  return {
    active,
    calls: [],
    async start() {
      this.calls.push(['start']);
      if (startError) throw new Error(startError);
      this.active = true;
    },
    stop(reason) {
      this.calls.push(['stop', reason]);
      this.active = false;
    },
    interrupt() {
      this.calls.push(['interrupt']);
    }
  };
}

test('Talk starts Gemini Live after provider detection', async () => {
  const live = fakeGemini();
  const realtime = { calls: [], start() { this.calls.push('start'); } };
  const { ctx, nova2 } = app({ geminiLive: live, realtime });

  await vm.runInContext('startVoice()', ctx);

  assert.deepEqual(live.calls, [['start']]);
  assert.deepEqual(realtime.calls, []);
  assert.equal(ctx.A.voice, true);
  assert.equal(nova2.realtimeProvider, 'gemini');
});

test('Talk refuses to start when Gemini Live is unavailable', async () => {
  const realtime = { calls: [], start() { this.calls.push('start'); } };
  const { ctx, log } = app({ realtime });

  await vm.runInContext('startVoice()', ctx);

  assert.deepEqual(log.find(x => x[0] === 'fail'), [
    'fail',
    'Gemini Live is unavailable. Talk requires Gemini Live.'
  ]);
  assert.deepEqual(realtime.calls, []);
  assert.equal(ctx.A.voice, false);
});

test('Talk does not fall back when the selected provider is not Gemini', async () => {
  const live = fakeGemini();
  const realtime = { calls: [], start() { this.calls.push('start'); } };
  const { ctx, log } = app({
    geminiLive: live,
    realtime,
    provider: 'openai'
  });

  await vm.runInContext('startVoice()', ctx);

  assert.deepEqual(log.find(x => x[0] === 'fail'), [
    'fail',
    'Gemini Live is not configured or ready. Talk will not switch to another voice provider.'
  ]);
  assert.deepEqual(live.calls, []);
  assert.deepEqual(realtime.calls, []);
  assert.equal(ctx.A.voice, false);
});

test('Talk reports Gemini Live startup errors and stops the failed session', async () => {
  const live = fakeGemini({ startError: 'Gemini setup timed out' });
  const { ctx, log } = app({ geminiLive: live });

  await vm.runInContext('startVoice()', ctx);

  assert.deepEqual(live.calls, [
    ['start'],
    ['stop', 'startup-failed']
  ]);
  assert.deepEqual(log.find(x => x[0] === 'fail'), [
    'fail',
    'Gemini setup timed out'
  ]);
  assert.equal(ctx.A.voice, false);
  assert.equal(ctx.state, 'error');
});

test('stopVoice stops Gemini Live and resets Talk state', () => {
  const live = fakeGemini({ active: true });
  const { ctx } = app({ geminiLive: live });
  ctx.A.voice = true;

  vm.runInContext('stopVoice()', ctx);

  assert.deepEqual(live.calls, [['stop', 'user']]);
  assert.equal(ctx.A.voice, false);
  assert.equal(ctx.state, 'idle');
});

test('interrupt uses Gemini Live when its session is active', () => {
  const live = fakeGemini({ active: true });
  const { ctx } = app({ geminiLive: live });
  ctx.state = 'speaking';

  vm.runInContext('interrupt()', ctx);

  assert.deepEqual(live.calls, [['interrupt']]);
  assert.equal(ctx.state, 'listening');
});

test('Speech Recognition wrapper still selects its supported engine', () => {
  const plugin = {
    available: async () => ({ available: true })
  };
  class FakeWeb {}

  assert.equal(
    new NovaSpeechRecognition({ Impl: FakeWeb, Native: plugin }).engine,
    'native'
  );
  assert.equal(
    new NovaSpeechRecognition({ Impl: FakeWeb, Native: null }).engine,
    'web'
  );
  assert.equal(
    new NovaSpeechRecognition({ Impl: null, Native: null }).supported,
    false
  );
  assert.equal(normalizeNativeError(new Error('No match')), 'no_speech');
  assert.equal(normalizeNativeError('Missing permission'), 'permission_denied');
});
