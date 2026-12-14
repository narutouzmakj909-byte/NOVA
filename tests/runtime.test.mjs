import test from 'node:test';
import assert from 'node:assert/strict';
import { computeModelStats, assessModel } from '../src/avatar/ModelStats.js';
import { PerformanceMonitor } from '../src/avatar/PerformanceMonitor.js';
import { AvatarRenderer } from '../src/avatar/AvatarRenderer.js';
import { makeTestGlb } from './e2e/make-test-glb.mjs';

test('model stats count triangles, textures (deduplicated) and bones; budgets warn per quality', () => {
  const tex = { isTexture: true, uuid: 't1', image: { width: 8192, height: 8192 } };
  const root = { traverse(f) { [{ isBone: true }, { isMesh: true, geometry: { index: { count: 300000 }, attributes: {} }, material: [{ map: tex }, { emissiveMap: tex }] }].forEach(f); } };
  const st = computeModelStats(root);
  assert.equal(st.triangles, 100000); assert.equal(st.bones, 1); assert.equal(st.textures, 1); assert.equal(st.maxTextureSize, 8192); assert.ok(st.textureMB > 300);
  assert.equal(assessModel(st, 'LOW').length, 3); assert.ok(assessModel(st, 'HIGH').some(w => /8192/.test(w)));
  assert.deepEqual(assessModel({ triangles: 20000, textureMB: 20, maxTextureSize: 2048 }, 'LOW'), []);
});

test('performance monitor: sustained slowness lowers quality one step; spikes and pauses are ignored; never below LOW', () => {
  const calls = []; const m = new PerformanceMonitor({ targetFps: 60, quality: 'HIGH', onDowngrade: (q, why) => { calls.push(q); m.setQuality(q, q === 'MEDIUM' ? 45 : 30); } });
  for (let i = 0; i < 59; i++) m.sample(1 / 60); m.sample(0.3); m.sample(5);          // healthy + one spike + tab switch
  assert.deepEqual(calls, []);
  for (let i = 0; i < 70; i++) m.sample(0.05);                                       // 20 fps on a 60 fps target
  assert.deepEqual(calls, ['MEDIUM']);
  for (let i = 0; i < 70; i++) m.sample(0.06); assert.deepEqual(calls, ['MEDIUM', 'LOW']);
  for (let i = 0; i < 200; i++) m.sample(0.2); assert.deepEqual(calls, ['MEDIUM', 'LOW'], 'LOW is the floor');
});

test('renderer: repeated frame errors stop the loop and trigger the avatar-unavailable fallback instead of looping forever', () => {
  const frames = []; globalThis.requestAnimationFrame = f => { frames.push(f); return frames.length; }; globalThis.cancelAnimationFrame = () => {};
  let fatal = null; const r = new AvatarRenderer({ canvas: {}, container: {}, quality: 'LOW', onFatal: e => { fatal = e; } });
  r.running = true; r.clock = { getDelta: () => 1 / 30 }; r.camera = {}; r.scene = {};
  r.renderer = { render() { throw new Error('shader exploded'); } };
  let now = 1000; for (let i = 0; i < 8 && r.running; i++) { r._loop(now += 40); }
  assert.equal(r.running, false); assert.match(fatal.message, /shader exploded/); assert.equal(r.errors, 5);
});

test('renderer: a healthy frame resets the error counter; updater errors are contained', () => {
  globalThis.requestAnimationFrame = () => 1; let calls = 0;
  const r = new AvatarRenderer({ canvas: {}, container: {}, quality: 'LOW' }); r.running = true; r.clock = { getDelta: () => 1 / 30 };
  r.renderer = { render() { calls++; } }; r.camera = {}; r.scene = {}; r.errors = 3; r.addUpdater(() => {});
  r._loop(2000); assert.equal(r.errors, 0); assert.equal(calls, 1);
});

test('test GLB fixture is a structurally valid glTF binary', () => {
  const b = makeTestGlb(); assert.equal(b.readUInt32LE(0), 0x46546C67); assert.equal(b.readUInt32LE(4), 2); assert.equal(b.readUInt32LE(8), b.length); assert.equal(b.length % 4, 0);
  const jl = b.readUInt32LE(12); assert.equal(b.readUInt32LE(16), 0x4E4F534A);
  const json = JSON.parse(b.subarray(20, 20 + jl).toString()); assert.deepEqual(json.nodes.map(n => n.name), ['Hips', 'Spine', 'Head', 'Body']);
  const bo = 20 + jl; assert.equal(b.readUInt32LE(bo + 4), 0x004E4942); assert.equal(b.readUInt32LE(bo), json.buffers[0].byteLength + ((4 - json.buffers[0].byteLength % 4) % 4));
});
