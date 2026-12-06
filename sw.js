// Keeps the site working without signal. Everything is fetched fresh whenever
// there is a connection, and a copy is kept; with no connection, the copy is
// used instead. So the file list is never stale while online, and any file
// that has been opened on this device once can be opened again offline.

const CACHE = 'homepage-v1'; // same name as in app.js
const SHELL = ['./', 'style.css', 'app.js', 'vendor/marked.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'files.json'];
const TOO_BIG = 40 * 1024 * 1024; // don't fill the phone with one huge file

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.allSettled(SHELL.map(url => cache.add(new Request(url, { cache: 'no-cache' })))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(n => n !== CACHE).map(n => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.status === 200 && res.type === 'basic' && !(Number(res.headers.get('content-length')) > TOO_BIG)) {
        event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      }
      return res;
    } catch (err) {
      const saved = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (saved) return saved;
      throw err;
    }
  })());
});
