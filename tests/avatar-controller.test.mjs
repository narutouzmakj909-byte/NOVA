import test from 'node:test';
import assert from 'node:assert/strict';
import { AvatarController } from '../src/avatar/AvatarController.js';
import { AnimationController } from '../src/avatar/AnimationController.js';

// defaultQuality() reads the browser global matchMedia; stub it for Node.
if (typeof globalThis.matchMedia !== 'function') {
  globalThis.matchMedia = () => ({ matches: false });
}

function fakeCanvas() {
  const listeners = {};
  return {
    hidden: false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    addEventListener(type, fn, opts) { (listeners[type] = listeners[type] || []).push({ fn, opts }); },
    removeEventListener(type, fn) { const a = listeners[type] || []; const i = a.findIndex(x => x.fn === fn); if (i >= 0) a.splice(i, 1); },
    _count(type) { return (listeners[type] || []).length; },
    _fire(type, ev) { (listeners[type] || []).slice().forEach(x => x.fn(ev)); }
  };
}
function fakeStage() {
  return { classList: { toggle() {} }, dataset: {}, ownerDocument: { body: { classList: { toggle() {} } } } };
}
function makeCtl(canvas) {
  return new AvatarController({ stage: fakeStage(), canvas, events: new EventTarget() });
}

test('avatar gaze is not steered by pointer or touch movement', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  const gaze = [];
  ctl.anim = { setGaze(x, y) { gaze.push([x, y]); }, dispose() {} };
  ctl._bindGaze();
  assert.deepEqual(gaze, [[0, 0]]);
  assert.equal(canvas._count('pointermove'), 0);
  assert.equal(canvas._count('touchmove'), 0);
  canvas._fire('pointermove', { clientX: 95, clientY: 5 });
  canvas._fire('touchmove', { touches: [{ clientX: 5, clientY: 95 }] });
  assert.deepEqual(gaze, [[0, 0]], 'pointer/touch movement must not rotate the eyeballs');
  ctl.dispose();
});

test('dispose() is idempotent (safe to call more than once)', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  ctl.dispose();
  assert.doesNotThrow(() => ctl.dispose());
});


test('VRM eye target follows the render camera, not pointer position', () => {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { return this.set(v.x, v.y, v.z); }
  }
  class Quaternion { clone() { return new Quaternion(); } }
  class Euler { set() { return this; } }
  class Object3D { constructor() { this.position = new Vector3(); } }
  const root = {
    added: null,
    add(node) { this.added = node; },
    getObjectByName() { return null; },
    updateWorldMatrix() {},
    worldToLocal(v) { v.x -= 10; v.y -= 20; v.z -= 30; return v; }
  };
  const camera = { getWorldPosition(v) { return v.set(1, 2, 3); } };
  const vrm = { lookAt: {} };
  const anim = new AnimationController({
    THREE: { Vector3, Quaternion, Euler, Object3D },
    root, vrm, camera, animations: [], expressions: null
  });
  anim._syncLookTarget();
  assert.deepEqual(
    [anim.lookTarget.position.x, anim.lookTarget.position.y, anim.lookTarget.position.z],
    [-9, -18, -27],
    'camera world position is converted to avatar-local coordinates'
  );
});

test('arm/elbow config is per-instance and tunable', () => {
  const THREE = { Quaternion: function () {}, Euler: function () {} };
  const root = { getObjectByName: () => null };
  const anim = new AnimationController({ THREE, root, vrm: null, animations: [], expressions: null, armDown: 1.57, lowerArmsForGlb: false, elbow: 0.2 });
  assert.equal(anim.armDown, 1.57);
  assert.equal(anim.lowerArmsForGlb, false);
  assert.equal(anim.elbow, 0.2);
  anim.setArmConfig({ elbow: 0.3 });
  assert.equal(anim.elbow, 0.3);
  anim.setArmConfig({ armDown: 1.6, lowerArmsForGlb: true });
  assert.equal(anim.armDown, 1.6);
  assert.equal(anim.lowerArmsForGlb, true);
  // defaults apply when omitted
  const dflt = new AnimationController({ THREE, root, vrm: null, animations: [], expressions: null });
  assert.equal(dflt.armDown, 1.35);
  assert.equal(dflt.lowerArmsForGlb, true);
  assert.equal(dflt.elbow, 0.14);
});
