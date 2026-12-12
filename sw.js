// Offline support: the whole app is cached on first visit, so it opens without a connection.
// Bump VERSION whenever any shell file changes so installed copies pick up the update.
const VERSION = 'v5';
const SHELL_CACHE = `ws-shell-${VERSION}`;
const SHARE_CACHE = 'ws-share-inbox';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/app.js',
  './src/intro.js',
  './src/epub.js',
  './src/stream.js',
  './src/db.js',
  './vendor/jszip.min.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('ws-shell-') && key !== SHELL_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Android share sheet → POST ./share-target with the EPUB
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET') return;

  // App shell: serve from cache, refresh in the background (stale-while-revalidate).
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    const network = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { event.waitUntil(network); return cached; }
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  })());
});

async function handleShare(req) {
  try {
    const form = await req.formData();
    const cache = await caches.open(SHARE_CACHE);
    let n = 0;
    for (const file of form.getAll('books')) {
      if (!(file instanceof File)) continue;
      await cache.put(`./shared/${Date.now()}-${n++}`, new Response(file, {
        headers: { 'content-type': file.type || 'application/epub+zip', 'x-filename': encodeURIComponent(file.name) },
      }));
    }
  } catch { /* the page will show a message if nothing arrived */ }
  return Response.redirect('./?shared=1', 303);
}
