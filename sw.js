/* Offline support.
 *
 * Paths are relative so the app works when served from a sub-path (GitHub Pages
 * project sites, for example). Absolute "/..." paths would 404 there, which
 * rejects addAll and silently disables offline support entirely.
 *
 * Strategy is stale-while-revalidate: the cached copy is served immediately (so
 * the app opens instantly and works with no network), while a fresh copy is
 * fetched in the background for next launch.
 */

const CACHE = 'sound-buttons-v2';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/sounds.js',
  './js/storage.js',
  './js/audio-engine.js',
  './js/app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || network;
    })
  );
});
