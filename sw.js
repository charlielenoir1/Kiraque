// GitHub Pages autorise 10 minutes de cache : on revalide toujours, pour ne pas mélanger deux versions.
// Réseau d'abord (toujours la dernière version), cache en secours hors ligne.
const PREFIX = 'abonnements-';
const CACHE = PREFIX + 'v2';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'js/app.js', 'js/parse.js', 'js/detect.js', 'js/model.js', 'js/catalog.js', 'js/example.js'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) await cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
