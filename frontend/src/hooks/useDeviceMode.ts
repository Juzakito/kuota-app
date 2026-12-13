import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

const MOBILE_OR_TABLET_MQ = '(max-width: 768px)';
const COARSE_TABLET_MQ = '(pointer: coarse) and (max-width: 1180px)';

function detect(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  // ?sim=1 fuerza el marco simulador en escritorio; ?device=1 fuerza pantalla completa responsiva.
  if (params.get('sim') === '1') return false;
  if (params.get('device') === '1') return true;
  const isSmallOrTablet = window.matchMedia?.(MOBILE_OR_TABLET_MQ).matches ?? false;
  const isTouchTablet = window.matchMedia?.(COARSE_TABLET_MQ).matches ?? false;
  return isSmallOrTablet || isTouchTablet;
}

/**
 * true cuando la app corre en un dispositivo real (APK de Capacitor en celular/tablet/plegable,
 * navegador móvil o tablet): ocupa el viewport fluido completo sin el marco simulador.
 */
export function useDeviceMode(): boolean {
  const [device, setDevice] = useState(detect);
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const mq1 = window.matchMedia(MOBILE_OR_TABLET_MQ);
    const mq2 = window.matchMedia(COARSE_TABLET_MQ);
    const onChange = () => setDevice(detect());
    mq1.addEventListener('change', onChange);
    mq2.addEventListener('change', onChange);
    window.addEventListener('resize', onChange);
    return () => {
      mq1.removeEventListener('change', onChange);
      mq2.removeEventListener('change', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, []);
  return device;
}
