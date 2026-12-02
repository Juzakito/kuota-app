/**
 * Analytics centralizado con PostHog (Kuota v4.2 · carga diferida).
 * Reglas de privacidad fintech:
 *  - Nunca enviar: teléfono, DNI, nombre real, montos en texto libre, tokens de sesión.
 *  - distinct_id = merchant_id / provider_id (ya es un UUID opaco del servidor).
 *  - Los montos viajan como enteros en centavos (no string con coma).
 *  - Sin VITE_POSTHOG_KEY, el chunk de posthog-js (~348 kB) jamás se descarga ni parsea en Android WebView.
 */
type PostHogClient = {
  init: (key: string, opts: Record<string, unknown>) => void;
  identify: (id: string, props?: Record<string, unknown>) => void;
  reset: () => void;
  capture: (event: string, props?: Record<string, unknown>) => void;
};

const PH_KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const PH_HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? 'https://us.i.posthog.com';

let client: PostHogClient | null = null;
let loading: Promise<PostHogClient | null> | null = null;

async function ensureClient(): Promise<PostHogClient | null> {
  if (!PH_KEY) return null;
  if (client) return client;
  if (!loading) {
    loading = import('posthog-js')
      .then((mod) => {
        const ph = (mod.default ?? mod) as unknown as PostHogClient;
        ph.init(PH_KEY, {
          api_host: PH_HOST,
          capture_pageview: false,
          capture_pageleave: false,
          autocapture: false,
          session_recording: { maskAllInputs: true, maskTextSelector: '*' },
          persistence: 'memory',
          disable_session_recording: true
        });
        client = ph;
        return ph;
      })
      .catch(() => null);
  }
  return loading;
}

export function initAnalytics() {
  if (!PH_KEY) return;
  void ensureClient();
}

export function identifyUser(id: string, role: 'MERCHANT' | 'PROVIDER' | 'BUYER') {
  if (!PH_KEY) return;
  void ensureClient().then((ph) => {
    try { ph?.identify(id, { role }); } catch { /* noop */ }
  });
}

/** Embudos oficiales Kuota App v2 (APK-075). */
export const V2_FUNNEL_EVENTS = {
  COMMERCE_ONBOARDING_COMPLETED: 'commerce_onboarding_completed',
  BUYER_WAITLIST_JOINED: 'buyer_waitlist_joined',
  FORMALIZATION_GATE_HIT: 'formalization_gate_hit',
  FORMALIZATION_COMPLETED: 'formalization_completed',
  POS_CHARGE_CREATED: 'pos_charge_created',
  POS_CHARGE_PAID: 'pos_charge_paid',
  AGENT_ACTIVATED: 'agent_activated'
} as const;

export function resetUser() {
  if (!client) return;
  try { client.reset(); } catch { /* noop */ }
}

export function trackScreen(screen: string, props?: Record<string, unknown>) {
  if (!PH_KEY) return;
  void ensureClient().then((ph) => {
    try { ph?.capture('screen_view', { screen, ...props }); } catch { /* noop */ }
  });
}

export function track(event: string, props?: Record<string, unknown>) {
  if (!PH_KEY) return;
  void ensureClient().then((ph) => {
    try { ph?.capture(event, props); } catch { /* noop */ }
  });
}
