import { Capacitor, registerPlugin } from '@capacitor/core';

interface IntegrityPlugin {
  checkRisk(): Promise<{ safe?: boolean; risky?: boolean; risks?: string[] | string }>;
}

const Integrity = registerPlugin<IntegrityPlugin>('KuotaIntegrity');
const native = Capacitor.isNativePlatform();

/** Detecta servicios de accesibilidad sospechosos, root o emulador (informativo para mostrar aviso en el PIN). */
export async function deviceHasRisk(): Promise<{ safe: boolean; risks: string[] }> {
  if (!native) return { safe: true, risks: [] };
  try {
    const r = await Integrity.checkRisk();
    const risks = Array.isArray(r.risks)
      ? r.risks.filter(Boolean)
      : typeof r.risks === 'string' && r.risks
        ? r.risks.split(',').filter(Boolean)
        : [];
    return { safe: r.safe ?? risks.length === 0, risks };
  } catch {
    return { safe: true, risks: [] };
  }
}
