import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiLiveVoiceSession } from '../src/voice/GeminiLiveVoiceSession.mjs';

class Ctx {
  constructor() { this.state = 'running'; this.sampleRate = 16000; this.currentTime = 1; this.destination = {}; Ctx.last = this; this.sources = 0; }
  async resume() {}
  async close() { this.closed = true; this.state = 'closed'; }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createScriptProcessor() { const p = { connect() {}, disconnect() {}, onaudioprocess: null }; Ctx.processor = p; return p; }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createMediaStreamDestination() { return { stream: {} }; }
  createBuffer(_c, length, rate) { return { duration: length / rate, getChannelData: () => new Float32Array(length) }; }
  createAnalyser() {
    const node = {
      fftSize: 512, smoothingTimeConstant: 0,
      frequencyBinCount: 256, connections: [],
      connect(target) { this.connections.push(target); },
      disconnect() {},
      getByteFrequencyData(data) { data.fill(96); }
    };
    Ctx.lastAnalyser = node;
    return node;
  }
  createBufferSource() {
    this.sources++;
    const node = {
      connections: [],
      connect(target) { this.connections.push(target); },
      disconnect() {}, start() {},
      stop() { this.onended?.(); }
    };
    Ctx.lastSource = node;
    return node;
  }
}
class Sock extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; Sock.last = this; queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }); }
  send(raw) {
    const m = JSON.parse(raw); this.sent.push(m);
    if (m.setup) queueMicrotask(() => this.emit({ setupComplete: {} }));
  }
  emit(obj, asBlob = false) {
    const data = asBlob ? new Blob([JSON.stringify(obj)]) : JSON.stringify(obj);
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
  close(code = 1000) { if (this.readyState >= 2) return; this.readyState = 3; const e = new Event('close'); e.code = code; this.dispatchEvent(e); }
}
function browser() {
  const old = { d: globalThis.document, w: globalThis.window };
  globalThis.document = { visibilityState: 'visible', body: { appendChild() {} },
    createElement() { return { style: {}, setAttribute() {}, play: async () => {}, pause() {}, remove() {} }; },
    addEventListener() {}, removeEventListener() {} };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
  return () => { globalThis.document = old.d; globalThis.window = old.w; };
}
const mk = (extra = {}) => {
  const statuses = [], transcripts = [], errors = [];
  const session = new GeminiLiveVoiceSession({
    apiBase: 'https://nova.example', WebSocketImpl: Sock, AudioContextImpl: Ctx,
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() { this.stopped = true; } }] }) },
    onStatus: s => statuses.push(s), onTranscript: (k, t) => transcripts.push([k, t]),
    onError: e => errors.push(e), onRuntimeError: e => errors.push(e), ...extra });
  return { session, statuses, transcripts, errors };
};
const tick = () => new Promise(r => setTimeout(r, 5));
const pcmB64 = () => Buffer.from(new Int16Array(480).buffer).toString('base64');

test('runtime Blob frames after setup are decoded: transcript, audio and turn completion', async () => {
  const restore = browser();
  const { session, statuses, transcripts } = mk();
  try {
    await session.start();
    Sock.last.emit({ serverContent: { inputTranscription: { text: 'hello' } } }, true);
    Sock.last.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmB64() } }] } } }, true);
    Sock.last.emit({ serverContent: { turnComplete: true } }, true);
    await tick();
    assert.deepEqual(transcripts[0], ['user', 'hello']);
    assert.ok(Ctx.last.sources >= 1, 'incoming audio must be scheduled for playback');
    assert.ok(statuses.includes('speaking'));
    assert.equal(statuses.at(-1), 'listening');
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('Gemini native audio is routed through an analyser and announced to the avatar', async () => {
  const restore = browser();
  const events = [];
  globalThis.window.dispatchEvent = event => events.push(event);
  const { session } = mk();
  try {
    await session.start();
    Sock.last.emit({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmB64() } }] }
      }
    }, true);
    await tick();

    const event = events.find(e => e.type === 'nova:audio');
    assert.ok(event, 'Gemini must announce its audio analyser');
    assert.ok(event.detail.analyser, 'event must include the analyser');
    assert.equal(event.detail.sampleRate, 16000);
    assert.ok(Ctx.lastSource.connections.includes(Ctx.lastAnalyser),
      'PCM source must connect to the analyser');
    assert.ok(Ctx.lastAnalyser.connections.includes(Ctx.last.destination),
      'analyser must keep the Gemini audio audible');
  } finally {
    await session.stop('test');
    session.destroy();
    restore();
  }
});

test('mixed Blob/string frames are processed in arrival order', async () => {
  const restore = browser();
  const { session, transcripts } = mk();
  try {
    await session.start();
    Sock.last.emit({ serverContent: { outputTranscription: { text: 'A' } } }, true);
    Sock.last.emit({ serverContent: { outputTranscription: { text: 'B' } } }, false);
    Sock.last.emit({ serverContent: { outputTranscription: { text: 'C' } } }, true);
    Sock.last.emit({ serverContent: { turnComplete: true } }, false);
    await tick();
    assert.equal(transcripts.at(-1)[1], 'ABC');
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('Gemini audio plays alongside the optional response callback', async () => {
  const restore = browser();
  const spoken = [], interrupted = [];
  const { session, transcripts } = mk({
    onAssistantResponse: async text => spoken.push(text),
    onAssistantInterrupt: () => interrupted.push(true)
  });
  try {
    await session.start();
    Sock.last.emit({ serverContent: { outputTranscription: { text: 'Salaam ' } } }, true);
    Sock.last.emit({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmB64() } }] }
      }
    }, true);
    Sock.last.emit({
      serverContent: { outputTranscription: { text: 'NOVA.' }, turnComplete: true }
    }, true);
    await tick();
    await tick();

    assert.deepEqual(spoken, ['Salaam NOVA.']);
    assert.equal(Ctx.last.sources, 1, 'Gemini native audio must play');
    assert.deepEqual(transcripts.at(-1), ['assistant', 'Salaam NOVA.']);

    Sock.last.emit({ serverContent: { interrupted: true } }, true);
    await tick();
    assert.equal(interrupted.length, 1, 'the interruption callback must run');
  } finally {
    await session.stop('t');
    session.destroy();
    restore();
  }
});

test('malformed frames are counted, never logged with content, and do not break the session', async () => {
  const restore = browser();
  const { session } = mk();
  try {
    await session.start();
    Sock.last.dispatchEvent(new MessageEvent('message', { data: '{not json secret-text' }));
    await tick();
    assert.equal(session.active, true);
    const d = session.getDiagnostics();
    assert.equal(d.parseErrors, 1);
    assert.equal(JSON.stringify(d).includes('secret-text'), false);
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('microphone audio is sent in 20-100ms chunks and counted without storing audio', async () => {
  const restore = browser();
  const { session } = mk();
  try {
    await session.start();
    Ctx.processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) } });
    const audio = Sock.last.sent.filter(m => m.realtimeInput?.audio);
    assert.ok(audio.length >= 1);
    for (const m of audio) assert.equal(m.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
    const d = session.getDiagnostics();
    assert.equal(d.audioChunksSent, audio.length);
    assert.equal(JSON.stringify(d).includes(audio[0].realtimeInput.audio.data), false);
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('unexpected close after setup reports a runtime error with the close code and cleans up', async () => {
  const restore = browser();
  const { session, statuses, errors } = mk();
  try {
    await session.start();
    const stream = Sock.last;
    stream.close(1011);
    await tick();
    assert.equal(session.active, false);
    assert.equal(Ctx.last.closed, true);
    assert.ok(errors.length >= 1);
    assert.equal(session.getDiagnostics().closeCode, 1011);
    assert.notEqual(statuses.at(-1), 'listening');
  } finally { session.destroy(); restore(); }
});

test('thinking state cannot hang: watchdog recovers to listening after the bounded timeout', async () => {
  const restore = browser();
  const { session, statuses } = mk({ thinkingTimeoutMs: 30 });
  try {
    await session.start();
    Sock.last.emit({ serverContent: { inputTranscription: { text: 'hi' } } });
    await tick();
    assert.equal(statuses.at(-1), 'thinking');
    await new Promise(r => setTimeout(r, 60));
    assert.equal(statuses.at(-1), 'listening');
    assert.equal(session.getDiagnostics().thinkingTimeouts, 1);
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('duplicate start while connecting or active creates one socket and one mic stream', async () => {
  const restore = browser();
  let mics = 0;
  const { session } = mk({ mediaDevices: { getUserMedia: async () => { mics++; return { getTracks: () => [{ stop() {} }] }; } } });
  try {
    await Promise.all([session.start(), session.start()]);
    await session.start();
    assert.equal(mics, 1);
  } finally { await session.stop('t'); session.destroy(); restore(); }
});

test('microphone failure ends in error state, opens no socket and leaks nothing', async () => {
  const restore = browser();
  Sock.last = null;
  const { session, statuses } = mk({ mediaDevices: { getUserMedia: async () => { throw new Error('denied'); } } });
  try {
    await assert.rejects(session.start(), /denied/);
    assert.equal(Sock.last, null);
    assert.equal(statuses.at(-1), 'error');
    assert.equal(session.active, false);
  } finally { session.destroy(); restore(); }
});
