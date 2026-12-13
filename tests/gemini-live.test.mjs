import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { GeminiLiveVoiceSession } from '../src/voice/GeminiLiveVoiceSession.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { attachGeminiLiveProxy } = require('../lib/gemini-live-proxy.js');

class FakeAudioContext {
  constructor() {
    this.state = 'running';
    this.sampleRate = 16000;
    this.currentTime = 1;
    this.destination = {};
    FakeAudioContext.last = this;
  }
  async resume() {}
  async close() { this.closed = true; this.state = 'closed'; }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createAnalyser() {
    return {
      fftSize: 0,
      smoothingTimeConstant: 0,
      frequencyBinCount: 256,
      connect() {},
      disconnect() {},
      getByteFrequencyData() {}
    };
  }
  createMediaStreamDestination() { return { stream: {} }; }
  createBuffer(_channels, length, sampleRate) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    return { connect() {}, disconnect() {}, start() {}, stop() { this.onended?.(); } };
  }
}
class FakeBrowserSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeBrowserSocket.last = this;
    queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); });
  }
  send(raw) {
    const message = JSON.parse(raw);
    this.sent.push(message);
    if (message.setup) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ setupComplete: {} }) })));
  }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}
function installBrowser() {
  const oldDocument = globalThis.document;
  const oldWindow = globalThis.window;
  globalThis.document = {
    visibilityState: 'visible',
    body: { appendChild(node) { node.parentNode = this; } },
    createElement() { return { style: {}, setAttribute() {}, play: async () => {}, pause() {}, remove() { this.removed = true; } }; },
    addEventListener() {},
    removeEventListener() {}
  };
  const events = [];
  globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent(event) { events.push(event); } };
  return { events, restore() { globalThis.document = oldDocument; globalThis.window = oldWindow; } };
}

test('Gemini Live converts mic audio to 16kHz PCM chunks and cleans up on stop', async () => {
  const browser = installBrowser();
  const track = { stopped: false, stop() { this.stopped = true; } };
  const transcripts = [];
  const session = new GeminiLiveVoiceSession({
    apiBase: 'https://nova.example',
    lang: () => 'so',
    WebSocketImpl: FakeBrowserSocket,
    AudioContextImpl: FakeAudioContext,
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
    onTranscript: (...args) => transcripts.push(args)
  });
  try {
    await session.start();
    assert.equal(session.active, true);
    assert.equal(FakeBrowserSocket.last.url, 'wss://nova.example/api/gemini/live');
    assert.equal(FakeBrowserSocket.last.sent[0].setup.model, 'models/gemini-3.8-live');
    assert.deepEqual(FakeBrowserSocket.last.sent[0].setup.generationConfig.responseModalities, ['AUDIO']);

    session.processor.onaudioprocess({
      inputBuffer: { getChannelData: () => new Float32Array(640).fill(0.15) }
    });
    const audioMessages = FakeBrowserSocket.last.sent.filter(x => x.realtimeInput?.audio);
    // 640 input samples at 16 kHz = one 40 ms chunk (Live API accepts 20-100 ms chunks).
    assert.equal(audioMessages.length, 1);
    assert.equal(audioMessages[0].realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
    assert.equal(atob(audioMessages[0].realtimeInput.audio.data).length, 1280);

    session._handleMessage(JSON.stringify({
      serverContent: {
        inputTranscription: { text: 'Salaan' },
        outputTranscription: { text: 'Waa salaaman tahay.' },
        turnComplete: true
      }
    }));
    assert.deepEqual(transcripts, [
      ['user', 'Salaan'],
      ['assistant-delta', 'Waa salaaman tahay.'],
      ['assistant', 'Waa salaaman tahay.']
    ]);

    await session.stop();
    assert.equal(session.active, false);
    assert.equal(track.stopped, true);
    assert.equal(FakeAudioContext.last.closed, true);
  } finally {
    await session.stop();
    session.destroy();
    browser.restore();
  }
});


test('Gemini Live recognizes an immediate Blob setupComplete response', async () => {
  const browser = installBrowser();
  class ImmediateBlobSetupSocket extends FakeBrowserSocket {
    send(raw) {
      const message = JSON.parse(raw);
      this.sent.push(message);
      if (message.setup) {
        this.dispatchEvent(new MessageEvent('message', {
          data: new Blob([JSON.stringify({ setupComplete: {} })])
        }));
      }
    }
  }
  const session = new GeminiLiveVoiceSession({
    apiBase: 'https://nova.example',
    WebSocketImpl: ImmediateBlobSetupSocket,
    AudioContextImpl: FakeAudioContext,
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] })
    }
  });
  try {
    await session.start();
    assert.equal(session.active, true);
    assert.equal(session.connecting, false);
    assert.equal(ImmediateBlobSetupSocket.last.sent.length, 1);
  } finally {
    await session.stop('test-cleanup');
    session.destroy();
    browser.restore();
  }
});

test('Gemini Live active server error cleans up before runtime fallback', async () => {
  const track = { stopped: false, stop() { this.stopped = true; } };
  const errors = [];
  let resolveRuntime;
  const runtimePromise = new Promise(resolve => { resolveRuntime = resolve; });
  let runtimeState;

  const session = new GeminiLiveVoiceSession({
    apiBase: 'https://nova.example',
    WebSocketImpl: FakeBrowserSocket,
    onError: error => errors.push(error),
    onRuntimeError: error => {
      runtimeState = {
        error,
        active: session.active,
        stopping: session.stopping,
        ws: session.ws,
        stream: session.stream
      };
      resolveRuntime();
    }
  });

  const socket = new FakeBrowserSocket('wss://nova.example/api/gemini/live');
  socket.readyState = FakeBrowserSocket.OPEN;
  session.ws = socket;
  session.active = true;
  session.stream = { getTracks: () => [track] };

  session._handleMessage(JSON.stringify({
    error: { message: 'Gemini runtime failure' }
  }));

  let timeout;
  try {
    await Promise.race([
      runtimePromise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Runtime fallback callback timed out')), 1500);
      })
    ]);

    assert.equal(errors.length, 0, 'active runtime errors must not use startup onError');
    assert.equal(runtimeState.error.message, 'Gemini runtime failure');
    assert.equal(runtimeState.active, false);
    assert.equal(runtimeState.stopping, false);
    assert.equal(runtimeState.ws, null);
    assert.equal(runtimeState.stream, null);
    assert.equal(track.stopped, true);
  } finally {
    clearTimeout(timeout);
    await session.stop('test-cleanup');
    session.destroy();
  }
});

test('Gemini Live connecting server error uses startup error callback only', async () => {
  const errors = [];
  const runtimeErrors = [];

  const session = new GeminiLiveVoiceSession({
    onError: error => errors.push(error),
    onRuntimeError: error => runtimeErrors.push(error)
  });

  session.connecting = true;
  session._handleMessage(JSON.stringify({
    error: { message: 'Gemini setup failure' }
  }));

  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'Gemini setup failure');
  assert.equal(runtimeErrors.length, 0);

  await session.stop('test-cleanup');
  session.destroy();
});

test('Gemini Live PCM resampling produces 16k samples from 48k input', () => {
  const session = new GeminiLiveVoiceSession();
  const input = new Float32Array(480).fill(0.25);
  const output = session._toPcm16k(input, 48000);
  assert.equal(output.length, 160);
  assert.ok(output[0] > 8000 && output[0] < 8300);
});

test('Gemini Live audio playback reuses one analyser per response for avatar lip-sync', async () => {
  const browser = installBrowser();
  const session = new GeminiLiveVoiceSession();
  session.context = new FakeAudioContext();
  const bytes = new Uint8Array(640);
  const encoded = btoa(String.fromCharCode(...bytes));

  try {
    session._playAudio(encoded);
    const firstAnalyser = session.outputAnalyser;

    session._playAudio(encoded);

    assert.ok(firstAnalyser, 'Gemini output analyser is created');
    assert.equal(session.outputAnalyser, firstAnalyser, 'one analyser is reused for PCM chunks');
    assert.equal(browser.events.length, 1, 'avatar receives one analyser event per response');
    assert.equal(browser.events[0].type, 'nova:audio');
    assert.equal(browser.events[0].detail.analyser, firstAnalyser);
    assert.equal(browser.events[0].detail.sampleRate, 16000);
    assert.equal(session.playing.size, 2);

    session._handleMessage(JSON.stringify({
      serverContent: { turnComplete: true }
    }));

    for (const source of [...session.playing]) source.onended();

    assert.equal(session.outputAnalyser, null, 'analyser is released after playback ends');
    assert.deepEqual(
      browser.events.map(event => event.type),
      ['nova:audio', 'nova:audio-ended']
    );
  } finally {
    await session._dispose();
    browser.restore();
  }
});

class FakeUpstream extends EventEmitter {
  static OPEN = 1;
  static CLOSING = 2;
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.readyState = 0;
    this.sent = [];
    FakeUpstream.last = this;
    queueMicrotask(() => { this.readyState = 1; this.emit('open'); });
  }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState = 3; this.emit('close'); }
}
class FakeClient extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.sent = []; }
  send(data) { this.sent.push(data); }
  close() { this.readyState = 3; this.emit('close'); }
}
class FakeWSS {
  constructor(options) { this.options = options; this.clients = []; }
  handleUpgrade(req, socket, head, callback) {
    this.client = new FakeClient();
    this.clients.push(this.client);
    callback(this.client);
  }
}

test('Gemini Live proxy keeps API key server-side and enforces configured model', async () => {
  const server = new EventEmitter();
  const wss = attachGeminiLiveProxy(server, {
    WebSocket: FakeUpstream,
    WebSocketServer: FakeWSS,
    apiKey: 'test-server-only-key',
    model: 'gemini-3.8-live',
    allowedOrigins: new Set(['https://nova.example'])
  });
  const socket = { destroyed: false, end() {}, destroy() { this.destroyed = true; } };
  server.emit('upgrade', {
    url: '/api/gemini/live',
    headers: { origin: 'https://nova.example', 'x-forwarded-for': '192.0.2.5' },
    socket: { remoteAddress: '192.0.2.5' }
  }, socket, Buffer.alloc(0));
  const client = wss.client;
  await new Promise(resolve => setImmediate(resolve));
  client.emit('message', Buffer.from(JSON.stringify({
    setup: { model: 'models/untrusted-model', generationConfig: { responseModalities: ['TEXT'] } }
  })), false);
  assert.equal(FakeUpstream.last.url.includes('test-server-only-key'), false);
  assert.equal(FakeUpstream.last.options.headers['x-goog-api-key'], 'test-server-only-key');
  assert.equal(FakeUpstream.last.sent[0].setup.model, 'models/gemini-3.8-live');
  assert.deepEqual(FakeUpstream.last.sent[0].setup.generationConfig.responseModalities, ['AUDIO']);
  client.close();
});

test('Gemini Live proxy rejects requests without an allowed browser origin', () => {
  const server = new EventEmitter();
  attachGeminiLiveProxy(server, {
    WebSocket: FakeUpstream,
    WebSocketServer: FakeWSS,
    apiKey: 'test-key',
    allowedOrigins: new Set(['https://nova.example'])
  });
  const socket = {
    output: '',
    end(value) { this.output += value; },
    destroy() { this.destroyed = true; }
  };
  server.emit('upgrade', {
    url: '/api/gemini/live',
    headers: {},
    socket: { remoteAddress: '192.0.2.6' }
  }, socket, Buffer.alloc(0));
  assert.match(socket.output, /403 Forbidden/);
});


test('Gemini Live proxy limits active sessions globally and does not trust spoofed forwarded IPs', () => {
  const server = new EventEmitter();
  const wss = attachGeminiLiveProxy(server, {
    WebSocket: FakeUpstream,
    WebSocketServer: FakeWSS,
    apiKey: 'test-key',
    allowedOrigins: new Set(['https://nova.example'])
  });
  const rejected = { output: '', end(value) { this.output += value; }, destroy() {} };
  for (let i = 0; i < 11; i++) {
    const socket = i === 10 ? rejected : { destroyed: false, end() {}, destroy() {} };
    server.emit('upgrade', {
      url: '/api/gemini/live',
      headers: { origin: 'https://nova.example', 'x-forwarded-for': `198.51.100.${i + 1}` },
      socket: { remoteAddress: `10.0.0.${i + 1}` }
    }, socket, Buffer.alloc(0));
  }
  assert.equal(wss.clients.length, 10);
  assert.match(rejected.output, /429 Too Many Requests/);
  for (const client of wss.clients) client.close();
});


test('Gemini Live send safely rejects a saturated or throwing WebSocket', () => {
  const session = new GeminiLiveVoiceSession({ WebSocketImpl: FakeBrowserSocket });
  session.ws = { readyState: FakeBrowserSocket.OPEN, bufferedAmount: 2 * 1024 * 1024, send() { throw new Error('must not send'); } };
  assert.equal(session._send({ realtimeInput: {} }), false);
  session.ws.bufferedAmount = 0;
  assert.equal(session._send({ realtimeInput: {} }), false);
  session.destroy();
});

test('Gemini Live start does not race an active stop operation', async () => {
  const session = new GeminiLiveVoiceSession();
  session.stopping = true;
  await session.start();
  assert.equal(session.connecting, false);
  assert.equal(session.ws, null);
  session.stopping = false;
  session.destroy();
});

test('Gemini Live proxy relays upstream binary JSON frames to the client as text frames', async () => {
  const server = new EventEmitter();
  const wss = attachGeminiLiveProxy(server, {
    WebSocket: FakeUpstream, WebSocketServer: FakeWSS, apiKey: 'test-server-only-key',
    model: 'gemini-3.8-live', allowedOrigins: new Set(['https://nova.example'])
  });
  server.emit('upgrade', { url: '/api/gemini/live', headers: { origin: 'https://nova.example' }, socket: { remoteAddress: '192.0.2.9' } },
    { destroyed: false, end() {}, destroy() {} }, Buffer.alloc(0));
  await new Promise(resolve => setImmediate(resolve));
  const client = wss.client;
  client.emit('message', Buffer.from(JSON.stringify({ setup: {} })), false);
  FakeUpstream.last.emit('message', Buffer.from(JSON.stringify({ setupComplete: {} })), true);
  FakeUpstream.last.emit('message', Buffer.from(JSON.stringify({ serverContent: { turnComplete: true } })), true);
  assert.equal(client.sent.length, 2);
  for (const frame of client.sent) {
    assert.equal(typeof frame, 'string');
    assert.doesNotThrow(() => JSON.parse(frame));
  }
  client.close();
});
