import { useEffect } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface KuotaSecurePlugin {
  setSecure(options: { enabled: boolean }): Promise<void>;
  setKeepScreenOn(options: { enabled: boolean }): Promise<void>;
}

const KuotaSecure = registerPlugin<KuotaSecurePlugin>('KuotaSecure', {
  web: { setSecure: async () => {}, setKeepScreenOn: async () => {} }
});

// Contador: la captura queda bloqueada mientras haya al menos una pantalla sensible visible.
let active = 0;
function apply() {
  if (!Capacitor.isNativePlatform()) return;
  void KuotaSecure.setSecure({ enabled: active > 0 }).catch(() => {});
}

let keepAwakeCount = 0;
function applyKeepAwake() {
  if (!Capacitor.isNativePlatform()) return;
  void KuotaSecure.setKeepScreenOn({ enabled: keepAwakeCount > 0 }).catch(() => {});
}

/** Bloquea capturas y grabación de pantalla mientras `on` sea true (solo en la app Android). */
export function useSecureScreen(on: boolean) {
  useEffect(() => {
    if (!on) return;
    active += 1;
    apply();
    return () => {
      active = Math.max(0, active - 1);
      apply();
    };
  }, [on]);
}

/** Mantiene la pantalla encendida (Modo Mostrador / Caja) en Android nativo y navegadores con WakeLock API. */
export function useKeepScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    if (Capacitor.isNativePlatform()) {
      keepAwakeCount += 1;
      applyKeepAwake();
      return () => {
        keepAwakeCount = Math.max(0, keepAwakeCount - 1);
        applyKeepAwake();
      };
    }

    let released = false;
    let sentinel: { release?: () => Promise<void> } | null = null;
    const requestLock = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> } }).wakeLock;
        if (!wl || released || document.visibilityState !== 'visible') return;
        sentinel = await wl.request('screen');
      } catch {
        /* Wake Lock no disponible o bloqueado */
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void requestLock();
    };
    void requestLock();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release?.().catch(() => {});
      sentinel = null;
    };
  }, [on]);
}
