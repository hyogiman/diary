/* Cache the static Diary files as one version. User data and API responses stay out. */
const VERSION = 'diary-v2-20261231-2';
const SHELL = [
  './diary.html',
  './diary-days.js?v=20261231.2',
  './diary-meeting.js?v=20261231.2',
  './diary-decor.js?v=20261231.2',
  './diary-core.js?v=20261231.2',
  './diary-desk.js?v=20261231.2',
  './diary-pocket.js?v=20261231.2',
  './diary-links.js?v=20261231.2',
  './diary-paper.js?v=20261231.2',
  './diary-desk.css?v=20261231.2',
];
const ASSETS = [
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable.png',
  './apple-touch-icon.png',
  './favicon-32.png',
];
const urlFor = (p) => new URL(p, self.registration.scope).href;
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const c = await caches.open(VERSION);
      await c.addAll(SHELL.map((p) => new Request(urlFor(p), { cache: 'reload' })));
      await Promise.allSettled(ASSETS.map((p) => c.add(urlFor(p))));
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name !== VERSION && /^diary-v\d/.test(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const asset = [...SHELL, ...ASSETS].map(urlFor).includes(req.url);
  const page =
    url.origin === self.location.origin && url.pathname === new URL(urlFor('diary.html')).pathname;
  const cdn =
    ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net'].includes(
      url.hostname,
    ) ||
    (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/'));
  if (!asset && !page && !cdn) return;
  e.respondWith(
    (async () => {
      const c = await caches.open(VERSION);
      const cached = await c.match(page ? urlFor('diary.html') : req);
      if (cached && !page) return cached;
      try {
        const res = await fetch(req);
        if (res.ok && ['basic', 'cors'].includes(res.type)) {
          try {
            await c.put(page ? urlFor('diary.html') : req, res.clone());
          } catch {}
        }
        if (res.status >= 500 && cached) return cached;
        return res;
      } catch (err) {
        if (cached) return cached;
        throw err;
      }
    })(),
  );
});
