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

test('gaze listeners are bound once and fully removed on dispose', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  ctl._bindGaze();
  assert.equal(canvas._count('pointermove'), 1);
  assert.equal(canvas._count('touchmove'), 1);
  assert.equal(canvas._count('pointerup'), 1);
  assert.equal(canvas._count('touchend'), 1);
  ctl.dispose();
  assert.equal(canvas._count('pointermove'), 0);
  assert.equal(canvas._count('touchmove'), 0);
  assert.equal(canvas._count('pointerup'), 0);
  assert.equal(canvas._count('touchend'), 0);
});

test('dispose() is idempotent (safe to call more than once)', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  ctl._bindGaze();
  ctl.dispose();
  assert.doesNotThrow(() => ctl.dispose());
  assert.equal(canvas._count('pointermove'), 0);
});

test('repeated _bindGaze() does not duplicate listeners', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  ctl._bindGaze();
  ctl._bindGaze();
  ctl._bindGaze();
  assert.equal(canvas._count('pointermove'), 1);
  assert.equal(canvas._count('touchmove'), 1);
});

test('reload removes listeners from the old canvas and binds the new one once', () => {
  const oldCanvas = fakeCanvas();
  const ctl = makeCtl(oldCanvas);
  ctl._bindGaze();
  ctl.unload(false); // simulate loadFrom's unload before canvas replacement
  const newCanvas = fakeCanvas();
  ctl.canvas = newCanvas;
  ctl._bindGaze();
  assert.equal(oldCanvas._count('pointermove'), 0);
  assert.equal(oldCanvas._count('touchmove'), 0);
  assert.equal(newCanvas._count('pointermove'), 1);
  assert.equal(newCanvas._count('touchmove'), 1);
});

test('touchmove does NOT call preventDefault (preserves scroll/UI)', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  ctl._bindGaze();
  let prevented = false;
  canvas._fire('touchmove', { touches: [{ clientX: 50, clientY: 50 }], preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
});

test('touchmove drives gaze when the avatar is ready', () => {
  const canvas = fakeCanvas();
  const ctl = makeCtl(canvas);
  let gaze = null;
  ctl.anim = { setGaze(x, y) { gaze = [x, y]; } };
  ctl.status.phase = 'ready';
  ctl._bindGaze();
  canvas._fire('touchmove', { touches: [{ clientX: 75, clientY: 25 }], preventDefault: () => {} });
  assert.ok(gaze, 'gaze should be set on touch');
  assert.ok(Math.abs(gaze[0] - 0.4) < 1e-6, `gx=${gaze[0]}`);
  assert.ok(Math.abs(gaze[1] - 0.4) < 1e-6, `gy=${gaze[1]}`);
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
