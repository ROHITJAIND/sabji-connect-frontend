// custom-sw.js: Background Web Push & Notification Click handler for Android & Desktop
// This script is imported by the main Workbox SW and must be loaded BEFORE Workbox listeners

// 1. Background Push Event (Wakes up even when app is closed / screen is off)
// IMPORTANT: This MUST be registered before any other push handlers
self.addEventListener('push', (event) => {
  console.log('🔔 Push event received in SW:', event);
  
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
      console.log('📦 Parsed push data:', data);
    } catch (e) {
      console.warn('⚠️ Failed to parse push JSON, using text:', e);
      data = { title: 'Sabji Connect', body: event.data.text() };
    }
  }

  const title = data.title || 'Sabji Connect 🛒';
  const options = {
    body: data.body || 'You have a new grocery update.',
    icon: '/icon-192x192.png',
    badge: '/icon-192x192.png',
    vibrate: [300, 100, 300, 100, 300],
    tag: data.tag || `sc-push-${Date.now()}`,
    data: data,
    renotify: true,
    requireInteraction: false,
  };

  console.log('📢 Showing notification:', title, options);
  
  event.waitUntil(
    self.registration.showNotification(title, options)
      .then(() => console.log('✅ Notification shown successfully'))
      .catch((err) => {
        console.error('❌ showNotification error:', err);
        // Fallback with minimal options
        return self.registration.showNotification(title, {
          body: options.body,
          tag: options.tag,
          icon: options.icon,
        });
      })
  );
});

// 2. Notification Close Handler (optional)
self.addEventListener('notificationclose', (event) => {
  console.log('❌ Notification closed:', event.notification.tag);
});

// 3. Notification Click Handler
self.addEventListener('notificationclick', (event) => {
  console.log('👆 Notification clicked:', event.notification.tag);
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      console.log(`📋 Found ${clientList.length} clients`);
      
      for (const client of clientList) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          console.log('🎯 Focusing existing client:', client.url);
          return client.focus();
        }
      }
      
      if (self.clients.openWindow) {
        console.log('🪟 Opening new window:', targetUrl);
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
