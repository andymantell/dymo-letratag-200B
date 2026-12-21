// Offline support and updates.
// VERSION is replaced with the commit id by the deploy workflow, so every deploy
// installs a new worker. The new worker waits until the page asks it to take over
// (the "Update" button), so an open label is never swapped out from under you.
const VERSION = 'dev';
const APP = ['./', './index.html', './app.js', './protocol.js', './codes.js', './vendor/qrcode.mjs', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './llms.txt'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(APP.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'fonts').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data === 'update') self.skipWaiting();
  if (e.data === 'version') e.source?.postMessage({ version: VERSION });
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const isFont = url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com';
  if (isFont) {
    // fonts: cache first, fill on first use
    e.respondWith(caches.open('fonts').then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { c.put(e.request, res.clone()); return res; }))));
    return;
  }
  if (url.origin !== location.origin) return;
  // app files: served from this version's cache, so the running app is one consistent version
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).catch(() => c.match('./index.html')))));
});
