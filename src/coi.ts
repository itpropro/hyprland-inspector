const reloadKey = 'hyprland-inspector-coi';

/** Register a minimal COOP/COEP service worker on static hosts that cannot set isolation headers. */
export async function ensureCrossOriginIsolation(): Promise<boolean> {
  if (window.crossOriginIsolated) {
    try { sessionStorage.removeItem(reloadKey); } catch {}
    if (window.isSecureContext && 'serviceWorker' in navigator && !navigator.serviceWorker.controller) {
      void navigator.serviceWorker.register(new URL('./coi-sw.js', document.baseURI), { scope: './' }).catch(() => {});
    }
    return false;
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return false;
  try {
    if (sessionStorage.getItem(reloadKey)) return false;
  } catch {
    return false;
  }
  try {
    const registration = await navigator.serviceWorker.register(new URL('./coi-sw.js', document.baseURI), { scope: './' });
    if (!registration.active && !navigator.serviceWorker.controller) {
      await Promise.race([
        new Promise<void>(resolve => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
          const worker = registration.installing ?? registration.waiting;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'activated' || worker.state === 'redundant') resolve();
          });
        }),
        new Promise<void>(resolve => setTimeout(resolve, 2500)),
      ]);
    }
    if (navigator.serviceWorker.controller || registration.active) {
      sessionStorage.setItem(reloadKey, '1');
      location.reload();
      return true;
    }
  } catch {
    // Fall back to the single-CPU kernel when service workers are unavailable or blocked.
  }
  return false;
}
