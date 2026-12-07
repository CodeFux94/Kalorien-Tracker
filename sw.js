// Offline Cache: App Dateien zuerst aus dem Cache, Produktdaten immer online.
const CACHE = 'kt-v2';
const ASSETS = [
  './', 'index.html', 'styles.css', 'app.js', 'calc.js', 'food-api.js', 'manifest.webmanifest',
  'vendor/html5-qrcode.min.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'ai/ai-capture.js', 'ai/vendor/anthropic-sdk.min.js',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(ASSETS.map(a => c.add(a).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Netzwerk zuerst (neue Versionen), Cache als Offline-Fallback
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
