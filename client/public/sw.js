// Proj4D service worker: makes the app installable and shows an offline page when there's no signal.
// It only caches the app's own code, icons and the offline page — never API data, photos or logins,
// so everything you see is always live.
const CACHE = 'proj4d-v5'; // bump to clear every older cache on update

// After a network failure the browser can keep reusing a connection that died, and a request sent on it never
// finishes. So a page or app file that takes too long is cancelled (which closes that connection) and tried again.
const STALL_MS = 8000;
async function fetchWithRetry(req, tries = 3) {
  for (let i = 1; ; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), STALL_MS);
    try {
      // A fresh Request each time: one that was aborted can't be sent again.
      return await fetch(new Request(req, { signal: ctrl.signal }));
    } catch (e) {
      if (i >= tries || !ctrl.signal.aborted) throw e; // offline (fails at once) or out of tries
    } finally {
      clearTimeout(timer);
    }
  }
}
const PRECACHE = ['/offline.html', '/icons/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Live data, photos and PDFs always go straight to the server.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;

  // Pages: always fetch fresh; if there's no connection show the offline page.
  if (req.mode === 'navigate') {
    event.respondWith(fetchWithRetry(req).catch(() => caches.match('/offline.html')));
    return;
  }

  // Built app files (their names change on every release) and icons: cache after first use.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetchWithRetry(req).then((res) => {
            // Only keep real files: never an HTML page served in place of a missing script or stylesheet.
            const type = res.headers.get('Content-Type') || '';
            if (res.ok && !type.includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
  }
});

// ---------- Push notifications
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Proj4D', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Proj4D';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: data.url || '/' },
      timestamp: Date.now(),
    })
  );
});

// Tapping a notification opens (or focuses) Proj4D on the related page.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) return win.focus().then((w) => (w || win).navigate(target)).catch(() => self.clients.openWindow(target));
      return self.clients.openWindow(target);
    })
  );
});

// The browser can renew a subscription; tell the server about the new one.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const cfg = await fetch('/api/push/config', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null));
      if (!cfg) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cfg.publicKey });
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
    })()
  );
});
