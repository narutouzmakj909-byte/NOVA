import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const fnNames = s => new Set([...s.matchAll(/function\s+([A-Za-z0-9_$]+)/g)].map(m => m[1]));

test('every original API route still exists in server.js', () => {
  for (const r of [['GET', '/api/status'], ['POST', '/api/chat'], ['POST', '/api/tts'], ['POST', '/api/tts/somali'], ['POST', '/api/search'], ['POST', '/api/test']]) {
    assert.match(server, new RegExp(`app\\.${r[0].toLowerCase()}\\("${r[1].replace(/\//g, '\\/')}"`), r.join(' '));
  }
});

test('server no longer serves its own source or .env (static allowlist)', () => {
  assert.ok(!/app\.use\(express\.static\(__dirname/.test(server));
  assert.match(server, /PUBLIC_FILES/);
});

test('all six providers and their default models are still configured', () => {
  const p = fs.readFileSync(new URL('../lib/providers.js', import.meta.url), 'utf8');
  for (const m of ['openrouter/free', 'gpt-4o-mini', 'claude-3-5-haiku-latest', 'gemini-2.0-flash', 'deepseek-chat', 'openai/gpt-oss-120b']) assert.ok(p.includes(m), m);
});

test('no function from the original index.html was removed', { skip: !(() => { try { execSync('git rev-parse pre-2.0-checkpoint', { stdio: 'pipe' }); return true; } catch { return false; } })() }, () => {
  const before = fnNames(execSync('git show pre-2.0-checkpoint:index.html', { maxBuffer: 1 << 26 }).toString());
  const now = fnNames(html);
  const lost = [...before].filter(n => !now.has(n));
  assert.deepEqual(lost, []);
});

test('legacy fallbacks remain: orb canvas, legacy speak path, legacy local() flow', () => {
  assert.match(html, /<canvas id="orb"/); assert.match(html, /const somali=cfg\.ttsProvider==='somali'/); assert.match(html, /const l=local\(text\)/);
  assert.match(html, /window\.NOVA2&&NOVA2\.agent/); assert.match(html, /window\.NOVA2&&NOVA2\.voice/);
});

test('no API keys or secrets in the repository sources', () => {
  for (const f of ['index.html', 'server.js', 'lib/providers.js', 'src/nova2/bootstrap.js']) {
    const t = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(!/(sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|tvly-[A-Za-z0-9]{10,})/.test(t), f);
  }
});
