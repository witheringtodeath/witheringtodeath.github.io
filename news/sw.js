// Sustainability Brief: keeps the page and the latest stories readable offline (on the subway, for example).
// Made by witheringtodeath_ · coded with Claude (Anthropic)
const CACHE = 'brief-v4';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', '../assets/fonts/archivo-latin-wdth-normal.woff2', '../assets/fonts/gochi-hand-latin-400-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // stories and the page: try the network first, fall back to the saved copy
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        const key = url.pathname.endsWith('news.json') ? new Request(url.origin + url.pathname) : e.request;
        caches.open(CACHE).then((c) => c.put(key, copy));
      }
      return res;
    }).catch(() => caches.match(url.pathname.endsWith('news.json') ? new Request(url.origin + url.pathname) : e.request, { ignoreSearch: true }))
  );
});
