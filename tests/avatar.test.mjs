import test from 'node:test';
import assert from 'node:assert/strict';
import { AvatarStateMachine, StateProfiles, fromLegacy, AvatarStates } from '../src/avatar/AvatarState.js';
import { ExpressionController } from '../src/avatar/ExpressionController.js';
import { mouthFromBands, LipSyncController } from '../src/avatar/LipSyncController.js';

test('all required avatar states have a profile and legacy NOVA states map to them', () => {
  for (const s of ['IDLE','LISTENING','THINKING','SEARCHING','SPEAKING','HAPPY','SURPRISED','CONFUSED','ERROR']) assert.ok(StateProfiles[s] && AvatarStates[s], s);
  for (const [k, v] of Object.entries(fromLegacy)) assert.ok(StateProfiles[v], k);
  assert.equal(fromLegacy.searching, 'SEARCHING');
});

test('state machine follows app events and emotions return to the base state', async () => {
  let t = 0; const sm = new AvatarStateMachine({ now: () => t });
  const seen = []; sm.subscribe(s => seen.push(s));
  sm.set('LISTENING'); sm.set('THINKING'); sm.set('SPEAKING');
  assert.equal(sm.state, 'SPEAKING');
  sm.react('HAPPY', 1000); assert.equal(sm.state, 'HAPPY');
  t = 1500; assert.equal(sm.state, 'SPEAKING', 'overlay expired, real state is back');
  sm.set('ERROR'); assert.equal(sm.state, 'ERROR');
  sm.dispose();
});

function fakeVrm(supported) {
  const values = {};
  return { values, expressionManager: { getExpression: n => (supported.includes(n) ? {} : null), setValue: (n, v) => { values[n] = v; } } };
}
test('expressions: smooth toward target, only apply supported VRM expressions, blink/mouth overlays are immediate', () => {
  const vrm = fakeVrm(['happy', 'blink', 'aa']);
  const ex = new ExpressionController({ vrm });
  ex.setTargets({ happy: 1, sad: 1 });
  for (let i = 0; i < 60; i++) ex.update(1 / 30);
  assert.ok(vrm.values.happy > 0.95);
  assert.ok(!('sad' in vrm.values), 'unsupported expression is never written');
  ex.setOverlay('blink', 1); ex.setOverlay('aa', 0.4); ex.update(1 / 60);
  assert.equal(vrm.values.blink, 1); assert.equal(vrm.values.aa, 0.4);
  assert.equal(ex.supports('happy'), true); assert.equal(ex.supports('angry'), false);
});

test('expressions: GLB morph targets through name aliases', () => {
  const mesh = { morphTargetDictionary: { mouthSmile: 0, eyeBlinkLeft: 1, jawOpen: 2 }, morphTargetInfluences: [0, 0, 0] };
  const ex = new ExpressionController({ morphMeshes: [mesh] });
  assert.equal(ex.supports('happy'), true); assert.equal(ex.supports('angry'), false);
  ex.setTargets({ happy: 1 }); for (let i = 0; i < 60; i++) ex.update(1 / 30);
  assert.ok(mesh.morphTargetInfluences[0] > 0.95);
  ex.setOverlay('aa', 0.5); ex.update(1 / 60); assert.equal(mesh.morphTargetInfluences[2], 0.5);
});

test('lip sync: silence closes the mouth, louder audio opens it, shape weights stay bounded', () => {
  const silent = mouthFromBands({ rms: 0, low: 0, mid: 0, high: 0 });
  assert.deepEqual(silent, { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
  const quiet = mouthFromBands({ rms: 0.08, low: 5, mid: 8, high: 2 }), loud = mouthFromBands({ rms: 0.4, low: 5, mid: 8, high: 2 });
  assert.ok(loud.aa > quiet.aa);
  for (const v of Object.values(loud)) assert.ok(v >= 0 && v <= 1);
  const vowelO = mouthFromBands({ rms: 0.3, low: 20, mid: 2, high: 1 }), vowelE = mouthFromBands({ rms: 0.3, low: 1, mid: 3, high: 20 });
  assert.ok(vowelO.oh > vowelE.oh); assert.ok(vowelE.ee > vowelO.ee);
});

test('lip sync keeps the mouth closed when no real audio analyser is available', () => {
  const ex = new ExpressionController({ vrm: fakeVrm(['aa']) });
  const lip = new LipSyncController({ audioManager: { getContext: () => null }, expressions: ex });
  const handlers = {}; const audio = { paused: false, addEventListener: (e, f) => { handlers[e] = f; } };
  lip.attach(audio);
  assert.equal(lip.mode, 'none');
  for (let i = 0; i < 20; i++) lip.update(1 / 30);
  assert.deepEqual(lip.mouth, { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
  handlers.ended();
  assert.equal(lip.mode, 'none');
  assert.equal(ex.overlay.aa, undefined);
});

test('lip sync reads a Gemini analyser directly and moves the mouth', () => {
  const vrm = fakeVrm(['a', 'i', 'u', 'e', 'o']);
  const ex = new ExpressionController({ vrm });
  const analyser = {
    fftSize: 512,
    frequencyBinCount: 256,
    getByteFrequencyData(data) { data.fill(100); }
  };
  const lip = new LipSyncController({
    audioManager: { getContext: () => ({ sampleRate: 16000 }) },
    expressions: ex
  });

  lip.attachAnalyser(analyser, 16000);
  assert.equal(lip.mode, 'analyser');
  lip.update(1 / 30);
  assert.ok(lip.mouth.aa > 0, 'mouth opening should respond to analyser data');
  ex.update(1 / 60);
  assert.ok(vrm.values.a > 0, 'VRM vowel expression should receive the mouth movement');
  lip.detach();
  assert.equal(lip.mode, 'none');
});

test('VRM 0.x mouth aliases map logical lip-sync shapes to the model vowels', () => {
  const vrm = fakeVrm(['a', 'i', 'u', 'e', 'o', 'blink', 'joy', 'sorrow', 'fun']);
  const ex = new ExpressionController({ vrm });

  for (const name of ['aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'happy', 'sad', 'relaxed']) {
    assert.equal(ex.supports(name), true, `${name} should map to a real VRM expression`);
  }

  ex.setOverlay('aa', 0.7);
  ex.setOverlay('ih', 0.4);
  ex.setOverlay('ou', 0.5);
  ex.setOverlay('ee', 0.3);
  ex.setOverlay('oh', 0.6);
  ex.update(1 / 60);

  assert.equal(vrm.values.a, 0.7);
  assert.equal(vrm.values.i, 0.4);
  assert.equal(vrm.values.u, 0.5);
  assert.equal(vrm.values.e, 0.3);
  assert.equal(vrm.values.o, 0.6);

  ex.setOverlay('aa', 0);
  ex.update(1 / 60);
  assert.equal(vrm.values.a, 0, 'mouth expression returns to closed');
});
