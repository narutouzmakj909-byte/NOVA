// NOVA service worker v2: network-first for the app shell (updates reach users), cache fallback offline.
// API calls are never cached. The bundled avatar model is cached once (cache-first) in its own versioned cache;
// bump AVATAR_CACHE when assets/avatar/nova.vrm is replaced.
const CACHE = "nova-v2";
const AVATAR_CACHE = "nova-avatar-v3";
const SHELL = ["/", "/manifest.json", "/nova-icon.svg", "/src/nova2/bootstrap.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== AVATAR_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/assets\/avatar\/nova(-b(\.lite)?)?\.(vrm|glb)$/.test(url.pathname) && !req.headers.has("range")) {
    e.respondWith(caches.open(AVATAR_CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }))));
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/assets/avatar/") || req.headers.has("range")) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match("/")))
  );
});
