import test from 'node:test';
import assert from 'node:assert/strict';
import { AvatarController } from '../src/avatar/AvatarController.js';
import { AVATARS, DEFAULT_AVATAR, SELECTION_KEY, getAvatar, isAvatarId, otherAvatar, loadSelectedId, saveSelectedId } from '../src/avatar/AvatarRegistry.js';

if (typeof globalThis.matchMedia !== 'function') globalThis.matchMedia = () => ({ matches: false });
const mem = (init = {}) => { const m = { ...init }; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, _m: m }; };
const stage = () => ({ classList: { toggle() {} }, dataset: {}, querySelector: () => null, ownerDocument: { body: { classList: { toggle() {} } } } });
const make = () => new AvatarController({ stage: stage(), canvas: { hidden: false }, events: new EventTarget() });
const withFetch = (fn, run) => { const old = globalThis.fetch; globalThis.fetch = fn; return Promise.resolve(run()).finally(() => { globalThis.fetch = old; }); };

test('registry: exactly two independently identifiable female avatars, A is the original model', () => {
  assert.deepEqual(AVATARS.map(a => a.id), ['a', 'b']);
  assert.equal(getAvatar('a').paths[0], '/assets/avatar/nova.vrm');
  assert.equal(getAvatar('b').paths[0], '/assets/avatar/nova-b.vrm');
  assert.notEqual(getAvatar('a').paths[0], getAvatar('b').paths[0], 'B can never overwrite A');
  assert.notEqual(getAvatar('a').label, getAvatar('b').label);
  assert.equal(otherAvatar('a').id, 'b'); assert.equal(otherAvatar('b').id, 'a');
  assert.ok(isAvatarId('a') && isAvatarId('b') && !isAvatarId('c'));
});

test('registry: only Avatar A may be replaced by a device-loaded model', () => {
  assert.equal(getAvatar('a').allowUserModel, true); assert.equal(getAvatar('b').allowUserModel, false);
});

test('persistence: default is A; saved choice is restored; corrupt or unavailable storage falls back to A', () => {
  assert.equal(loadSelectedId(mem()), DEFAULT_AVATAR);
  const s = mem(); assert.equal(saveSelectedId('b', s), true); assert.equal(s._m[SELECTION_KEY], 'b'); assert.equal(loadSelectedId(s), 'b');
  assert.equal(loadSelectedId(mem({ [SELECTION_KEY]: 'zzz' })), 'a');
  assert.equal(saveSelectedId('zzz', s), false); assert.equal(loadSelectedId(s), 'b');
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  assert.equal(loadSelectedId(broken), 'a'); assert.equal(saveSelectedId('b', broken), false);
});

test('controller restores the saved avatar id on construction', () => {
  const old = globalThis.localStorage; globalThis.localStorage = mem({ [SELECTION_KEY]: 'b' });
  try { assert.equal(make().selectedId, 'b'); } finally { globalThis.localStorage = old; }
});

test('switching to a missing avatar keeps the current one and offers the other (no restart, no teardown)', async () => {
  globalThis.localStorage = mem();
  const c = make(); c.status = { phase: 'ready', message: 'NOVA Avatar A ready', model: { id: 'a' } };
  c.found = { avatarId: 'a', revoke() {} }; let released = 0; c._releaseModel = () => { released++; };
  await withFetch(async () => ({ ok: false, headers: { get: () => '' } }), async () => {
    const r = await c.selectAvatar('b');
    assert.equal(r.ok, false); assert.match(r.error, /Avatar B is not installed/); assert.equal(r.alternative, 'a');
  });
  assert.equal(released, 0, 'the working avatar must not be torn down'); assert.equal(c.status.phase, 'ready');
  assert.equal(c.selectedId, 'a'); assert.equal(globalThis.localStorage.getItem(SELECTION_KEY), null, 'failed switch is not persisted');
  delete globalThis.localStorage;
});

test('selecting the avatar that is already shown is a no-op; unknown ids are rejected', async () => {
  const c = make(); c.status = { phase: 'ready', message: '' }; c.found = { avatarId: 'a' }; c.selectedId = 'a';
  assert.deepEqual(await c.selectAvatar('a'), { ok: true, id: 'a', unchanged: true });
  assert.equal((await c.selectAvatar('nope')).ok, false);
});

test('cleanup: releasing a model disposes the animation and clears updaters and the model, keeping the renderer', () => {
  const c = make(), log = []; globalThis.localStorage = mem();
  c.anim = { dispose: () => log.push('anim') }; c.renderer = { clearUpdaters: () => log.push('updaters'), removeModel: () => log.push('model'), dispose: () => log.push('renderer') };
  c.found = { revoke: () => log.push('revoke') }; c.expr = {}; c.lip = {}; c.asset = {};
  c._releaseModel();
  assert.deepEqual(log, ['anim', 'updaters', 'model', 'revoke']); assert.ok(c.renderer, 'renderer reused for the next avatar');
  assert.equal(c.anim, null); assert.equal(c.asset, null); assert.equal(c.found, null);
  delete globalThis.localStorage;
});

test('cleanup: unload() cancels in-flight loads and disposes the renderer exactly once', () => {
  const c = make(); let n = 0; c.renderer = { clearUpdaters() {}, removeModel() {}, dispose: () => n++ };
  const t = c._loadToken; c.unload(false); c.unload(false);
  assert.equal(n, 1); assert.ok(c._loadToken > t, 'in-flight loads become stale');
});

test('invalid VRM: clear error naming the avatar, nothing left half-loaded, the other avatar is offered', () => {
  const c = make(); const e = new Error('Invalid or unsupported VRM/GLB file'); e.code = 'invalid-model';
  c._fail(e, getAvatar('b'));
  assert.equal(c.status.phase, 'fallback'); assert.match(c.status.message, /NOVA Avatar B could not be loaded \(invalid or unsupported VRM file\)/);
  assert.equal(c.status.alternative, 'a'); assert.equal(c.renderer, null); assert.equal(c.asset, null);
});

test('stale loads are abandoned: a superseded selection never shows or persists', async () => {
  const c = make(); globalThis.localStorage = mem();
  c.loadFrom = async () => { const e = new Error('superseded'); e.code = 'stale'; throw e; };
  await withFetch(async () => ({ ok: true, headers: { get: () => 'model/gltf-binary' } }), async () => {
    const r = await c.selectAvatar('b'); assert.equal(r.ok, false);
  });
  assert.equal(globalThis.localStorage.getItem(SELECTION_KEY), null); assert.equal(c.selectedId, 'a');
  delete globalThis.localStorage;
});
