import { useEffect, useState } from 'react';
import { track } from '../lib/analytics';
import {
  classifyHardwareTier,
  classifyViewport,
  resolveActiveTier,
  type ComfortModePreference,
  type HardwareTier,
  type PointerClass,
  type ViewportClass
} from '../lib/hardwareProfile';

export { classifyHardwareTier, classifyViewport, resolveActiveTier };
export type { ComfortModePreference, HardwareTier, PointerClass, ViewportClass };

export interface ConsumerHardwareProfile {
  deviceMemoryGb: number | null;
  cpuCores: number | null;
  effectiveNetwork: string | null;
  saveData: boolean;
  viewportClass: ViewportClass;
  pointerClass: PointerClass;
  reducedMotion: boolean;
  dpr: number;
  detectedTier: HardwareTier;
  activeTier: HardwareTier;
  preference: ComfortModePreference;
}

export interface UxComfortMetrics {
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  lastCheckoutMs: number | null;
  lastCheckoutItems: number | null;
  samples: number;
  updatedAt: number | null;
}

const PREF_KEY = 'kuota.pref.comfortMode';
const METRICS_KEY = 'kuota.ux.metrics';

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: {
    effectiveType?: string;
    saveData?: boolean;
    addEventListener?: (t: string, cb: () => void) => void;
    removeEventListener?: (t: string, cb: () => void) => void;
  };
};

export function getComfortPreference(): ComfortModePreference {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw === 'comfort' || raw === 'lite' || raw === 'auto') return raw;
  } catch { /* noop */ }
  return 'auto';
}

export function setComfortPreference(pref: ComfortModePreference) {
  try {
    localStorage.setItem(PREF_KEY, pref);
  } catch { /* noop */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kuota:comfort-pref', { detail: pref }));
  }
}

function readMetrics(): UxComfortMetrics {
  try {
    const raw = localStorage.getItem(METRICS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<UxComfortMetrics>;
      return {
        lcpMs: typeof p.lcpMs === 'number' ? p.lcpMs : null,
        cls: typeof p.cls === 'number' ? p.cls : null,
        inpMs: typeof p.inpMs === 'number' ? p.inpMs : null,
        lastCheckoutMs: typeof p.lastCheckoutMs === 'number' ? p.lastCheckoutMs : null,
        lastCheckoutItems: typeof p.lastCheckoutItems === 'number' ? p.lastCheckoutItems : null,
        samples: typeof p.samples === 'number' ? p.samples : 0,
        updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : null
      };
    }
  } catch { /* noop */ }
  return {
    lcpMs: null,
    cls: null,
    inpMs: null,
    lastCheckoutMs: null,
    lastCheckoutItems: null,
    samples: 0,
    updatedAt: null
  };
}

function writeMetrics(patch: Partial<UxComfortMetrics>) {
  const prev = readMetrics();
  const next: UxComfortMetrics = {
    ...prev,
    ...patch,
    samples: prev.samples + 1,
    updatedAt: Date.now()
  };
  try {
    localStorage.setItem(METRICS_KEY, JSON.stringify(next));
  } catch { /* noop */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kuota:ux-metrics', { detail: next }));
  }
  return next;
}

export function recordShoppingMetric(
  name: 'checkout_completed' | 'cart_review_opened' | 'product_quick_added' | 'search_used',
  props: Record<string, string | number | boolean>
) {
  if (name === 'checkout_completed' && typeof props.duration_ms === 'number') {
    writeMetrics({
      lastCheckoutMs: Math.round(props.duration_ms),
      lastCheckoutItems: typeof props.items_count === 'number' ? props.items_count : null
    });
  }
  const profile = detectConsumerHardware();
  track(`ux_${name}`, {
    ...props,
    hw_tier: profile.activeTier,
    viewport: profile.viewportClass,
    pointer: profile.pointerClass,
    net: profile.effectiveNetwork || 'unknown'
  });
}

export function detectConsumerHardware(): ConsumerHardwareProfile {
  const pref = getComfortPreference();
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      deviceMemoryGb: null,
      cpuCores: null,
      effectiveNetwork: null,
      saveData: false,
      viewportClass: 'phone',
      pointerClass: 'coarse',
      reducedMotion: false,
      dpr: 1,
      detectedTier: 'balanced',
      activeTier: resolveActiveTier('balanced', pref),
      preference: pref
    };
  }
  const nav = navigator as NavigatorWithHints;
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const cpuCores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null;
  const effectiveNetwork = typeof nav.connection?.effectiveType === 'string' ? nav.connection.effectiveType : null;
  const saveData = Boolean(nav.connection?.saveData);
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const finePointer = Boolean(window.matchMedia?.('(pointer: fine)').matches);
  const pointerClass: PointerClass = finePointer ? 'fine' : 'coarse';
  const viewportClass = classifyViewport(window.innerWidth);
  const dpr = Math.min(4, Math.max(1, Number(window.devicePixelRatio || 1)));
  const detectedTier = classifyHardwareTier({
    deviceMemoryGb,
    cpuCores,
    effectiveNetwork,
    saveData,
    reducedMotion
  });
  return {
    deviceMemoryGb,
    cpuCores,
    effectiveNetwork,
    saveData,
    viewportClass,
    pointerClass,
    reducedMotion,
    dpr,
    detectedTier,
    activeTier: resolveActiveTier(detectedTier, pref),
    preference: pref
  };
}

function applyAttributesToRoot(profile: ConsumerHardwareProfile) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-hw-tier', profile.activeTier);
  root.setAttribute('data-viewport', profile.viewportClass);
  root.setAttribute('data-pointer', profile.pointerClass);
}

let observersStarted = false;
function startRealVitalsObservers() {
  if (observersStarted || typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;
  observersStarted = true;

  let clsScore = 0;
  let worstInp = 0;

  try {
    const lcpObs = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last && Number.isFinite(last.startTime)) {
        const ms = Math.round(last.startTime);
        writeMetrics({ lcpMs: ms });
        track('ux_vital_lcp', { lcp_ms: ms, hw_tier: detectConsumerHardware().activeTier });
      }
    });
    lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch { /* unsupported browser */ }

  try {
    const clsObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
        if (!entry.hadRecentInput && typeof entry.value === 'number') {
          clsScore += entry.value;
        }
      }
      writeMetrics({ cls: Math.round(clsScore * 1000) / 1000 });
    });
    clsObs.observe({ type: 'layout-shift', buffered: true });
  } catch { /* unsupported browser */ }

  try {
    const inpObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { duration?: number }>) {
        if (typeof entry.duration === 'number' && entry.duration > worstInp) {
          worstInp = Math.round(entry.duration);
          writeMetrics({ inpMs: worstInp });
        }
      }
    });
    inpObs.observe({ type: 'event', durationThreshold: 40, buffered: true } as PerformanceObserverInit);
  } catch { /* unsupported browser */ }
}

/**
 * Hook global de confort y adaptación a hardware de consumo real.
 * Sincroniza data-hw-tier, data-viewport y data-pointer en <html> y expone métricas reales (LCP, CLS, INP).
 */
export function useConsumerHardware() {
  const [profile, setProfile] = useState<ConsumerHardwareProfile>(() => detectConsumerHardware());
  const [metrics, setMetrics] = useState<UxComfortMetrics>(() => readMetrics());

  useEffect(() => {
    const sync = () => {
      const next = detectConsumerHardware();
      applyAttributesToRoot(next);
      setProfile(next);
    };
    sync();
    startRealVitalsObservers();

    const onMetrics = (e: Event) => {
      const detail = (e as CustomEvent<UxComfortMetrics>).detail;
      if (detail) setMetrics(detail);
    };
    const nav = navigator as NavigatorWithHints;
    window.addEventListener('resize', sync, { passive: true });
    window.addEventListener('kuota:comfort-pref', sync);
    window.addEventListener('kuota:ux-metrics', onMetrics);
    nav.connection?.addEventListener?.('change', sync);

    const motionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    motionMq?.addEventListener?.('change', sync);

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('kuota:comfort-pref', sync);
      window.removeEventListener('kuota:ux-metrics', onMetrics);
      nav.connection?.removeEventListener?.('change', sync);
      motionMq?.removeEventListener?.('change', sync);
    };
  }, []);

  return { profile, metrics, setPreference: setComfortPreference };
}
