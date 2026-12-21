import { membershipApi } from '@civiccore/sdk';

let swRegistrationPromise = null;

export function isWebPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const plat = navigator.platform || '';
  const maxTouch = navigator.maxTouchPoints || 0;
  return /iPad|iPhone|iPod/.test(ua) || (plat === 'MacIntel' && maxTouch > 1);
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch((err) => {
        console.warn('[PWA] Error registrando Service Worker:', err);
        swRegistrationPromise = null;
        return null;
      });
  }
  return swRegistrationPromise;
}

export async function getWebPushStatus() {
  if (!isWebPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      subscribed: false,
      needsIosHomeScreen: isIOSDevice() && !isStandalonePwa(),
    };
  }
  const permission = Notification.permission;
  let subscribed = false;
  try {
    const reg = await registerServiceWorker();
    if (reg?.pushManager) {
      const sub = await reg.pushManager.getSubscription();
      subscribed = Boolean(sub);
    }
  } catch (_) {}

  return {
    supported: true,
    permission,
    subscribed,
    needsIosHomeScreen: isIOSDevice() && !isStandalonePwa(),
  };
}

async function ensurePushSubscriptionOnServer(reg) {
  const vapidInfo = await membershipApi.getVapidPublicKey();
  if (!vapidInfo?.enabled || !vapidInfo?.public_key) {
    throw new Error('Las notificaciones push web aún no están habilitadas en el servidor.');
  }

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidInfo.public_key),
    });
  }

  const subJson = sub.toJSON ? sub.toJSON() : JSON.parse(JSON.stringify(sub));
  if (!subJson?.endpoint || !subJson?.keys?.p256dh || !subJson?.keys?.auth) {
    throw new Error('El navegador devolvió una suscripción push incompleta.');
  }

  await membershipApi.subscribeWebPush({
    endpoint: subJson.endpoint,
    keys: {
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth,
    },
    user_agent: navigator.userAgent || '',
  });

  return sub;
}

/**
 * Debe llamarse desde un gesto explícito del usuario (onClick),
 * requisito obligatorio en iOS Safari 16.4+ y recomendado en Android Chrome.
 */
export async function enableWebPush() {
  if (isIOSDevice() && !isStandalonePwa()) {
    throw new Error(
      'En iPhone primero debes agregar MutualFam a tu pantalla de inicio (Compartir → Agregar a pantalla de inicio) y abrirla desde su ícono.'
    );
  }
  if (!isWebPushSupported()) {
    throw new Error('Tu navegador no soporta notificaciones push web.');
  }

  const reg = await registerServiceWorker();
  if (!reg) {
    throw new Error('No se pudo inicializar el Service Worker de la app.');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error(
      'Permiso de notificaciones denegado. Puedes habilitarlo en los ajustes del navegador para este sitio.'
    );
  }

  await ensurePushSubscriptionOnServer(reg);
  return { subscribed: true, permission: 'granted' };
}

/**
 * Sincroniza silenciosamente la suscripción al iniciar sesión o abrir la app
 * si el usuario ya concedió permiso anteriormente (sin disparar prompts invasivos).
 */
export async function syncExistingWebPushSubscription() {
  try {
    if (!isWebPushSupported()) return false;
    if (Notification.permission !== 'granted') return false;
    const reg = await registerServiceWorker();
    if (!reg) return false;
    await ensurePushSubscriptionOnServer(reg);
    return true;
  } catch (err) {
    console.warn('[WebPush] No se pudo sincronizar la suscripción:', err?.message || err);
    return false;
  }
}

export async function disableWebPush() {
  if (!isWebPushSupported()) return;
  try {
    const reg = await registerServiceWorker();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      try {
        await membershipApi.unsubscribeWebPush(sub.endpoint);
      } catch (_) {}
      await sub.unsubscribe().catch(() => {});
    }
  } catch (_) {}
}

export async function sendTestWebPush() {
  return membershipApi.testWebPush();
}
