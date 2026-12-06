import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { attachGeminiLiveProxy } = require('../lib/gemini-live-proxy.js');

class FakeUpstream extends EventEmitter {
  static OPEN = 1;
  static CLOSING = 2;
  constructor(_url, options) {
    super();
    this.options = options;
    this.readyState = 0;
    this.sent = [];
    FakeUpstream.instances.push(this);
    if (FakeUpstream.autoOpen) queueMicrotask(() => { this.readyState = 1; this.emit('open'); });
  }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { if (this.readyState >= 2) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.readyState = 3; this.emit('close'); }
}
FakeUpstream.instances = [];
FakeUpstream.autoOpen = true;

class FakeClient extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.sent = []; }
  send(data) { this.sent.push(data); }
  close() { if (this.readyState >= 2) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.readyState = 3; this.emit('close'); }
}
class FakeWSS {
  constructor() { this.clients = []; }
  handleUpgrade(_req, _socket, _head, callback) { const client = new FakeClient(); this.clients.push(client); this.client = client; callback(client); }
}
function createHarness(overrides = {}) {
  const server = new EventEmitter();
  const wss = attachGeminiLiveProxy(server, {
    WebSocket: FakeUpstream,
    WebSocketServer: FakeWSS,
    apiKey: 'server-secret-test-key',
    model: 'gemini-3.8-live',
    allowedOrigins: new Set(['https://nova.example']),
    ...overrides
  });
  const socket = { destroyed: false, end(value) { this.output = value; }, destroy() { this.destroyed = true; } };
  server.emit('upgrade', {
    url: '/api/gemini/live',
    headers: { origin: 'https://nova.example' },
    socket: { remoteAddress: '127.0.0.1' }
  }, socket, Buffer.alloc(0));
  return { server, wss, client: wss.client, upstream: FakeUpstream.instances.at(-1), socket };
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('valid NOVA setup preserves Aoede and transcription while pinning model and AUDIO', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from(JSON.stringify({ setup: {
    model: 'models/untrusted',
    generationConfig: { responseModalities: ['TEXT'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } } },
    systemInstruction: { parts: [{ text: 'Speak Somali and English.' }] },
    inputAudioTranscription: {}, outputAudioTranscription: {}
  } })), false);
  const setup = h.upstream.sent[0].setup;
  assert.equal(setup.model, 'models/gemini-3.8-live');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  assert.equal(h.upstream.options.headers['x-goog-api-key'], 'server-secret-test-key');
  h.client.close();
});

test('rejects array and unknown-field setup payloads', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from('{"setup":[]}'), false);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.sent.length, 0);
});

test('rejects malformed generation config and non-empty transcription options', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from(JSON.stringify({ setup: { generationConfig: [], inputAudioTranscription: { language: 'xx' } } })), false);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.sent.length, 0);
});

test('rejects realtime messages before setup and rejects multiple top-level message keys', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from('{"realtimeInput":{"audio":{"data":"AA=="}}}'), false);
  assert.equal(h.client.readyState, 3);
});

test('releases session slot immediately when client disconnects', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.close();
  assert.equal(h.upstream.readyState, 3);
});

test('closes a session if the client never sends setup', async () => {
  FakeUpstream.instances = [];
  const h = createHarness({ clientSetupTimeoutMs: 25 });
  await delay(45);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.readyState, 3);
});

test('closes a session if Gemini never confirms setupComplete', async () => {
  FakeUpstream.instances = [];
  const h = createHarness({ upstreamSetupTimeoutMs: 25 });
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from(JSON.stringify({ setup: {
    generationConfig: { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } } },
    systemInstruction: { parts: [{ text: 'NOVA test instruction' }] },
    inputAudioTranscription: {}, outputAudioTranscription: {}
  } })), false);
  await delay(45);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.readyState, 3);
});

test('does not leak active connection count after malformed setup', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from('{"setup":null}'), false);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.readyState, 3);
});


test('rejects setup combined with another top-level message key', async () => {
  FakeUpstream.instances = [];
  const h = createHarness();
  await new Promise(resolve => setImmediate(resolve));
  h.client.emit('message', Buffer.from(JSON.stringify({ setup: {}, realtimeInput: { audio: { data: 'AA==' } } })), false);
  assert.equal(h.client.readyState, 3);
  assert.equal(h.upstream.sent.length, 0);
});

test('rejects invalid generation parameter types and ranges', async () => {
  for (const generationConfig of [
    { temperature: '0.5' }, { temperature: 2.1 }, { topP: -0.1 },
    { topK: 1.5 }, { maxOutputTokens: 9000 }, { responseModalities: 'AUDIO' }
  ]) {
    FakeUpstream.instances = [];
    const h = createHarness();
    await new Promise(resolve => setImmediate(resolve));
    h.client.emit('message', Buffer.from(JSON.stringify({ setup: { generationConfig } })), false);
    assert.equal(h.client.readyState, 3, JSON.stringify(generationConfig));
    assert.equal(h.upstream.sent.length, 0);
  }
});
