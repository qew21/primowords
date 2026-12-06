/* global offlinePreview */
const cachePrefix = 'primowords-local-preview:';
const cacheName = cachePrefix + offlinePreview.revision;
const assets = new Set(offlinePreview.urls);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      const urls = [...assets];
      for (let start = 0; start < urls.length; start += 8) {
        const requests = urls.slice(start, start + 8).map(url => new Request(url, {
          cache: 'reload', credentials: 'omit', redirect: 'error',
        }));
        await cache.addAll(requests);
      }
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Authenticated APIs and ordinary network failures are visible to the app.
  if (request.method !== 'GET' || url.origin !== self.location.origin
    || url.pathname === '/api' || url.pathname.startsWith('/api/')
    || url.pathname === '/offline-preview-worker.js') return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try { return await fetch(request); }
      catch {
        const shell = await (await caches.open(cacheName)).match('/');
        return shell ?? new Response('Offline preview assets are unavailable. Reopen the preview while online.', { status: 503 });
      }
    })());
  } else if (assets.has(url.pathname) && !request.headers.has('range')) {
    event.respondWith((async () => {
      const cached = await (await caches.open(cacheName)).match(url.pathname);
      return cached ?? fetch(request);
    })());
  }
});
