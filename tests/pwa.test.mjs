import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('manifest is installable: name, standalone, start_url and an icon file that really exists', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.display, 'standalone'); assert.equal(m.start_url, '/'); assert.ok(m.name && m.short_name);
  for (const i of m.icons) assert.ok(fs.existsSync(new URL('..' + i.src, import.meta.url)) && fs.statSync(new URL('..' + i.src, import.meta.url)).size > 100, i.src);
});

function loadSw() {
  const listeners = {}, cache = new Map(), store = new Map();
  const caches = {
    open: async () => ({ addAll: async urls => urls.forEach(u => cache.set(u, 'x')), put: async (r, res) => cache.set(r.url, res), match: async r => cache.get(r.url) }),
    keys: async () => ['nova-v1', 'nova-v2'], delete: async k => { store.set('deleted', k); return true; },
    match: async r => cache.get(typeof r === 'string' ? r : r.url) || undefined
  };
  const self = { addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
  vm.runInContext(read('sw.js'), vm.createContext({ self, caches, location: { origin: 'https://nova.test' }, URL, fetch: async () => { throw new Error('offline'); } }));
  return { listeners, cache, store };
}
test('service worker: precaches the shell, removes old caches, ignores API/model/cross-origin requests, serves cache offline', async () => {
  const sw = loadSw(); let wait;
  sw.listeners.install({ waitUntil: p => { wait = p; } }); await wait;
  assert.ok(sw.cache.has('/') && sw.cache.has('/manifest.json'));
  sw.listeners.activate({ waitUntil: p => { wait = p; } }); await wait; assert.equal(sw.store.get('deleted'), 'nova-v1');
  const handled = url => { let r = null; sw.listeners.fetch({ request: { method: 'GET', url, headers: new Headers() }, respondWith: p => { r = p; } }); return r; };
  assert.equal(handled('https://nova.test/api/chat'), null); assert.equal(handled('https://nova.test/assets/avatar/other.bin'), null); assert.equal(handled('https://other.test/x.js'), null);
  // the bundled avatar model IS handled (cache-first in its own versioned cache), but range requests are not
  sw.cache.set('https://nova.test/assets/avatar/nova.vrm', 'MODEL'); assert.equal(await handled('https://nova.test/assets/avatar/nova.vrm'), 'MODEL', 'model served cache-first');
  { let r = null; sw.listeners.fetch({ request: { method: 'GET', url: 'https://nova.test/assets/avatar/nova.vrm', headers: new Headers({ range: 'bytes=0-9' }) }, respondWith: p => { r = p; } }); assert.equal(r, null, 'range requests bypass the SW'); }
  sw.cache.set('https://nova.test/index.html', 'CACHED');
  assert.equal(await handled('https://nova.test/index.html'), 'CACHED', 'offline falls back to cache');
});

test('build:www copies everything the app needs at runtime (app, modules, avatar assets)', () => {
  execFileSync(process.execPath, ['scripts/build-www.js'], { cwd: new URL('..', import.meta.url).pathname });
  for (const f of ['index.html', 'manifest.json', 'sw.js', 'nova-icon.svg', 'src/nova2/bootstrap.js', 'src/avatar/AvatarController.js', 'src/agent/AgentCore.js', 'src/voice/VoiceEngine.js', 'assets/avatar/README.md'])
    assert.ok(fs.existsSync(new URL('../www/' + f, import.meta.url)), f);
  assert.ok(!fs.existsSync(new URL('../www/server.js', import.meta.url)) && !fs.existsSync(new URL('../www/.env', import.meta.url)), 'backend code never ships in the APK');
});

test('every ES module imported by the bootstrap resolves to a real file', () => {
  const seen = new Set(); const walk = f => {
    if (seen.has(f)) return; seen.add(f);
    const t = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    for (const m of t.matchAll(/(?:from\s+|import\()\s*'([^']+)'/g)) {
      let p = m[1]; if (!p.startsWith('.') && !p.startsWith('/src')) continue;
      p = p.startsWith('/') ? p.slice(1) : new URL(p, 'file:///' + f).pathname.slice(1);
      assert.ok(fs.existsSync(new URL('../' + p, import.meta.url)), `${f} -> ${m[1]}`); walk(p);
    }
  };
  walk('src/nova2/bootstrap.js');
  assert.ok(seen.size >= 15, `walked ${seen.size} modules`);
});
