// Puente Capacitor para KuotaIntegrity (checkRisk) y KuotaPlayIntegrity (requestToken) · APK-067.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { paymentsApi } from '../api/payments';

interface KuotaIntegrityPlugin {
  checkRisk(): Promise<{
    safe?: boolean;
    risky?: boolean;
    risks?: string[] | string;
    rooted?: boolean;
    emulator?: boolean;
  }>;
}

interface KuotaPlayIntegrityPlugin {
  requestToken(opts: { nonce: string }): Promise<{ token: string }>;
}

export const KuotaIntegrity = registerPlugin<KuotaIntegrityPlugin>('KuotaIntegrity');
export const KuotaPlayIntegrity = registerPlugin<KuotaPlayIntegrityPlugin>('KuotaPlayIntegrity');

/** Genera un nonce criptográfico de 32 bytes en Base64URL sin padding (requisito de Google Play Integrity). */
function generatePlayIntegrityNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Verifica la integridad del dispositivo en Android antes de abrir cobros POS; en web devuelve permitido. */
export async function verifyDeviceBeforeCharge(): Promise<{ allowed: boolean; warning?: string }> {
  if (!Capacitor.isNativePlatform()) return { allowed: true };
  try {
    const risk = await KuotaIntegrity.checkRisk().catch(() => ({
      rooted: false,
      emulator: false,
      risks: [] as string[]
    }));
    const risksList = Array.isArray(risk.risks)
      ? risk.risks
      : typeof risk.risks === 'string' && risk.risks
        ? risk.risks.split(',').filter(Boolean)
        : [];
    const nonce = generatePlayIntegrityNonce();
    const tokenRes = await KuotaPlayIntegrity.requestToken({ nonce }).catch(() => ({ token: '' }));
    const serverCheck = await paymentsApi.verifyIntegrity({
      rooted: Boolean(risk.rooted),
      emulator: Boolean(risk.emulator),
      integrity_token: tokenRes.token || undefined
    });
    if (!serverCheck.allow_pos_charges) {
      return { allowed: false, warning: serverCheck.message };
    }
    if (risksList.length > 0) {
      return { allowed: true, warning: 'Detectamos una señal de riesgo o accesibilidad activa. Verifica tu pantalla.' };
    }
    return { allowed: true };
  } catch {
    if (import.meta.env.DEV) return { allowed: true };
    return {
      allowed: false,
      warning: 'No pudimos verificar la integridad de tu dispositivo. Revisa tu conexión e intenta nuevamente.'
    };
  }
}
