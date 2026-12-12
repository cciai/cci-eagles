/* EAGLES service worker — web push + fast loading.
   - App pages (index.html, hr.html): network first, so updates show at once; saved copy used only when the network is slow (>4 s) or offline.
   - Libraries, fonts, icons: served from cache instantly and refreshed in the background.
   - Supabase data and any non-GET request: never cached. */
const STATIC_CACHE = 'eagles-static-v17';
const PAGE_CACHE = 'eagles-pages-v17';
const CDN_HOSTS = ['cdn.jsdelivr.net'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(STATIC_CACHE).then(c => c.addAll(['icon-192.png?v=4', 'fonts/tabler-subset.css', 'fonts/tabler-subset.woff2', 'fonts/barlow.css', 'fonts/barlow-400.woff2', 'fonts/barlow-600.woff2', 'lib/supabase-2.120.0.js', 'manifest.json']).catch(() => {})));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keep = [STATIC_CACHE, PAGE_CACHE];
  for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

function isPage(req, url) {
  return req.mode === 'navigate' || (url.origin === self.location.origin && /\.html$|\/$/.test(url.pathname));
}
function isStatic(url) {
  if (CDN_HOSTS.includes(url.hostname)) return true;
  return url.origin === self.location.origin && /\.(png|jpg|jpeg|svg|webp|woff2?|css|json|js)$/.test(url.pathname) && !url.pathname.endsWith('/sw.js');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('supabase.co')) return;

  if (isPage(req, url)) {
    event.respondWith((async () => {
      const cache = await caches.open(PAGE_CACHE);
      const network = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
      const timeout = new Promise(r => setTimeout(r, 4000));
      try {
        const res = await Promise.race([network, timeout.then(() => null)]);
        if (res) return res;
        const cached = await cache.match(req, { ignoreSearch: true });
        return cached || await network;
      } catch (e) {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        throw e;
      }
    })());
    return;
  }

  if (isStatic(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(req);
      const refresh = fetch(req).then(res => { if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; }).catch(() => cached);
      if (cached) { event.waitUntil(refresh); return cached; }
      return refresh;
    })());
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'EAGLES', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'EAGLES';
  const options = {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    data: { url: data.url || '' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '';
  const q = raw.indexOf('?') >= 0 ? raw.slice(raw.indexOf('?')) : '';
  const target = self.registration.scope + q; // stays inside the app's own folder on GitHub Pages
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) {
        await c.focus();
        c.postMessage({ type: 'nav', url: q });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
