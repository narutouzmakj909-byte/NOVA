// Tests against the REAL bundled model file (assets/avatar/nova.vrm). No mocks: parses the actual GLB/VRM bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeFraming, landmarksFromBones } from '../src/avatar/framing.js';

const FILE = new URL('../assets/avatar/nova.vrm', import.meta.url);
function parse() {
  const d = fs.readFileSync(FILE);
  assert.equal(d.toString('latin1', 0, 4), 'glTF', 'not a GLB container');
  assert.equal(d.readUInt32LE(12 + 0 + 0) > 0, true);
  const len = d.readUInt32LE(12); assert.equal(d.toString('latin1', 16, 20), 'JSON');
  assert.equal(d.readUInt32LE(8), d.length, 'GLB length header must match file size');
  return JSON.parse(d.toString('utf8', 20, 20 + len));
}
const j = parse(), vrm = j.extensions.VRM;
const W = (() => { // world position of a node (translation-only chain is enough for this rig)
  const par = {}; j.nodes.forEach((n, i) => (n.children || []).forEach(c => (par[c] = i)));
  return i => { let p = [0, 0, 0]; for (let k = i; k !== undefined; k = par[k]) { const t = j.nodes[k].translation || [0, 0, 0]; p = p.map((v, a) => v + t[a]); } return p; };
})();
const bone = n => W(vrm.humanoid.humanBones.find(b => b.bone === n).node);

test('real VRM file exists, is a valid VRM 0.x GLB with humanoid + license', () => {
  assert.ok(fs.statSync(FILE).size > 1_000_000);
  assert.ok(j.extensionsUsed.includes('VRM'));
  assert.ok(vrm.humanoid.humanBones.length >= 50);
  assert.match(vrm.meta.otherLicenseUrl || '', /redistribution=allow/);
  assert.match(vrm.meta.otherLicenseUrl || '', /corporate_commercial_use=allow/);
});
test('model has lip-sync, blink and emotion expressions NOVA maps to', () => {
  const names = vrm.blendShapeMaster.blendShapeGroups.map(g => g.presetName + ':' + g.name);
  for (const need of ['a:A', 'i:I', 'u:U', 'e:E', 'o:O', 'blink:Blink', 'joy:Joy', 'sorrow:Sorrow', 'fun:Fun', 'unknown:Surprised']) assert.ok(names.includes(need), 'missing ' + need);
});
test('model has spring-bone (hair) groups', () => {
  assert.ok(vrm.secondaryAnimation.boneGroups.length >= 10);
});
test('ExpressionController knows this model\'s custom "Surprised" expression', async () => {
  const src = fs.readFileSync(new URL('../src/avatar/ExpressionController.js', import.meta.url), 'utf8');
  assert.match(src, /'Surprised'/);
});
test('avatar gaze-follow is wired on the canvas and gated to the ready phase', () => {
  const src = fs.readFileSync(new URL('../src/avatar/AvatarController.js', import.meta.url), 'utf8');
  // Gaze-follow exists: pointer/touch over the avatar canvas drives setGaze.
  assert.match(src, /_bindGaze/);
  assert.match(src, /pointermove|touchmove/i);
  assert.match(src, /setGaze/);
  // It is safe: it only acts when the avatar is ready, so it never fights the UI.
  assert.match(src, /status\.phase !== 'ready'/);
  // Other animation/render modules stay free of direct pointer handlers.
  for (const f of ['AnimationController', 'AvatarRenderer', 'AvatarState', 'ExpressionController', 'LipSyncController']) {
    const s = fs.readFileSync(new URL(`../src/avatar/${f}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /pointerdown|pointermove|pointerup|touchstart|touchmove|\bclick\b|mousedown/i, f);
  }
});
test('framing from REAL bone heights: head to upper chest, shoulders in, no waist (portrait + landscape)', () => {
  const top = Math.max(...j.accessors.filter(a => a.type === 'VEC3' && a.max).map(a => a.max[1]));
  const lm = landmarksFromBones({ boxTopY: top, chestY: bone('chest')[1], upperArmX: bone('leftUpperArm')[0] });
  const hips = bone('hips')[1], shoulderY = bone('leftShoulder')[1], shoulderX = Math.abs(bone('leftUpperArm')[0]) + 0.05;
  for (const aspect of [0.46, 0.56, 0.75, 1.0, 1.78, 2.2]) {
    const f = computeFraming({ ...lm, fov: 26, aspect });
    const yTop = f.centerY + f.visibleH / 2, yBot = f.centerY - f.visibleH / 2;
    assert.ok(yTop >= top, `head top cropped @${aspect}`);
    assert.ok(yBot > hips + 0.02, `waist/hips visible @${aspect}`);
    assert.ok(yBot <= bone('upperChest')[1], `upper chest not visible @${aspect}`);
    assert.ok(shoulderY < yTop && shoulderY > yBot, `shoulders vertically out @${aspect}`);
    if (aspect >= 0.55) assert.ok(f.visibleW / 2 >= shoulderX, `shoulders clipped sideways @${aspect}`);
  }
});
test('framing reports clipped shoulders instead of showing the waist on very narrow canvases', () => {
  const f = computeFraming({ top: 1.74, bottom: 1.15, halfW: 0.21, aspect: 0.3 });
  assert.equal(f.shouldersClipped, true);
  assert.ok(f.visibleH <= (1.74 - 1.15) * 1.2 + 1e-9);
});

import { projectY, fadeBand } from '../src/avatar/framing.js';
test('FULL-SCREEN layout with UI insets (real bone heights): head clear of header, shoulders+upper chest in, waist/hips/legs fully hidden', () => {
  const top = Math.max(...j.accessors.filter(a => a.type === 'VEC3' && a.max).map(a => a.max[1]));
  const lm = landmarksFromBones({ boxTopY: top, chestY: bone('chest')[1], upperArmX: bone('leftUpperArm')[0] });
  // [aspect, insetTop, insetBottom]: tall phone, normal phone, small phone, landscape phone, tablet, desktop
  for (const [aspect, it, ib] of [[0.46, 0.07, 0.19], [0.5, 0.08, 0.2], [0.6, 0.1, 0.24], [2.1, 0.17, 0.3], [0.75, 0.07, 0.15], [1.6, 0.09, 0.2]]) {
    const f = computeFraming({ ...lm, fov: 26, aspect, insetTop: it, insetBottom: ib });
    const tag = `aspect ${aspect}`;
    assert.ok(projectY(top, f) >= it - 1e-6, `${tag}: hair top under the header`);
    assert.ok(projectY(top, f) <= it + 0.1, `${tag}: excessive empty space above head`);
    assert.ok(projectY(bone('upperChest')[1], f) < 1 - ib, `${tag}: upper chest hidden by bottom controls`);
    assert.ok(projectY(bone('leftShoulder')[1], f) > it, `${tag}: shoulders under header`);
    const fb = fadeBand(f, bone('chest')[1]);
    assert.ok(projectY(bone('spine')[1], f) >= fb.end - 1e-6, `${tag}: waist (spine) not fully faded out`);
    assert.ok(projectY(bone('hips')[1], f) >= fb.end - 1e-6, `${tag}: hips visible`);
    assert.ok(fb.start < fb.end);
    if (aspect >= 0.55) assert.ok(f.visibleW / 2 >= Math.abs(bone('leftUpperArm')[0]) + 0.05, `${tag}: shoulders clipped sideways`);
  }
});
