import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AvatarController } from '../src/avatar/AvatarController.js';

const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const html = read('../index.html'), boot = read('../src/nova2/bootstrap.js'), ctl = read('../src/avatar/AvatarController.js');
const ORB = /(^|[^a-z])orb([^a-z]|$)(?!it)/i;     // the word "orb" (not orbit / absorb)
const noOrb = s => s.split('\n').filter(l => ORB.test(l) && !/orbit/i.test(l));

if (typeof globalThis.matchMedia !== 'function') globalThis.matchMedia = () => ({ matches: false });

test('ORB: no canvas, CSS, script or label references remain in shipped frontend files', () => {
  assert.deepEqual(noOrb(html), []);
  assert.deepEqual(noOrb(boot), []);
  assert.deepEqual(noOrb(ctl), []);
  assert.doesNotMatch(html, /id="orb"|#orb|core-center|plasma sphere|Orb particle/i);
});

test('ORB: no 2D draw loop or particle/ring state is left running in the background', () => {
  assert.doesNotMatch(html, /function\s+draw\b|function\s+frame\b|function\s+seed\b|createRadialGradient|opts\.count|voiceLevel/);
  assert.doesNotMatch(html, /stage-breathe|core-halo/);
});

test('ORB: no old model-title label ("NOVA 2.0 · 3D avatar" / "orb mode")', () => {
  assert.doesNotMatch(boot, /NOVA 2\.0 ·/);
});

test('ORB: the home screen keeps its stage, status pill, mic button and drawer navigation', () => {
  for (const id of ['coreStage', 'coreStatus', 'micBtn', 'drawer', 'v-voice', 'v-page']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /class="mic voice-button"/);
});

test('fallback: a clean avatar-unavailable state exists in the markup and is hidden by default', () => {
  assert.match(html, /id="avatarOff"[^>]*role="status"[^>]*hidden/);
  assert.match(html, /id="avatarRetry"/);
});

function fakeStage() {
  const nodes = { '#avatarOff': { hidden: true }, '#avatarOffMsg': { textContent: '' }, '#avatarRetry': { addEventListener() {} } };
  return { nodes, classList: { toggle() {} }, dataset: {}, querySelector: s => nodes[s] || null, ownerDocument: { body: { classList: { toggle() {} } } } };
}

test('fallback: failures show the unavailable panel with a plain message and never mention an orb', () => {
  const stage = fakeStage(), c = new AvatarController({ stage, canvas: { hidden: false }, events: new EventTarget() });
  c._status('fallback', 'Avatar unavailable (GPU context lost).');
  assert.equal(stage.nodes['#avatarOff'].hidden, false);
  assert.equal(stage.nodes['#avatarOffMsg'].textContent, 'Avatar unavailable (GPU context lost).');
  c._status('ready', 'VRM avatar ready');
  assert.equal(stage.nodes['#avatarOff'].hidden, true);
  assert.doesNotMatch(c.status.message, /orb/i);
});

test('fallback: no WebGL leaves the app usable (no throw, unavailable state shown)', async () => {
  const stage = fakeStage(), c = new AvatarController({ stage, canvas: { hidden: false }, events: new EventTarget() });
  globalThis.document = { createElement: () => ({ getContext: () => null }), addEventListener() {}, removeEventListener() {} };
  await c.start();
  assert.equal(c.status.phase, 'fallback');
  assert.equal(stage.nodes['#avatarOff'].hidden, false);
  assert.doesNotMatch(c.status.message, /orb/i);
  delete globalThis.document; c.dispose();
});
