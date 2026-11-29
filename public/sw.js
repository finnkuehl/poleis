/* global __SW_FILES__ */
// Poleis service worker: makes the game installable and playable offline.
// The build step (vite.config.ts) replaces the two placeholders below with the real file list
// (a JSON array) and a version. In dev this file is never registered.
const VERSION = '__SW_VERSION__';
const PRECACHE = __SW_FILES__;
const CACHE = `poleis-${VERSION}`;
// All URLs are resolved against the scope, so it works under /poleis/ as well as under /.
const scope = self.registration.scope;
const scopeUrl = (path) => new URL(path, scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // cache: 'reload' skips the browser HTTP cache (GitHub Pages sends max-age=600), so a new
      // cache never mixes an old index.html with new hashed bundles.
      await cache.addAll(PRECACHE.map((path) => new Request(scopeUrl(path), { cache: 'reload' })));
      // Update strategy: a new worker waits until all game tabs are closed, so a running game is
      // never swapped mid-play. Only if no page is open at all may it take over right away.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (pages.length === 0) await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  // Delete caches of older versions
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith('poleis-') && n !== CACHE).map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !request.url.startsWith(scope)) return;

  if (request.mode === 'navigate') {
    // Network first (so updates are found), cached start page when offline.
    // "?seed=..." does not matter for the page itself, it always is the same index.html.
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          // Only the real start page may become the offline start page (not e.g. the manifest
          // opened in a tab): HTML, at the scope path or index.html. "?seed=..." is fine.
          const path = url.pathname;
          const isStartPage =
            path === new URL(scope).pathname || path === new URL('index.html', scope).pathname;
          const isHtml = (response.headers.get('content-type') ?? '').includes('text/html');
          if (response.ok && isStartPage && isHtml) {
            (await caches.open(CACHE)).put(scopeUrl('./'), response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(scopeUrl('./'));
          return cached ?? Response.error();
        }
      })(),
    );
    return;
  }

  // Everything else (hashed bundles, assets/, manifest): cache first, fill the cache on a miss.
  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
      return response;
    })(),
  );
});
