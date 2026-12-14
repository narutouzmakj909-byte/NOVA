// Tests against the REAL bundled Avatar B files (AvatarSample_B). No mocks: parses the actual GLB/VRM bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeFraming, landmarksFromBones } from '../src/avatar/framing.js';
import { AVATARS, getAvatar } from '../src/avatar/AvatarRegistry.js';

const url = n => new URL(`../assets/avatar/${n}`, import.meta.url);
function parse(name) {
  const d = fs.readFileSync(url(name));
  assert.equal(d.toString('latin1', 0, 4), 'glTF'); assert.equal(d.readUInt32LE(8), d.length, 'GLB length header matches file size');
  const len = d.readUInt32LE(12); assert.equal(d.toString('latin1', 16, 20), 'JSON');
  const j = JSON.parse(d.toString('utf8', 20, 20 + len));
  const binOff = 20 + len + 8, imgs = j.images.map(im => { const bv = j.bufferViews[im.bufferView], o = binOff + (bv.byteOffset || 0); const b = d.subarray(o, o + bv.byteLength); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; });
  return { j, imgs, size: d.length };
}
const full = parse('nova-b.vrm'), lite = parse('nova-b.lite.vrm'), a = parse('nova.vrm');
const vrm = full.j.extensions.VRM;

test('Avatar B is AvatarSample_B by VRoid Project and A is untouched and distinct', () => {
  assert.equal(vrm.meta.title, 'AvatarSample_B'); assert.equal(vrm.meta.author, 'VRoid Project');
  assert.notEqual(a.j.extensions.VRM.meta.title, 'AvatarSample_B');
  assert.equal(fs.statSync(url('nova.vrm')).size, 7189724, 'Avatar A file must stay byte-for-byte the shipped size');
});
test('Avatar B license allows redistribution, modification and commercial use without credit', () => {
  const u = vrm.meta.otherLicenseUrl;
  for (const k of ['redistribution=allow', 'modification=allow', 'corporate_commercial_use=allow', 'credit=unnecessary', 'allowed_to_use_user=everyone']) assert.ok(u.includes(k), k);
});
test('Avatar B has the lip-sync, blink and emotion expressions NOVA maps to', () => {
  const names = vrm.blendShapeMaster.blendShapeGroups.map(g => g.presetName + ':' + g.name);
  for (const need of ['a:A', 'i:I', 'u:U', 'e:E', 'o:O', 'blink:Blink', 'blink_l:Blink_L', 'blink_r:Blink_R', 'joy:Joy', 'sorrow:Sorrow', 'fun:Fun', 'angry:Angry', 'unknown:Surprised']) assert.ok(names.includes(need), 'missing ' + need);
});
test('Avatar B keeps its full humanoid rig and spring bones (hair/clothes physics)', () => {
  assert.equal(vrm.humanoid.humanBones.length, 54); assert.ok(vrm.secondaryAnimation.boneGroups.length >= 10);
  const have = new Set(vrm.humanoid.humanBones.map(b => b.bone));
  for (const b of ['head', 'neck', 'chest', 'spine', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftShoulder', 'rightShoulder', 'leftEye', 'rightEye']) assert.ok(have.has(b), b);
});
test('Avatar B framing: head to just below the chest with both shoulders in view', () => {
  const par = {}; full.j.nodes.forEach((n, i) => (n.children || []).forEach(c => (par[c] = i)));
  const W = i => { let p = [0, 0, 0]; for (let k = i; k !== undefined; k = par[k]) { const t = full.j.nodes[k].translation || [0, 0, 0]; p = p.map((v, x) => v + t[x]); } return p; };
  const bone = n => W(vrm.humanoid.humanBones.find(b => b.bone === n).node);
  const head = bone('head'), chest = bone('chest'), arm = bone('leftUpperArm');
  assert.ok(head[1] > chest[1] && chest[1] > 0.5, 'rig is upright and sane');
  const lm = landmarksFromBones({ boxTopY: head[1] + 0.2, chestY: chest[1], upperArmX: Math.abs(arm[0]) });
  const f = computeFraming({ ...lm, fov: 26, aspect: 0.5, insetTop: 0, insetBottom: 0 });
  assert.ok(Number.isFinite(f.distance) && f.distance > 0.3 && f.distance < 12); assert.ok(f.centerY > chest[1] - 0.1 && f.centerY < head[1] + 0.2);
});
test('Avatar B textures: full variant <= 2048 px, lite variant <= 1024 px, thumbnail small; no 4096 maps left', () => {
  assert.ok(full.imgs.every(i => Math.max(i.w, i.h) <= 2048)); assert.ok(lite.imgs.every(i => Math.max(i.w, i.h) <= 1024));
  assert.ok(lite.size < full.size && full.size < 16_000_000);
  assert.equal(lite.j.extensions.VRM.meta.title, 'AvatarSample_B');
  assert.deepEqual(lite.j.extensions.VRM.blendShapeMaster, vrm.blendShapeMaster, 'expressions identical in the lite variant');
  assert.equal(lite.j.nodes.length, full.j.nodes.length, 'rig/geometry untouched by optimization');
});
test('registry points Avatar B at its real files and previews exist', () => {
  const b = getAvatar('b'); assert.equal(b.paths[0], '/assets/avatar/nova-b.vrm'); assert.equal(b.lite, '/assets/avatar/nova-b.lite.vrm');
  for (const d of AVATARS) assert.ok(fs.existsSync(new URL('..' + d.preview, import.meta.url)), d.preview);
});
test('original source file is kept for re-optimizing', () => { assert.ok(fs.statSync(new URL('../source-assets/avatar/nova-b.original.vrm', import.meta.url)).size > 20_000_000); });
