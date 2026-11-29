/**
 * systemNotification.js — Android & Desktop System Notification Manager
 * 
 * Uses ServiceWorkerRegistration.showNotification() for Android PWAs & Chrome Mobile
 * with sound, badge, icon, and vibration pattern.
 * Instantly falls back to Desktop window.Notification.
 * Also registers Web Push subscriptions so notifications wake up device when app is closed.
 */

import { request } from '../api';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerWebPush() {
  if (typeof window === 'undefined') return null;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    console.log('⚠️  Push not supported (no serviceWorker or PushManager)');
    return null;
  }

  try {
    // 1. Request permission first
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      console.warn('⚠️  Notification permission not granted:', perm);
      return null;
    }
    console.log('✅ Notification permission granted');

    // 2. Wait for service worker to be ready
    console.log('⏳ Waiting for service worker...');
    const reg = await navigator.serviceWorker.ready;
    if (!reg) {
      console.warn('⚠️  Service worker not ready');
      return null;
    }
    console.log('✅ Service worker ready at scope:', reg.scope);

    if (!reg.pushManager) {
      console.warn('⚠️  Push manager not available');
      return null;
    }

    // 3. Get VAPID public key from server
    console.log('📋 Fetching VAPID public key...');
    const res = await request('/notifications/vapid-public-key');
    if (!res || !res.publicKey) {
      console.warn('⚠️  Failed to fetch VAPID public key');
      return null;
    }
    console.log('✅ VAPID public key received');

    // 4. Convert VAPID key
    const convertedKey = urlBase64ToUint8Array(res.publicKey);

    // 5. Check if already subscribed
    console.log('🔍 Checking for existing push subscription...');
    let sub = await reg.pushManager.getSubscription();

    // A subscription created with an old VAPID key can never receive pushes sent with the new key
    if (sub) {
      const subKey = sub.options?.applicationServerKey;
      const sameKey = subKey &&
        new Uint8Array(subKey).length === convertedKey.length &&
        new Uint8Array(subKey).every((b, i) => b === convertedKey[i]);
      if (!sameKey) {
        await sub.unsubscribe();
        sub = null;
      }
    }

    if (sub) {
      console.log('✅ Existing push subscription found');
      console.log('   Endpoint:', sub.endpoint.substring(0, 60) + '...');
      
      // Update subscription on server (in case it changed)
      try {
        await request('/notifications/subscribe', {
          method: 'POST',
          body: JSON.stringify(sub.toJSON()),
        });
        console.log('✅ Subscription synced with server');
      } catch (err) {
        console.warn('⚠️  Failed to sync subscription:', err);
      }
      
      return sub;
    }

    // 6. Create new subscription if none exists
    console.log('🔗 Creating new push subscription...');
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedKey,
    });

    if (sub) {
      console.log('✅ Push subscription created successfully');
      console.log('   Endpoint:', sub.endpoint.substring(0, 60) + '...');

      // 7. Send subscription to server
      console.log('📤 Sending subscription to server...');
      await request('/notifications/subscribe', {
        method: 'POST',
        body: JSON.stringify(sub.toJSON()),
      });
      console.log('✅ Background Web Push registered successfully!');
      return sub;
    }
  } catch (err) {
    console.error('❌ Web Push registration error:', err);
    
    // Attempt recovery: unsubscribe and re-subscribe
    try {
      console.log('🔄 Attempting recovery: unsubscribe and re-subscribe...');
      const reg = await navigator.serviceWorker.ready;
      const oldSub = await reg?.pushManager?.getSubscription();
      
      if (oldSub) {
        console.log('🗑️  Unsubscribing old subscription...');
        await oldSub.unsubscribe();
      }

      const res = await request('/notifications/vapid-public-key');
      if (res && res.publicKey) {
        const newSub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(res.publicKey),
        });
        
        if (newSub) {
          console.log('✅ New subscription created after recovery');
          await request('/notifications/subscribe', {
            method: 'POST',
            body: JSON.stringify(newSub.toJSON()),
          });
          console.log('✅ Background Web Push renewed successfully!');
          return newSub;
        }
      }
    } catch (recoveryErr) {
      console.error('❌ Recovery failed:', recoveryErr);
    }
  }
  return null;
}

export async function requestSystemNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const res = await Notification.requestPermission();
    console.log('🔔 Notification permission result:', res);
    return res;
  } catch (e) {
    console.warn('System notification permission request failed:', e);
    return 'denied';
  }
}

export async function sendSystemNotification(title, options = {}) {
  if (!('Notification' in window)) {
    console.warn('System notification not supported by this browser.');
    return null;
  }

  // Ensure permission is granted
  let perm = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch (e) {
      console.warn('Notification permission error:', e);
    }
  }

  if (perm !== 'granted') {
    console.warn(
      `⚠️ System notification not permitted (status: "${perm}"). Please click the lock icon in the browser address bar and set Notifications to "Allow".`
    );
    return null;
  }

  const notificationOptions = {
    icon: '/icon-192x192.png',
    badge: '/icon-192x192.png',
    vibrate: [200, 100, 200, 100, 200],
    renotify: true,
    requireInteraction: false,
    tag: options.tag || ('sabji-notif-' + Date.now()),
    ...options,
  };

  // 1. Try active ServiceWorkerRegistration first (Standard for Android PWAs & Chrome Mobile)
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notificationOptions);
        console.log('✅ System notification dispatched via ServiceWorker:', title);
        return reg;
      }
    } catch (err) {
      console.warn('⚠️  ServiceWorker notification failed, falling back:', err);
    }
  }

  // 2. Desktop & fallback: use standard window.Notification constructor
  try {
    const notif = new Notification(title, notificationOptions);
    console.log('✅ System notification dispatched via window.Notification:', title);
    return notif;
  } catch (err) {
    console.warn('window.Notification constructor error:', err);
    return null;
  }
}

