// Keeps the app itself available offline. Maps, addresses and weather always come from the network.
const CACHE = 'gps-stamp-2';
const FILES = ['./', 'css/app.css', 'js/app.js', 'js/config.js', 'js/location.js', 'js/map.js', 'js/media.js', 'js/metadata.js', 'js/qr.js', 'js/strip.js', 'js/support.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('gps-stamp-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

// Network first, so updates show up at once; the stored copy is used when offline or when the network stalls.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), key = e.request.mode === 'navigate' ? './' : e.request;
    const net = fetch(e.request).then(r => { if (r.ok) cache.put(key, r.clone()); return r; });
    net.catch(() => {});
    const slow = new Promise(ok => setTimeout(ok, 3000));
    try { const r = await Promise.race([net, slow]); if (r) return r; } catch { /* offline */ }
    return (await cache.match(key, { ignoreSearch: true })) ?? net;
  })());
});
