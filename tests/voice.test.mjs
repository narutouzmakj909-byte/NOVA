import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = globalThis.window || new EventTarget();
const { splitText, VoiceEngine } = await import('../src/voice/VoiceEngine.js');
const { VoiceSettings } = await import('../src/voice/VoiceSettings.js');
const { NovaSpeechRecognition } = await import('../src/voice/SpeechRecognition.js');

const mem = () => { const d = {}; return { getItem: k => d[k] ?? null, setItem: (k, v) => { d[k] = v; } }; };
const mkBridge = cfg => ({ getCfg: () => cfg, saveCfg() {}, apiBase: () => 'https://api.test', t: k => k });

test('text is split into sentence-safe chunks', () => {
  const long = 'Hello there. '.repeat(100);
  const parts = splitText(long, 600); assert.ok(parts.length > 1); assert.ok(parts.every(p => p.length <= 650)); assert.equal(parts.join('').replace(/\s+/g, ' ').trim(), long.replace(/\s+/g, ' ').trim());
  assert.deepEqual(splitText('One.'), ['One.']);
});

test('settings: selected Voice Switch presets are defaults and expressiveness maps to supported fields only', () => {
  const s = new VoiceSettings({ bridge: mkBridge({ speed: 1, vol: 1, ttsProvider: 'elevenlabs' }), storage: mem() });
  assert.deepEqual(s.profiles, {
    nova: 'UiDW9qKjB9LaJDdoINsZ',
    luna: 'uyVNoMrnUku1dZyVEXwD',
    kael: 'MnXpgT0t34GbXS2z7PH2',
    voice1: 'f6ylgw2vlcB6KTUvdG01',
    voice3: 'FFcFF31L72wokoFK9wSW'
  });
  assert.deepEqual(s.elevenBody('hi'), { text: 'hi', speed: 1, voice_id: 'UiDW9qKjB9LaJDdoINsZ' });
  s.setExpressiveness(1); s.setVoice('abc1234567890');
  const b = s.elevenBody('hi'); assert.equal(b.stability, 0.25); assert.equal(b.style, 0.6); assert.equal(b.voice_id, 'abc1234567890');
  s.setExpressiveness(null); assert.ok(!('stability' in s.elevenBody('x')));
  s.setSpeed(5); assert.equal(s.speed, 1.2);
});

test('voice switch: supplied IDs survive reload and are used for each profile by default', () => {
  const storage = mem();
  const bridge = mkBridge({ speed: 1, vol: 1, ttsProvider: 'elevenlabs' });
  const first = new VoiceSettings({ bridge, storage });
  assert.equal(first.voiceId, 'UiDW9qKjB9LaJDdoINsZ');
  first.selectProfile('luna');
  assert.equal(first.voiceId, 'uyVNoMrnUku1dZyVEXwD');
  first.selectProfile('kael');
  assert.equal(first.voiceId, 'MnXpgT0t34GbXS2z7PH2');
  first.selectProfile('voice1');
  assert.equal(first.voiceId, 'f6ylgw2vlcB6KTUvdG01');
  first.selectProfile('voice3');
  assert.equal(first.voiceId, 'FFcFF31L72wokoFK9wSW');
  const restored = new VoiceSettings({ bridge, storage });
  assert.equal(restored.activeProfile, 'voice3');
  assert.equal(restored.voiceId, 'FFcFF31L72wokoFK9wSW');
});

function harness(cfg = { speed: 1, vol: 1, ttsProvider: 'elevenlabs' }, fetchImpl) {
  const urls = []; const played = []; let stopped = 0;
  const audio = {
    play: async (url, o) => { played.push(url); o.onElement && o.onElement({ fake: true }); await new Promise(r => setTimeout(r, 5)); },
    stop: () => { stopped++; }
  };
  const settings = new VoiceSettings({ bridge: mkBridge(cfg), storage: mem() });
  const eng = new VoiceEngine({ bridge: mkBridge(cfg), settings, audio, fetchImpl: fetchImpl || (async (u, i) => { urls.push({ u, body: JSON.parse(i.body) }); return { ok: true, blob: async () => new Blob(['x']) }; }) });
  return { eng, urls, played, settings, get stopped() { return stopped; } };
}

test('voice switch: five independent voice slots persist and active selection changes the request voice', () => {
  const storage = mem();
  const s = new VoiceSettings({ bridge: mkBridge({ speed: 1, vol: 1, ttsProvider: 'elevenlabs' }), storage });
  s.setProfileVoice('nova', 'female-one');
  s.setProfileVoice('luna', 'female-two');
  s.setProfileVoice('kael', 'male-one');
  s.setProfileVoice('voice1', 'f6ylgw2vlcB6KTUvdG01');
  s.setProfileVoice('voice3', 'FFcFF31L72wokoFK9wSW');
  assert.deepEqual(s.profiles, { nova: 'female-one', luna: 'female-two', kael: 'male-one', voice1: 'f6ylgw2vlcB6KTUvdG01', voice3: 'FFcFF31L72wokoFK9wSW' });
  assert.equal(s.voiceId, 'female-one');
  assert.equal(s.selectProfile('luna'), true);
  assert.equal(s.voiceId, 'female-two');
  assert.equal(s.elevenBody('Salaan').voice_id, 'female-two');
  const restored = new VoiceSettings({ bridge: mkBridge({ speed: 1, vol: 1, ttsProvider: 'elevenlabs' }), storage });
  assert.equal(restored.activeProfile, 'luna');
  assert.equal(restored.voiceId, 'female-two');
  assert.equal(restored.selectProfile('unknown'), false);
});

test('engine: speaks chunks in order, prefetches, exposes audio to lip sync, status goes loading->speaking->idle', async () => {
  const h = harness(); const states = []; h.eng.on(s => states.push(s.status));
  const audioEvents = []; window.addEventListener('nova:audio', e => audioEvents.push(e.detail.audio));
  await h.eng.speak('First sentence. ' + 'Another one. '.repeat(60));
  assert.ok(h.urls.length >= 2 && h.played.length === h.urls.length);
  assert.ok(h.urls.every(x => x.u === 'https://api.test/api/tts'));
  assert.equal(audioEvents.length, h.played.length);
  assert.deepEqual([...new Set(states)], ['idle', 'loading', 'speaking']);
  assert.equal(h.eng.status, 'idle');
});

test('engine: Somali provider uses the Somali route and sends only text', async () => {
  const h = harness({ speed: 1, vol: 1, ttsProvider: 'somali' });
  await h.eng.speak('Salaan'); assert.equal(h.urls[0].u, 'https://api.test/api/tts/somali'); assert.deepEqual(h.urls[0].body, { text: 'Salaan' });
  const c = h.eng.capabilities(); assert.equal(c.expressiveness, false); assert.equal(c.emotionTags, false);
});

test('engine: mute does nothing; interruption stops playback and later chunks; superseded request is silent', async () => {
  const h = harness(); h.settings.setMuted(true); await h.eng.speak('hello'); assert.equal(h.urls.length, 0);
  h.settings.setMuted(false);
  let current = true; let plays = 0;
  h.eng.audio.play = async (url, o) => { plays++; current = false; };   // user speaks again during the first chunk
  await h.eng.speak('One. ' + 'More text here. '.repeat(80), { isCurrent: () => current });
  assert.equal(plays, 1, 'no further chunks are played once superseded');
  h.eng.stop(); assert.ok(h.stopped >= 1);
});

test('engine: server errors surface as errors with status "error" (never silent success)', async () => {
  const h = harness(undefined, async () => ({ ok: false, status: 502, json: async () => ({ error: 'Voice service failed (502).' }) }));
  await assert.rejects(h.eng.speak('hi'), /Voice service failed/); assert.equal(h.eng.status, 'error');
});

test('speech recognition wrapper normalises errors and reports unsupported browsers', () => {
  const r = new NovaSpeechRecognition({ Impl: null }); let err; r.on({ error: e => { err = e; } }); assert.equal(r.start(), false); assert.equal(err, 'unsupported');
  let inst; class Fake { constructor() { inst = this; } start() { this.onstart(); } abort() {} }
  const events = []; const r2 = new NovaSpeechRecognition({ Impl: Fake, lang: 'so' }).on({ final: t => events.push(['final', t]), error: e => events.push(['error', e]), end: () => events.push(['end']) });
  r2.start(); assert.equal(inst.lang, 'so-SO');
  inst.onresult({ results: [Object.assign([{ transcript: 'salaan' }], { isFinal: true })] }); inst.onend(); assert.deepEqual(events, [['final', 'salaan'], ['end']]);
  r2.start(); inst.onerror({ error: 'not-allowed' }); inst.onend(); assert.deepEqual(events.at(-2), ['error', 'permission_denied']);
});
