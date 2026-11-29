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
    return null;
  }

  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return null;

    const reg = await navigator.serviceWorker.ready;
    if (!reg || !reg.pushManager) return null;

    const res = await request('/notifications/vapid-public-key');
    if (!res || !res.publicKey) return null;

    const convertedKey = urlBase64ToUint8Array(res.publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey,
      });
    }

    if (sub) {
      await request('/notifications/subscribe', {
        method: 'POST',
        body: JSON.stringify(sub.toJSON()),
      });
      console.log('✅ Background Web Push registered successfully!');
      return sub;
    }
  } catch (err) {
    console.warn('Web Push registration error:', err);
    try {
      const reg = await navigator.serviceWorker.ready;
      const oldSub = await reg?.pushManager?.getSubscription();
      if (oldSub) {
        await oldSub.unsubscribe();
        const res = await request('/notifications/vapid-public-key');
        if (res && res.publicKey) {
          const newSub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(res.publicKey),
          });
          if (newSub) {
            await request('/notifications/subscribe', {
              method: 'POST',
              body: JSON.stringify(newSub.toJSON()),
            });
            console.log('✅ Background Web Push renewed successfully!');
            return newSub;
          }
        }
      }
    } catch {}
  }
  return null;
}

export async function requestSystemNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const res = await Notification.requestPermission();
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
    tag: options.tag || ('sabji-notif-' + Date.now()),
    ...options,
  };

  // 1. Try active ServiceWorkerRegistration first (Standard for Android PWAs & Chrome Mobile)
  if ('serviceWorker' in navigator) {
    try {
      // Race with 300ms timeout so dev mode or unregistered SW never hangs
      const reg = await Promise.race([
        navigator.serviceWorker.getRegistration(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 300))
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notificationOptions);
        console.log('✅ System notification dispatched via ServiceWorker:', title);
        return reg;
      }
    } catch {
      // Service worker not ready or timed out — immediately fall through to window.Notification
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
