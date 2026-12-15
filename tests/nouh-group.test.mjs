import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('NOUH AI SYSTEMS is a separate navigation page from the official NOVA chat', () => {
  assert.match(html, /'nouh-group':\{t:'NOUH AI SYSTEMS'/);
  assert.match(html, /\['nouh-group','NOUH AI SYSTEMS','group'\]/);
  assert.match(html, /chat:\{t:'Chat'/);
  assert.match(html, /R\.chat=\(\)=>hd\('Chat'/);
});

test('NOUH group shows six independent members and a text/emoji/send composer only', () => {
  for (const name of ['ChatGPT','Claude','Gemini','DeepSeek','Groq','NOVA']) assert.ok(html.includes(`name:'${name}'`));
  const start = html.indexOf('class="nouh-compose"');
  assert.ok(start >= 0);
  const composer = html.slice(start, html.indexOf('</div>', start));
  assert.match(composer, /nouhEmoji/);
  assert.match(composer, /nouhInput/);
  assert.match(composer, /nouhSend/);
  assert.doesNotMatch(composer, /type="file"|microphone|voice|image/i);
});

test('each AI member supports a separate local avatar upload from Settings', () => {
  assert.match(html, /NOUH AI SYSTEMS · Member avatars/);
  assert.match(html, /accept="image\/\*" onchange="NOUH\.avatar\('/);
  assert.match(html, /read\('avatars'/);
  assert.match(html, /save\('avatars'/);
  assert.match(html, /removeAvatar\(id\)/);
});

test('group messages use the separate NOUH API and shared server history, not local-only storage', () => {
  assert.match(html, /\/api\/nouh\/groups\/main\/messages/);
  assert.match(html, /\/api\/nouh\/status/);
  assert.match(html, /loadHistory\(\)/);
  assert.doesNotMatch(html, /Group AI replies are not connected yet/);
  assert.doesNotMatch(html, /save\('messages',messages\)/);
});
