import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AvatarRenderer, QUALITY, IDLE_FPS, computePixelRatio, disposeObject } from '../src/avatar/AvatarRenderer.js';
import { freeImageBitmapsAfterUpload } from '../src/avatar/AvatarLoader.js';
import { AvatarController } from '../src/avatar/AvatarController.js';

if (typeof globalThis.matchMedia !== 'function') globalThis.matchMedia = () => ({ matches: false });
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const mk = (q = 'MEDIUM') => new AvatarRenderer({ canvas: {}, container: {}, quality: q });

test('adaptive resolution: render pixels never exceed the tier budget and never exceed the device pixel ratio', () => {
  for (const [name, w, h, dpr] of [['phone', 412, 915, 3], ['small phone', 360, 640, 2.75], ['tablet', 1280, 800, 2], ['desktop', 1920, 1080, 1], ['4K', 3840, 2160, 2]]) {
    for (const quality of ['LOW', 'MEDIUM', 'HIGH']) {
      const r = computePixelRatio({ dpr, width: w, height: h, quality });
      assert.ok(r <= dpr + 1e-9 && r <= QUALITY[quality].pixelRatio + 1e-9, `${name}/${quality} ratio`);
      assert.ok(w * h * r * r <= QUALITY[quality].maxPixels * 1.001 || r === 0.75, `${name}/${quality}: ${Math.round(w * h * r * r)} px`);
    }
  }
});
test('adaptive resolution: sharp on small screens, reduced on large ones, tiers ordered, sane floor', () => {
  assert.equal(computePixelRatio({ dpr: 3, width: 360, height: 640, quality: 'LOW' }), QUALITY.LOW.pixelRatio, 'phone is not forced down to 1x');
  assert.ok(computePixelRatio({ dpr: 3, width: 3840, height: 2160, quality: 'LOW' }) < 0.75 + 1e-9 || computePixelRatio({ dpr: 3, width: 3840, height: 2160, quality: 'LOW' }) === 0.75);
  assert.ok(QUALITY.LOW.maxPixels < QUALITY.MEDIUM.maxPixels && QUALITY.MEDIUM.maxPixels < QUALITY.HIGH.maxPixels);
  assert.ok(QUALITY.LOW.fps < QUALITY.MEDIUM.fps && QUALITY.MEDIUM.fps < QUALITY.HIGH.fps);
  assert.equal(computePixelRatio({ width: 0, height: 0, quality: 'nope' }) >= 0.75, true);
});
test('idle throttle: a resting avatar renders at a reduced frame rate, speaking/active states at the tier rate', () => {
  const r = mk('HIGH'); assert.equal(r.targetFps, 60); r.setIdle(true); assert.equal(r.targetFps, IDLE_FPS); r.setIdle(false); assert.equal(r.targetFps, 60);
  const low = mk('LOW'); low.setIdle(true); assert.equal(low.targetFps, Math.min(30, IDLE_FPS));
});
test('controller: IDLE state lowers the render rate, any active state restores it', () => {
  const calls = []; const stage = { dataset: {}, classList: { toggle() {} }, querySelector: () => null, ownerDocument: { body: { classList: { toggle() {} } } } };
  const c = new AvatarController({ stage, canvas: { hidden: false }, events: new EventTarget() }); c.renderer = { setIdle: v => calls.push(v) };
  c._applyState('IDLE'); c._applyState('SPEAKING'); c._applyState('LISTENING'); assert.deepEqual(calls, [true, false, false]);
});
test('rendering pauses when the avatar view or tab is hidden and resumes when visible; exactly one loop runs', () => {
  const r = mk(); let starts = 0, stops = 0; r.model = {}; r.start = () => { starts++; r.running = true; }; r.stop = () => { stops++; r.running = false; };
  globalThis.document = { visibilityState: 'visible' };
  r.setActive(true); assert.equal(starts, 1); r.setActive(true); assert.equal(starts, 1, 'no duplicate loop');
  r.setActive(false); assert.equal(stops, 1); assert.equal(r.running, false);
  r.setActive(true); r.visible = false; r._sync(); assert.equal(r.running, false, 'off-screen canvas');
  r.visible = true; globalThis.document.visibilityState = 'hidden'; r._sync(); assert.equal(r.running, false, 'background tab');
  delete globalThis.document;
});
test('start() twice never schedules two animation loops', () => {
  const r = mk(); let loops = 0; r.clock = { getDelta() {} }; r._loop = () => { loops++; }; r.start(); r.start(); assert.equal(loops, 1);
});
test('bootstrap pauses the avatar whenever the voice/home view is not the visible page', () => {
  const b = read('../src/nova2/bootstrap.js');
  assert.match(b, /NOVA2\.avatarCtl\.setActive\(on\)/); assert.doesNotMatch(b, /avatarCtl\.setActive\(true\)/);
});
test('lazy loading: Three.js and VRM are imported dynamically, never statically or via preload', () => {
  for (const f of ['AvatarRenderer', 'AvatarLoader', 'AvatarController', 'AnimationController', 'ExpressionController', 'LipSyncController']) assert.doesNotMatch(read(`../src/avatar/${f}.js`), /^\s*import[^;]*from\s+['"]three/m, f);
  assert.match(read('../src/avatar/AvatarRenderer.js'), /await import\('three'\)/);
  const html = read('../index.html'); assert.doesNotMatch(html, /modulepreload|<link[^>]+(three|vrm)/i);
  assert.match(read('../src/nova2/bootstrap.js'), /requestIdleCallback/);
});
test('cleanup: removing a model disposes geometry, materials and textures; disposing the renderer frees the GL context', () => {
  const log = []; const tex = { isTexture: true, dispose: () => log.push('tex') };
  const mesh = { geometry: { dispose: () => log.push('geo') }, material: { map: tex, dispose: () => log.push('mat') } };
  const root = { traverse: f => f(mesh) }; disposeObject(root); assert.deepEqual(log, ['geo', 'tex', 'mat']);
  const r = mk(); r.model = root; r.scene = { remove() {} }; r.ro = { disconnect: () => log.push('ro') }; r.io = { disconnect: () => log.push('io') };
  r.renderer = { dispose: () => log.push('renderer'), forceContextLoss: () => log.push('ctx') }; globalThis.document = { removeEventListener() {} };
  log.length = 0; r.dispose(); delete globalThis.document;
  for (const k of ['ro', 'io', 'geo', 'tex', 'mat', 'renderer', 'ctx']) assert.ok(log.includes(k), k);
  assert.equal(r.model, null); assert.equal(r.disposed, true);
});
test('CPU texture copies are freed after the GPU upload (once per shared texture, safe for non-bitmap images)', () => {
  let closed = 0, prev = 0; const orig = function () { prev++; }; const shared = { isTexture: true, image: { close: () => closed++ }, onUpdate: orig }, plain = { isTexture: true, image: {} };
  const root = { traverse: f => { f({ material: { map: shared, emissiveMap: shared } }); f({ material: [{ map: plain }] }); } };
  assert.equal(freeImageBitmapsAfterUpload(root), 2);
  shared.onUpdate(shared); plain.onUpdate(plain); assert.equal(closed, 1); assert.equal(prev, 1, 'original onUpdate still runs'); assert.equal(shared.onUpdate, orig, 'original handler restored');
});
test('controller toggles page-level lite mode for LOW quality and frees bitmaps on load', () => {
  const toggles = []; const stage = { dataset: {}, classList: { toggle() {} }, querySelector: () => null, ownerDocument: { body: { classList: { toggle: (n, v) => toggles.push([n, v]) } } } };
  const c = new AvatarController({ stage, canvas: { hidden: false }, events: new EventTarget() });
  c.setQuality('LOW'); c.setQuality('HIGH'); assert.deepEqual(toggles.filter(t => t[0] === 'perf-lite'), [['perf-lite', true], ['perf-lite', false]]);
  assert.match(read('../src/avatar/AvatarController.js'), /freeImageBitmapsAfterUpload\(asset\.scene\)/);
});
test('CSS: no full-screen blur filters on animated layers; LOW quality turns decorative loops off', () => {
  const html = read('../index.html'); assert.doesNotMatch(html, /\.ambient-field::before\{[^}]*filter:blur/);
  assert.match(html, /body\.perf-lite::before[^{]*\{animation:none!important\}/);
  const glass = (html.match(/<style id="liquid-glass">([\s\S]*?)<\/style>/) || [])[1]; assert.doesNotMatch(glass, /@keyframes/);
});

// ---- real model assets: GPU texture memory budget
function textures(name) {
  const d = fs.readFileSync(new URL(`../assets/avatar/${name}`, import.meta.url)), len = d.readUInt32LE(12), j = JSON.parse(d.toString('utf8', 20, 20 + len)), bin = 20 + len + 8;
  return j.images.map(im => { const bv = j.bufferViews[im.bufferView], o = bin + (bv.byteOffset || 0); return [d.readUInt32BE(o + 16), d.readUInt32BE(o + 20)]; });
}
const gpuMB = t => t.reduce((s, [w, h]) => s + w * h * 4 * 1.34, 0) / 1048576;
test('asset budget: estimated GPU texture memory (RGBA + mipmaps) per avatar', () => {
  const a = gpuMB(textures('nova.vrm')), b = gpuMB(textures('nova-b.vrm')), bl = gpuMB(textures('nova-b.lite.vrm')), orig = gpuMB(textures('../../source-assets/avatar/nova-b.original.vrm'));
  console.log(`# GPU texture MB  A=${a.toFixed(0)}  B=${b.toFixed(0)}  B-lite=${bl.toFixed(0)}  B-original=${orig.toFixed(0)}`);
  assert.ok(a < 80 && bl < 60 && b < 180, `budget A=${a.toFixed(0)} B=${b.toFixed(0)} lite=${bl.toFixed(0)}`); assert.ok(bl < b && b < orig * 0.6);
});
