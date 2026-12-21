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
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'fonts' && k !== 'shared').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data === 'update') self.skipWaiting();
  if (e.data === 'version') e.source?.postMessage({ version: VERSION });
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Something shared to the app from another app's share sheet (manifest share_target):
  // keep it for the page, which picks it up from ./?shared and makes a label of it.
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const c = await caches.open('shared');
      const image = form.get('image');
      if (image && image.size) await c.put('./shared-image', new Response(image, { headers: { 'content-type': image.type || 'image/png' } }));
      else await c.delete('./shared-image');
      const text = JSON.stringify({ title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '' });
      await c.put('./shared-text', new Response(text, { headers: { 'content-type': 'application/json' } }));
      return Response.redirect(new URL('./?shared', e.request.url).href, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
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
