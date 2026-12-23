/* MutualFam PWA Service Worker (Cache + Web Push VAPID + Deep-Link Navigation) */
const CACHE_NAME = 'mutualfam-pwa-v12';
const APP_SHELL = ['/', '/manifest.webmanifest', '/logo.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Nunca interceptar llamadas al backend API ni a otros dominios ni version.json
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/version.json') return;

  // Navegación HTML y assets: Network-First con fallback a caché
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return (await caches.match('/')) || Response.error();
        }
        return Response.error();
      })
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { title: 'Mutual Familiar', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'Mutual Familiar';
  const body = payload.body || 'Tienes una nueva notificación en tu mutual.';
  const data = payload.data || {};
  const icon = payload.icon || '/logo.png';
  const badge = payload.badge || '/logo.png';

  const options = {
    body,
    icon,
    badge,
    data,
    tag: data.loan_id
      ? `loan-${data.loan_id}`
      : data.colecta_id
        ? `colecta-${data.colecta_id}`
        : data.proposal_id
          ? `proposal-${data.proposal_id}`
          : 'mutualfam-general',
    renotify: true,
    vibrate: [150, 75, 150],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

function resolveTargetUrl(data = {}) {
  if (data.url && typeof data.url === 'string' && data.url.startsWith('/')) {
    return data.url;
  }
  if (data.loan_id) {
    return `/loans?loan_id=${encodeURIComponent(data.loan_id)}`;
  }
  if (data.colecta_id) {
    return `/funds?colecta_id=${encodeURIComponent(data.colecta_id)}`;
  }
  if (data.proposal_id) {
    return `/members?proposal_id=${encodeURIComponent(data.proposal_id)}`;
  }
  if (data.type === 'web_push_test') {
    return '/profile';
  }
  return '/loans';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = resolveTargetUrl(event.notification?.data || {});
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          if ('navigate' in client) {
            client.navigate(targetUrl).catch(() => {});
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return null;
    })
  );
});
