/* Qoot service worker: keeps the app working offline.
   Change VERSION whenever you change any file listed in ASSETS. */
const VERSION = 'qoot-3.0.0-dev-mark10';
// './' only: some hosts (Cloudflare Pages) redirect /index.html there, and a redirected copy can't open a page.
const ASSETS = [
  './',
  './css/styles.css?v=3.0.0-dev-mark10',
  './js/i18n.js?v=3.0.0-dev-mark10',
  './js/brand.js?v=3.0.0-dev-mark2',
  './js/sync.js?v=3.0.0-dev-mark10',
  './js/app.js?v=3.0.0-dev-mark10',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './fonts/handjet-arabic-wght-normal.woff2',
  './fonts/handjet-latin-wght-normal.woff2',
  './fonts/readex-pro-arabic-wght-normal.woff2',
  './fonts/readex-pro-latin-wght-normal.woff2',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Same-origin files: answer from the cache at once and refresh it in the background.
// Requests to other sites (Open Food Facts, your AI provider, Google sign-in) go straight to the network.
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  // Account and data requests always go to the server, never to the cache.
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req)
      .then(res => { if (res && res.ok && !(req.mode === 'navigate' && url.search)) cache.put(req, res.clone()); return res; }) // addresses like ?reset=… are never kept
      .catch(() => hit || (req.mode === 'navigate' ? cache.match('./') : Response.error()));
    return hit || net;
  }));
});

// The end-of-day reminder: tapping it brings Qoot forward (or opens it) on the review.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const win = list.find(c => c.url.startsWith(self.registration.scope));
    if (win) { win.postMessage({ type: 'eod' }); return win.focus(); }
    return self.clients.openWindow(url);
  }));
});
