/* global offlinePreview */
const cachePrefix = 'primowords-local-preview:';
const cacheName = cachePrefix + offlinePreview.revision;
const assets = new Set(offlinePreview.urls);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      const urls = offlinePreview.urls;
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

// Media elements seek with single byte ranges. Only full files are precached.
async function localAudioRange(request, assetPath) {
  try {
    const cached = await (await caches.open(cacheName)).match(assetPath);
    const response = cached ?? await fetch(request);
    // Pass through network errors or a range already handled by the server.
    if (response.status !== 200) return response;
    // The preview server supplies no validators for If-Range.
    if (request.headers.has('if-range')) return response;

    const audio = await response.blob();
    const size = audio.size;
    const length = response.headers.get('content-length');
    if (!size || (length !== null && Number(length) !== size)) throw new Error('Incomplete preview audio');

    const match = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('range'));
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start <= end) {
        const headers = new Headers(response.headers);
        headers.set('Accept-Ranges', 'bytes');
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
        headers.set('Content-Length', String(end - start + 1));
        return new Response(audio.slice(start, end + 1), { status: 206, headers });
      }
    }
    return new Response(null, {
      status: 416, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` },
    });
  } catch (error) {
    console.error('Preview audio unavailable:', assetPath, error);
    return new Response('Preview audio is unavailable. Reopen the preview while online.', { status: 503 });
  }
}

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
    return;
  }

  let assetPath;
  try {
    // Fonts can request a literal @ where the precache manifest uses %40.
    assetPath = url.pathname.split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
  } catch {
    return;
  }
  if (!assets.has(assetPath)) return;
  if (request.headers.has('range')) {
    if (assetPath.startsWith('/local-study-audio/') && assetPath.endsWith('.mp3')) {
      event.respondWith(localAudioRange(request, assetPath));
    }
    return;
  }
  event.respondWith((async () => {
    const cached = await (await caches.open(cacheName)).match(assetPath);
    return cached ?? fetch(request);
  })());
});
