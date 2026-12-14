import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AVATARS, SELECTION_KEY } from '../src/avatar/AvatarRegistry.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Settings has an Avatar section with both avatars, radio semantics and previews', () => {
  assert.match(html, /<div class="label">Avatar<\/div>/); assert.match(html, /role="radiogroup" aria-label="NOVA avatar"/);
  assert.match(html, /role="radio" aria-checked="false" data-avatar/);
  for (const a of AVATARS) { assert.ok(html.includes(`'${a.id}','${a.label}'`), a.label); assert.ok(html.includes(a.preview), a.preview); }
});
test('Settings selector uses the same storage key as the avatar registry and calls selectAvatar (no reload)', () => {
  assert.ok(html.includes(`AVATAR_KEY='${SELECTION_KEY}'`)); assert.match(html, /\.selectAvatar\(id\)/);
  const sel = html.slice(html.indexOf('async function avPick'), html.indexOf('avBtns.forEach(b=>b.onclick'));
  assert.doesNotMatch(sel, /location\.reload|location\.href/);
});
test('Settings selector marks the current avatar, reports errors and offers the other avatar', () => {
  assert.match(html, /aria-checked'?,String\(b\.dataset\.avatar===cur\)/); assert.match(html, /avatar-opt\[aria-checked=true\]/);
  assert.match(html, /textContent='Use '\+avName\(alt\)/); assert.match(html, /avMsg\.classList\.toggle\('err'/);
});
test('Settings selector adds no new navigation and keeps the original sections', () => {
  const nav = (html.match(/id="dnav"/g) || []).length; assert.equal(nav, 1);
  for (const t of ['Appearance & motion', 'AI connection', 'Reduced motion']) assert.ok(html.includes(t), t);
  assert.doesNotMatch(html, /id="avatarPage"|data-id="avatar"/);
});
