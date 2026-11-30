/* Claude Grid — service worker. Only job: show push notifications while the app is closed
   (iPad home-screen app, browsers on the hub), and open the right session when tapped.
   No caching: the app always loads fresh from the hub. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch {}
  // Safari requires every push to show a notification, so always show one.
  e.waitUntil(self.registration.showNotification(d.title || 'Claude Grid', {
    body: d.body || '',
    tag: d.tag || 'cg',        // a newer notification for the same session replaces the older one
    icon: '/icon-180.png',
    badge: '/icon-180.png',
    data: { id: d.id || null },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.id;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      if (id) w.postMessage({ t: 'focus', id });
      return w.focus();
    }
    return self.clients.openWindow(id ? `/?focus=${encodeURIComponent(id)}` : '/');
  })());
});
