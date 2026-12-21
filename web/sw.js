/*
 * Phone version offline: the page and its files are kept on the phone.
 * The page itself is fetched fresh when there is a connection (so updates
 * arrive), other files come from the phone first; every css/js link carries
 * ?v=<build>, so a new build fetches new files.
 */
const CACHE = 'equerry-phone';
const CORE = ['./', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // Sign-in comes back with ?code=…: always the network, the page is the same.
    e.respondWith(
      fetch(req)
        .then((r) => {
          if (r.ok) caches.open(CACHE).then((c) => c.put('./', r.clone()));
          return r;
        })
        .catch(() => caches.match('./'))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(CACHE).then(async (c) => {
              // Drop the same file from older builds.
              const base = url.pathname;
              for (const k of await c.keys()) if (new URL(k.url).pathname === base && k.url !== req.url) c.delete(k);
              c.put(req, copy);
            });
          }
          return r;
        })
    )
  );
});
