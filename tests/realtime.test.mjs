import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeVoiceSession } from '../src/voice/RealtimeVoiceSession.mjs';

class FakeChannel extends EventTarget {
  constructor() { super(); this.readyState = 'open'; this.sent = []; }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); }
  message(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
}
class FakePeer extends EventTarget {
  constructor() { super(); this.iceGatheringState = 'complete'; this.connectionState = 'connected'; this.tracks = []; this.channel = new FakeChannel(); }
  addTrack(track) { this.tracks.push(track); }
  createDataChannel() { return this.channel; }
  async createOffer() { return { type: 'offer', sdp: 'fake-offer-sdp' }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) { this.remoteDescription = value; }
  close() { this.connectionState = 'closed'; }
}
function browserHarness() {
  const oldDocument = globalThis.document, oldWindow = globalThis.window;
  const listeners = new Map();
  globalThis.document = {
    visibilityState: 'visible', body: { appendChild(node) { node.parentNode = this; }, },
    addEventListener(name, fn) { listeners.set('d:' + name, fn); }, removeEventListener(name) { listeners.delete('d:' + name); },
    createElement() { return { style: {}, autoplay: false, playsInline: false, setAttribute() {}, play: async () => {}, pause() {}, remove() { this.removed = true; } }; }
  };
  globalThis.window = { addEventListener(name, fn) { listeners.set('w:' + name, fn); }, removeEventListener(name) { listeners.delete('w:' + name); }, dispatchEvent() {} };
  return { listeners, restore() { globalThis.document = oldDocument; globalThis.window = oldWindow; } };
}

test('RealtimeVoiceSession creates WebRTC session with ephemeral token and supports VAD barge-in', async () => {
  const h = browserHarness();
  const tracks = [{ stopped: false, stop() { this.stopped = true; } }];
  let peer;
  const fetchCalls = [];
  const session = new RealtimeVoiceSession({
    apiBase: 'https://nova.example', lang: () => 'so', Peer: class extends FakePeer { constructor() { super(); peer = this; } },
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => tracks, getTracks: () => tracks }) },
    fetchImpl: async (url, options = {}) => {
      fetchCalls.push({ url, options });
      if (url.startsWith('https://nova.example')) return { ok: true, json: async () => ({ value: 'ephemeral-secret' }) };
      return { ok: true, text: async () => 'fake-answer-sdp' };
    }
  });
  const transcripts = [];
  session.onTranscript = (...args) => transcripts.push(args);
  try {
    await session.start();
    assert.equal(session.active, true);
    assert.equal(peer.remoteDescription.sdp, 'fake-answer-sdp');
    assert.equal(fetchCalls[0].url, 'https://nova.example/api/realtime/token?lang=so');
    assert.equal(fetchCalls[1].options.headers.Authorization, 'Bearer ephemeral-secret');
    peer.channel.message({ type: 'input_audio_buffer.speech_started' });
    peer.channel.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'Salaan' });
    peer.channel.message({ type: 'response.output_audio_transcript.done', transcript: 'Waa salaaman tahay.' });
    assert.deepEqual(transcripts, [['user', 'Salaan'], ['assistant', 'Waa salaaman tahay.']]);
    session.interrupt();
    assert.equal(peer.channel.sent.at(-1).type, 'response.cancel');
    await session.stop();
    assert.equal(session.active, false);
    assert.equal(tracks[0].stopped, true);
    assert.equal(peer.connectionState, 'closed');
    assert.equal(peer.channel.readyState, 'closed');
  } finally { session.destroy(); h.restore(); }
});

test('RealtimeVoiceSession stops when the page becomes hidden and does not auto-restart', async () => {
  const h = browserHarness();
  const tracks = [{ stopped: false, stop() { this.stopped = true; } }];
  let peer;
  const session = new RealtimeVoiceSession({
    apiBase: 'https://nova.example', Peer: class extends FakePeer { constructor() { super(); peer = this; } },
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => tracks, getTracks: () => tracks }) },
    fetchImpl: async url => url.startsWith('https://nova.example') ? { ok: true, json: async () => ({ value: 'ephemeral-secret' }) } : { ok: true, text: async () => 'answer' }
  });
  try {
    await session.start();
    globalThis.document.visibilityState = 'hidden';
    h.listeners.get('d:visibilitychange')();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(session.active, false);
    assert.equal(tracks[0].stopped, true);
    assert.equal(peer.connectionState, 'closed');
  } finally { session.destroy(); h.restore(); }
});

test('Realtime backend config pins the Realtime model and server VAD interruption', async () => {
  const fs = await import('node:fs');
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /model: \"gpt-realtime-2\.1\"/);
  assert.match(server, /type: \"server_vad\"/);
  assert.match(server, /interrupt_response: true/);
});
