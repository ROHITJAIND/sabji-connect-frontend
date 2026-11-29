// custom-sw.js: Background Web Push & Notification Click handler for Android & Desktop

// 1. Background Push Event (Wakes up even when app is closed / screen is off)
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'Sabji Connect', body: event.data.text() };
    }
  }

  const title = data.title || 'Sabji Connect 🛒';
  const options = {
    body: data.body || 'You have a new grocery update.',
    icon: '/icon-192x192.png',
    badge: '/icon-192x192.png',
    vibrate: [200, 100, 200, 100, 200],
    tag: data.tag || `sc-push-${Date.now()}`,
    data: data,
    renotify: true,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// 2. Notification Click Handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
