// Adaptadores de verificación de titularidad bancaria (CCI vs RUC · APK-048) y facturación recurrente (V2-009 / APK-026).
import { config } from '../security/config.js';

export interface OwnershipCheckResult {
  verified: boolean;
  provider: 'EXTERNAL_CCE' | 'LOCAL_CCI_ONLY';
  holder_name?: string | null;
  reason?: string;
}

/** Valida titularidad de cuenta CCI contra RUC vía webhook externo cuando KUOTA_CCI_VERIFY_URL está configurado. */
export async function verifyBankAccountOwnership(params: {
  ruc: string;
  bank: string;
  cci: string;
}): Promise<OwnershipCheckResult> {
  const url = process.env.KUOTA_CCI_VERIFY_URL;
  if (!url) {
    if (config.isProd && !config.sandboxEnabled) {
      return { verified: false, provider: 'EXTERNAL_CCE', reason: 'Verificación de titularidad bancaria (CCE) no configurada en producción.' };
    }
    return { verified: true, provider: 'LOCAL_CCI_ONLY', holder_name: null };
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.KUOTA_CCI_VERIFY_TOKEN ? { Authorization: `Bearer ${process.env.KUOTA_CCI_VERIFY_TOKEN}` } : {})
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(params)
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      return { verified: false, provider: 'EXTERNAL_CCE', reason: json.message || 'No se pudo verificar la titularidad en el banco.' };
    }
    return {
      verified: Boolean(json.matches_ruc ?? json.verified),
      provider: 'EXTERNAL_CCE',
      holder_name: typeof json.holder_name === 'string' ? json.holder_name : null,
      reason: json.matches_ruc === false ? 'El titular del CCI no coincide con el RUC registrado.' : undefined
    };
  } catch (e: any) {
    return { verified: false, provider: 'EXTERNAL_CCE', reason: e?.message || 'Error consultando titularidad bancaria.' };
  }
}

export interface RecurringChargeResult {
  provider: 'EXTERNAL_BILLING' | 'SIMULATED_SANDBOX';
  external_subscription_id: string;
  status: 'ACTIVE' | 'FAILED';
  error?: string;
}

/** Crea o cobra una suscripción recurrente (POS o Agente) vía pasarela configurada en KUOTA_BILLING_API_URL. */
export async function chargeRecurringSubscription(params: {
  merchant_id: string;
  product_code: 'KUOTA_POS' | 'SALES_AGENT';
  plan_code: string;
  billing_cycle: 'MONTHLY' | 'ANNUAL';
  amount_cents: number;
  card_token?: string;
}): Promise<RecurringChargeResult> {
  const url = process.env.KUOTA_BILLING_API_URL;
  const secret = process.env.KUOTA_BILLING_SECRET_KEY;
  if (!url || !secret) {
    if (config.isProd && !config.sandboxEnabled) {
      return {
        provider: 'EXTERNAL_BILLING',
        external_subscription_id: '',
        status: 'FAILED',
        error: 'Pasarela de facturación recurrente no configurada en producción.'
      };
    }
    return {
      provider: 'SIMULATED_SANDBOX',
      external_subscription_id: `sub_sbx_${Date.now()}`,
      status: 'ACTIVE'
    };
  }
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/subscriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(params)
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      return {
        provider: 'EXTERNAL_BILLING',
        external_subscription_id: '',
        status: 'FAILED',
        error: json.message || `Error cobrando suscripción (HTTP ${res.status})`
      };
    }
    return {
      provider: 'EXTERNAL_BILLING',
      external_subscription_id: String(json.id || json.subscription_id || `sub_ext_${Date.now()}`),
      status: 'ACTIVE'
    };
  } catch (e: any) {
    return {
      provider: 'EXTERNAL_BILLING',
      external_subscription_id: '',
      status: 'FAILED',
      error: e?.message || 'Error de red con la pasarela de suscripciones.'
    };
  }
}
