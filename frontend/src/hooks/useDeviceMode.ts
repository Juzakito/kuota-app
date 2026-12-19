import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

function detect(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof window === 'undefined') return true;
  const params = new URLSearchParams(window.location.search);
  // ?sim=1 activa el marco simulador de celular para vista previa de diseño; por defecto web fluida real en PC, tablet y móvil.
  if (params.get('sim') === '1') return false;
  return true;
}

/**
 * true en uso real (APK Android, móvil, tablet y navegador de escritorio):
 * interfaz web/móvil fluida sin marco simulador de teléfono (usa ?sim=1 para previsualizar el marco).
 */
export function useDeviceMode(): boolean {
  const [device, setDevice] = useState(detect);
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const onChange = () => setDevice(detect());
    window.addEventListener('popstate', onChange);
    return () => {
      window.removeEventListener('popstate', onChange);
    };
  }, []);
  return device;
}
