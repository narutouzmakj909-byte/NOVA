import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LipSyncController, SpeechEnvelope, mouthFromLevel } from '../src/avatar/LipSyncController.js';
import { ExpressionController } from '../src/avatar/ExpressionController.js';
import { AvatarController } from '../src/avatar/AvatarController.js';

if (typeof globalThis.matchMedia !== 'function') globalThis.matchMedia = () => ({ matches: false });
const fakeVrm = names => { const values = {}; return { values, expressionManager: { getExpression: n => (names.includes(n) ? {} : null), setValue: (n, v) => { values[n] = v; } } }; };
const VOWELS = ['a', 'i', 'u', 'e', 'o', 'blink', 'joy'];
// Fake Web Audio analyser: `amp` (0..1 byte level) and `tilt` ('low' | 'mid' | 'high') are scripted by each test.
function analyser() {
  const a = { amp: 0, tilt: 'mid', fftSize: 512, frequencyBinCount: 256,
    getByteFrequencyData(d) { const hz = 16000 / 512; for (let i = 0; i < d.length; i++) { const f = i * hz, band = f < 800 ? 'low' : f < 2500 ? 'mid' : 'high'; d[i] = Math.round(255 * a.amp * (band === a.tilt ? 1 : 0.1)); } } };
  return a;
}
const rig = (names = VOWELS) => { const vrm = fakeVrm(names), ex = new ExpressionController({ vrm }), an = analyser(), lip = new LipSyncController({ audioManager: { getContext: () => ({ sampleRate: 16000 }) }, expressions: ex }); lip.attachAnalyser(an, 16000); return { vrm, ex, an, lip }; };
const run = (r, frames, dt = 1 / 60) => { for (let i = 0; i < frames; i++) { r.lip.update(dt); r.ex.update(dt); } };

test('envelope: silence and a steady noise floor never open the mouth', () => {
  const e = new SpeechEnvelope(); for (let i = 0; i < 300; i++) assert.equal(e.process(i % 2 ? 0.012 : 0.018, 1 / 60), 0);
});
test('envelope: speech opens the jaw, quiet speech still opens it, and silence closes it again', () => {
  const e = new SpeechEnvelope(); let l = 0; for (let i = 0; i < 20; i++) l = e.process(0.3, 1 / 60); assert.ok(l > 0.5, 'normal speech');
  for (let i = 0; i < 90; i++) l = e.process(0.0, 1 / 60); assert.equal(l, 0, 'closed after speech ends');
  const q = new SpeechEnvelope(); for (let i = 0; i < 30; i++) l = q.process(0.09, 1 / 60); assert.ok(l > 0.3, 'quiet voices are not ignored');
});
test('envelope: hysteresis stops chatter when loudness hovers around the threshold', () => {
  const e = new SpeechEnvelope(); let flips = 0, prev = false;
  for (let i = 0; i < 600; i++) { e.process(0.045 + 0.006 * Math.sin(i * 0.7), 1 / 60); if (e.open !== prev) { flips++; prev = e.open; } }
  assert.ok(flips <= 2, `flips=${flips}`);
});
test('shapes: dominant spectral band picks the vowel; weights stay bounded; silence is all zero', () => {
  const o = mouthFromLevel(0.8, { low: 0.8, mid: 0.1, high: 0.1 }), ee = mouthFromLevel(0.8, { low: 0.1, mid: 0.1, high: 0.8 }), aa = mouthFromLevel(0.8, { low: 0.1, mid: 0.8, high: 0.1 });
  assert.ok(o.oh > o.ee && ee.ee > ee.oh && aa.aa > aa.ee && aa.aa > aa.oh);
  for (const m of [o, ee, aa]) for (const v of Object.values(m)) assert.ok(v >= 0 && v <= 0.9);
  assert.deepEqual(mouthFromLevel(0.01, { low: 1, mid: 0, high: 0 }), { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
});
test('start: real audio opens the VRM A/I/U/E/O expressions of the model', () => {
  const r = rig(); r.an.amp = 0.5; r.an.tilt = 'high'; run(r, 30);
  assert.equal(r.lip.mode, 'analyser'); assert.ok(r.vrm.values.e > 0.1, 'E shape from a bright spectrum'); assert.ok(r.lip.mouth.aa > 0);
});
test('stop: when speech ends the mouth is written back to 0 on the model (does not freeze open)', () => {
  const r = rig(); r.an.amp = 0.5; run(r, 30); assert.ok(r.vrm.values.a > 0.1);
  r.lip.stop(); run(r, 3);
  assert.equal(r.lip.mode, 'none'); for (const k of ['a', 'i', 'u', 'e', 'o']) assert.equal(r.vrm.values[k], 0, k);
  assert.deepEqual(r.lip.mouth, { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
});
test('stop: silence on a still-attached analyser also closes the mouth within half a second', () => {
  const r = rig(); r.an.amp = 0.5; run(r, 30); r.an.amp = 0; run(r, 30);
  for (const k of ['a', 'i', 'u', 'e', 'o']) assert.equal(r.vrm.values[k] || 0, 0, k);
});
test('no random motion: identical audio gives identical mouth frames; no audio gives none', () => {
  const trace = () => { const r = rig(); const out = []; for (let i = 0; i < 120; i++) { r.an.amp = 0.4 * (0.5 + 0.5 * Math.sin(i / 5)); r.lip.update(1 / 60); out.push(r.lip.mouth.aa.toFixed(6)); } return out.join(); };
  assert.equal(trace(), trace());
  const idle = new LipSyncController({ audioManager: { getContext: () => null }, expressions: new ExpressionController({ vrm: fakeVrm(VOWELS) }) });
  for (let i = 0; i < 60; i++) idle.update(1 / 60); assert.deepEqual(idle.mouth, { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
});
test('emotions: a strong smile scales speech movement down instead of fighting it; blink is untouched', () => {
  const a = rig(), b = rig(); b.ex.setTargets({ happy: 1 }); for (let i = 0; i < 60; i++) b.ex.update(1 / 60);
  a.an.amp = b.an.amp = 0.5; run(a, 30); run(b, 30);
  assert.ok(b.lip.mouth.aa < a.lip.mouth.aa); assert.ok(b.lip.mouth.aa > 0.2, 'still clearly talking');
  b.ex.setOverlay('blink', 1); b.ex.update(1 / 60); assert.equal(b.vrm.values.blink, 1);
});
test('both avatars lip-sync independently (separate expression targets)', () => {
  const A = rig(), B = rig(); A.an.amp = 0.5; run(A, 20); run(B, 20);
  assert.ok(A.vrm.values.a > 0.1); assert.ok(!B.vrm.values.a, 'B untouched while only A speaks');
  B.an.amp = 0.5; B.an.tilt = 'low'; run(B, 20); assert.ok(B.vrm.values.o > 0.1);
});
test('lip sync never claims phoneme accuracy', () => {
  assert.equal(rig().lip.phonemeAccurate, false);
  assert.match(fs.readFileSync(new URL('../src/avatar/LipSyncController.js', import.meta.url), 'utf8'), /NOT phoneme-accurate/);
});

function ctlWith() {
  const events = new EventTarget(), stage = { classList: { toggle() {} }, dataset: {}, querySelector: () => null, ownerDocument: { body: { classList: { toggle() {} } } } };
  const c = new AvatarController({ stage, canvas: { hidden: false }, events }); c.bind(); return { c, events };
}
test('controller: Gemini nova:audio attaches the analyser; nova:audio-ended stops the mouth', () => {
  const { c, events } = ctlWith(); const calls = []; c.lip = { attachAnalyser: (a, sr) => calls.push(['attach', a, sr]), stop: () => calls.push(['stop']), attach() {} };
  const an = analyser(); events.dispatchEvent(new CustomEvent('nova:audio', { detail: { analyser: an, sampleRate: 48000 } }));
  assert.deepEqual(calls[0], ['attach', an, 48000]); assert.equal(c._audio.analyser, an);
  events.dispatchEvent(new CustomEvent('nova:audio-ended')); assert.deepEqual(calls[1], ['stop']); assert.equal(c._audio, null);
});
test('controller: speech that is already playing is remembered so a switched avatar keeps talking', () => {
  const { c, events } = ctlWith(); const an = analyser(); events.dispatchEvent(new CustomEvent('nova:audio', { detail: { analyser: an, sampleRate: 24000 } }));
  assert.equal(c._audio.analyser, an, 'available to the next avatar'); assert.equal(c.lip, undefined);
  assert.match(fs.readFileSync(new URL('../src/avatar/AvatarController.js', import.meta.url), 'utf8'), /if \(this\._audio\) this\.lip\.attachAnalyser/);
});
test('Gemini Live stays the voice provider: session still emits analyser audio events and has no ElevenLabs routing', () => {
  const src = fs.readFileSync(new URL('../src/voice/GeminiLiveVoiceSession.mjs', import.meta.url), 'utf8');
  assert.match(src, /new CustomEvent\('nova:audio'/); assert.match(src, /new CustomEvent\('nova:audio-ended'/); assert.match(src, /createAnalyser/);
  assert.doesNotMatch(src, /elevenlabs/i);
});
