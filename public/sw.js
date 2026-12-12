// Bump on any change to the precache list below.
const CACHE = 'loop-pad-v2';
const ASSETS = [
  '/',
  '/css/style.css',
  '/js/audio-engine.js',
  '/js/transport.js',
  '/js/recorder.js',
  '/js/app.js',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];
// How long to wait for the network before falling back to the cached copy.
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      // 'reload' skips the HTTP cache so a new worker never precaches stale files.
      .then(c => c.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so app updates show up on the next launch; the cache is the
// offline (or very slow network) fallback and is refreshed on every fetch.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  let saved = Promise.resolve();
  const network = fetch(req).then(res => {
    if (res.ok && !res.redirected) {
      const copy = res.clone();
      saved = caches.open(CACHE).then(c => c.put(req, copy));
    }
    return res;
  });
  e.waitUntil(network.then(() => saved, () => {}).catch(() => {}));

  e.respondWith((async () => {
    try {
      const res = await Promise.race([
        network,
        new Promise(resolve => setTimeout(resolve, NETWORK_TIMEOUT_MS)),
      ]);
      if (res) return res;
    } catch {}
    const cached = await caches.match(req) ||
      (req.mode === 'navigate' ? await caches.match('/') : undefined);
    return cached || network;
  })());
});
