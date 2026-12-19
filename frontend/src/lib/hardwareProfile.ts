export type HardwareTier = 'lite' | 'balanced' | 'comfort';
export type ComfortModePreference = 'auto' | 'comfort' | 'lite';
export type ViewportClass = 'compact' | 'phone' | 'tablet' | 'desktop';
export type PointerClass = 'coarse' | 'fine';

/** Clasifica un dispositivo de consumo real según RAM, CPU, red y ahorro de datos. */
export function classifyHardwareTier(input: {
  deviceMemoryGb: number | null;
  cpuCores: number | null;
  effectiveNetwork: string | null;
  saveData: boolean;
  reducedMotion: boolean;
}): HardwareTier {
  const net = (input.effectiveNetwork || '').toLowerCase();
  const slowNet = net === 'slow-2g' || net === '2g' || net === '3g';
  if (
    input.saveData ||
    slowNet ||
    (input.deviceMemoryGb !== null && input.deviceMemoryGb <= 3) ||
    (input.cpuCores !== null && input.cpuCores <= 4)
  ) {
    return 'lite';
  }
  if (
    input.reducedMotion ||
    (input.deviceMemoryGb !== null && input.deviceMemoryGb <= 4) ||
    (input.cpuCores !== null && input.cpuCores <= 6)
  ) {
    return 'balanced';
  }
  return 'comfort';
}

export function classifyViewport(widthPx: number): ViewportClass {
  if (widthPx < 380) return 'compact';
  if (widthPx < 768) return 'phone';
  if (widthPx < 1024) return 'tablet';
  return 'desktop';
}

export function resolveActiveTier(detected: HardwareTier, pref: ComfortModePreference): HardwareTier {
  if (pref === 'lite') return 'lite';
  if (pref === 'comfort') return 'comfort';
  return detected;
}
