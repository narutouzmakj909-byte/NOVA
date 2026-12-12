import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { isBackupFile, denyBackupFiles } = require('../lib/static-guard.js');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); e.isDirectory() ? walk(p, out) : out.push(p); } return out; };

test('backup/patch artifacts are recognized and denied by the static guard', () => {
  for (const f of ['src/voice/GeminiLiveVoiceSession.mjs.before-setup-fix-20261207-130648', 'src/avatar/AnimationController.js.blink-backup', 'a.js.backup-20261206', 'x.orig', 'y.bak'])
    assert.equal(isBackupFile(f), true, f);
  for (const f of ['src/voice/GeminiLiveVoiceSession.mjs', 'assets/avatar/nova.vrm', 'src/nova2/bootstrap.js'])
    assert.equal(isBackupFile(f), false, f);
  let status = 0, nexted = false;
  const res = { status(c) { status = c; return res; }, type() { return res; }, send() {} };
  denyBackupFiles({ path: '/voice/a.mjs.before-x' }, res, () => { nexted = true; });
  assert.equal(status, 404); assert.equal(nexted, false);
  denyBackupFiles({ path: '/voice/a.mjs' }, res, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('www/ ships no developer backup files and matches the sources it was built from', () => {
  const files = walk(path.join(root, 'www'));
  assert.deepEqual(files.filter(isBackupFile), []);
  assert.equal(read('www/index.html'), read('index.html'), 'run npm run build:www');
  assert.equal(read('www/src/voice/GeminiLiveVoiceSession.mjs'), read('src/voice/GeminiLiveVoiceSession.mjs'));
});

test('Android web assets are identical to www/ (apart from Capacitor-generated cordova files)', () => {
  const a = path.join(root, 'android/app/src/main/assets/public'), w = path.join(root, 'www');
  const rel = (base, list) => list.map(f => path.relative(base, f)).filter(f => !/^cordova(_plugins)?\.js$/.test(f)).sort();
  const wf = rel(w, walk(w)), af = rel(a, walk(a));
  assert.deepEqual(af, wf);
  for (const f of wf) assert.ok(fs.readFileSync(path.join(w, f)).equals(fs.readFileSync(path.join(a, f))), f);
});

test('Android manifest declares microphone + notification permissions and disables app backup', () => {
  const m = read('android/app/src/main/AndroidManifest.xml');
  for (const p of ['INTERNET', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'POST_NOTIFICATIONS']) assert.match(m, new RegExp(`android.permission.${p}`), p);
  assert.match(m, /android:allowBackup="false"/);
  assert.doesNotMatch(m, /usesCleartextTraffic="true"/);
  assert.equal(JSON.parse(read('capacitor.config.json')).android.allowMixedContent, false);
});

test('no credentials are present in shipped source, web assets or the env template', () => {
  const secret = /(AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{20,}|sk_[A-Za-z0-9]{24,}|xi-api-key["']?\s*[:=]\s*["'][A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  const targets = [...walk(path.join(root, 'www')).filter(f => /\.(js|mjs|html|json)$/.test(f) && !f.includes('/vendor/')),
    ...walk(path.join(root, 'lib')), path.join(root, 'server.js'), path.join(root, 'index.html')];
  for (const f of targets) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), secret, path.relative(root, f));
  const env = read('.env.example');
  for (const line of env.split('\n').filter(l => /^[A-Z_]+_KEY=|_ID=/.test(l))) assert.match(line, /=\s*$/, 'template values must be empty: ' + line.split('=')[0]);
});

test('provider API keys never reach the browser bundle', () => {
  const html = read('index.html');
  for (const name of ['OPENAI_API_KEY', 'CLAUDE_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'ELEVENLABS_API_KEY', 'TAVILY_API_KEY'])
    assert.equal(html.includes(name), false, name);
  assert.doesNotMatch(html, /x-goog-api-key|Authorization:\s*`?Bearer/i);
});
