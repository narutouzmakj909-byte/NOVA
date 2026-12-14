import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const wf = fs.readFileSync(new URL('../.github/workflows/android-apk.yml', import.meta.url), 'utf8');
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('workflow keeps the NOVA-AI-APK artifact and builds on the repository branches', () => {
  assert.match(wf, /name:\s*NOVA-AI-APK/); assert.match(wf, /app-debug\.apk/); assert.match(wf, /branches:\s*\[main, master\]/); assert.match(wf, /workflow_dispatch/);
  assert.match(wf, /Verify existing NOVA Android project/);
  assert.match(wf, /android\/settings\.gradle/);
  assert.match(wf, /android\/app\/build\.gradle/);
  assert.doesNotMatch(wf, /npx cap add android/);
  assert.match(wf, /npx cap sync android/);
  assert.match(wf, /assembleDebug/);
});
test('every npm script the workflow calls exists', () => {
  for (const m of wf.matchAll(/npm run ([a-z:]+)/g)) assert.ok(pkg.scripts[m[1]], m[1]);
  assert.ok(pkg.scripts.test);
});
test('workflow vendors Three.js strictly, verifies APK contents and requests the microphone permission', () => {
  assert.match(wf, /vendor -- --strict/); assert.match(wf, /MISSING in APK/); assert.match(wf, /RECORD_AUDIO/); assert.match(wf, /three\.module\.min\.js/);
});
test('Node 22 / Java 21 (Capacitor 7 requires JDK 21)', () => { assert.match(wf, /node-version: 22/); assert.match(wf, /java-version: 21/); });
test('native plugins needed by the app are real dependencies', () => {
  for (const d of ['@capacitor/core', '@capacitor/android', '@capacitor-community/speech-recognition', '@capacitor/local-notifications', 'three', '@pixiv/three-vrm', 'express']) assert.ok(pkg.dependencies[d], d);
});
test('capacitor webDir matches the build script output', () => {
  assert.equal(JSON.parse(fs.readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8')).webDir, 'www');
  assert.match(fs.readFileSync(new URL('../scripts/build-www.js', import.meta.url), 'utf8'), /"www"/);
});

test('refresh-lock workflow: regenerates, checks, npm ci, tests, build, then commits (one click lock fix)', () => {
  const w = fs.readFileSync(new URL('../.github/workflows/refresh-lock.yml', import.meta.url), 'utf8');
  for (const needle of ['workflow_dispatch', 'contents: write', 'npm install --package-lock-only', 'npm run check:lock', 'npm ci', 'npm test', 'npm run build:www', 'git push']) assert.ok(w.includes(needle), needle);
  assert.ok(w.indexOf('npm ci') < w.indexOf('git push'), 'commit only after a clean npm ci succeeded');
  assert.ok(pkg.scripts['lock:refresh'] && pkg.scripts['check:lock']);
});
