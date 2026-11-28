/* PitchTribe Dashboard — service worker. Caches the shell on install so the
   app opens instantly and shows a "can't reach PitchTribe" message (not a
   browser error page) when the Pi is offline. Only the shell assets are
   cached; API calls always go to the network. */

const CACHE = 'pitchtribe-v1';
const SHELL = [
  '/admin/',
  '/admin/admin.css',
  '/admin/admin.js',
  '/admin/dashboard-translations.js',
  '/admin/manifest.webmanifest',
  '/shared/schedule.js',
  '/shared/formats.js',
  '/shared/i18n.js',
  '/shared/jukebox-queue.js',
  '/shared/favicon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Let API, media, and cross-origin requests bypass the cache entirely.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.origin !== location.origin) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request).then((response) => {
        if (response.ok && event.request.method === 'GET') {
          caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
        }
        return response;
      });
      return cached || network;
    })
  );
});
