// Captura global del evento beforeinstallprompt para no perderlo antes de que monten los componentes.
let deferredPrompt = null;
const listeners = new Set();
let initialized = false;

function notify() {
  for (const fn of listeners) {
    try {
      fn(deferredPrompt);
    } catch (_) {}
  }
}

export function initPwaInstallListener() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

export function getDeferredInstallPrompt() {
  return deferredPrompt;
}

export function subscribeInstallPrompt(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export async function triggerPwaInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' };
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notify();
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  return choice || { outcome: 'dismissed' };
}
