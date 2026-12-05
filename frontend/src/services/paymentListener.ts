// Validador Yape y Plin (Kuota App v2 · APK-001..007, V6):
//   1. Lee notificaciones de la lista blanca financiera de Android (KuotaNotificationService).
//   2. Encola en almacenamiento persistente local y sincroniza con POST /merchants/me/sales/ingest
//      con client_id idempotente para no perder cobros sin red ni duplicarlos.
//   3. Reproduce sonido de validación y dispara banner in-app V6 («Te yapearon S/ 25.00 · Validado»).
import { Capacitor } from '@capacitor/core';
import { API_BASE, CURRENT_APP_VERSION_CODE, getMerchantId, getMerchantToken, getRefreshToken } from '../api/client';
import { deviceId } from '../api/payments';
import { v2Api } from '../api/v2';
import { KuotaNotifications, type CapturedPaymentNotification } from '../plugins/kuotaNotifications';
import { isListenerPreferred, onSettingsChange, setListenerPreferred } from './appSettings';
import { playAlertSound } from './notificationAlerts';
import { hapticSuccess } from '../lib/haptics';

export type ListenerStatus = 'UNSUPPORTED' | 'NO_PERMISSION' | 'OFF' | 'ACTIVE';

export interface ValidatedPaymentAlert {
  saleId: string | null;
  amountCents: number;
  source: 'YAPE' | 'PLIN' | 'BANK';
  payerName?: string;
}

interface QueuedEvent {
  client_id: string;
  app_package: string;
  amount_cents: number;
  channel: 'YAPE' | 'PLIN' | 'BANK';
  payer_name?: string;
  operation_ref?: string;
  title?: string;
  raw_text?: string;
  device_timestamp: number;
}

let granted = false;
let handle: { remove: () => void } | null = null;
let flushing = false;
let onCaptured: ((info: ValidatedPaymentAlert) => void) | null = null;
const telemetry = { received: 0, parsed: 0, failed: 0, packages: {} as Record<string, number> };
const subscribers = new Set<() => void>();
const SEEN_KEY = 'kuota.listener.seen';
const QUEUE_KEY = 'kuota.listener.queue';

const emit = () => subscribers.forEach((fn) => fn());
export const onListenerChange = (fn: () => void) => {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
};
export const setCaptureHandler = (fn: typeof onCaptured) => {
  onCaptured = fn;
};

/** Reproduce el timbre de pago validado (nativo Kuota en Android o Web Audio en navegador). */
export function playPaymentChime() {
  playAlertSound('payment');
  hapticSuccess();
}

/** Sincroniza credenciales cifradas hacia Android WorkManager para conciliar Yape/Plin con la app cerrada. */
export async function syncNativeBackgroundSession(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const mid = getMerchantId();
  const tok = getMerchantToken();
  if (!mid || !tok) return;
  await KuotaNotifications.syncBackgroundAuth({
    apiBase: API_BASE,
    merchantId: mid,
    merchantToken: tok,
    refreshToken: getRefreshToken() || '',
    deviceId: deviceId(),
    appVersionCode: String(CURRENT_APP_VERSION_CODE)
  }).catch(() => {});
}

/** Limpia cola local, registros vistos y credenciales WorkManager al cerrar sesión. */
export function clearListenerState() {
  try {
    localStorage.removeItem(QUEUE_KEY);
    localStorage.removeItem(SEEN_KEY);
  } catch {
    /* sin almacenamiento */
  }
  if (Capacitor.isNativePlatform()) {
    void KuotaNotifications.clearBackgroundAuth().catch(() => {});
  }
  emit();
}

export function listenerStatus(): ListenerStatus {
  if (!Capacitor.isNativePlatform()) return 'UNSUPPORTED';
  if (!granted) return 'NO_PERMISSION';
  return isListenerPreferred() ? 'ACTIVE' : 'OFF';
}

function readQueue(): QueuedEvent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(items: QueuedEvent[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-200)));
  } catch {
    /* sin almacenamiento */
  }
}

export function pendingOfflineCount(): number {
  return readQueue().length;
}

function seenBefore(key: string): boolean {
  try {
    const list: string[] = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    if (list.includes(key)) return true;
    list.push(key);
    localStorage.setItem(SEEN_KEY, JSON.stringify(list.slice(-150)));
  } catch {
    /* sin almacenamiento */
  }
  return false;
}

/** Envía al backend la cola offline persistente de notificaciones capturadas (APK-002). */
export async function flushOfflineQueue(): Promise<void> {
  if (flushing || !getMerchantId()) return;
  const queue = readQueue();
  if (!queue.length) return;
  flushing = true;
  try {
    const res = await v2Api.ingestSales(queue.slice(0, 25));
    const settled = new Set(
      (res.results ?? [])
        .filter((r) => r.status === 'VALIDATED' || r.status === 'DUPLICATE' || r.status === 'REJECTED')
        .map((r) => r.client_id)
    );
    const remaining = readQueue().filter((item) => !settled.has(item.client_id));
    writeQueue(remaining);
    for (const r of res.results ?? []) {
      if (r.status === 'VALIDATED') {
        const orig = queue.find((q) => q.client_id === r.client_id);
        if (orig) {
          playPaymentChime();
          onCaptured?.({
            saleId: r.sale_id,
            amountCents: orig.amount_cents,
            source: orig.channel,
            payerName: orig.payer_name
          });
        }
      }
    }
    emit();
  } catch {
    /* sin red: permanece en cola persistente para el próximo intento */
  } finally {
    flushing = false;
  }
}

function detach() {
  handle?.remove();
  handle = null;
}

function enqueueCapture(data: CapturedPaymentNotification) {
  telemetry.received += 1;
  const pkg = data.appPackage || 'unknown';
  telemetry.packages[pkg] = (telemetry.packages[pkg] || 0) + 1;
  if (!isListenerPreferred() || !data.amountCents || data.amountCents <= 0) {
    telemetry.failed += 1;
    if (telemetry.received % 5 === 0) void reportTelemetrySnapshot();
    return;
  }
  telemetry.parsed += 1;
  if (telemetry.received % 5 === 0) void reportTelemetrySnapshot();
  const ts = data.deviceTimestamp || Date.now();
  const bucket2m = Math.floor(ts / 120_000);
  const key = `${data.appPackage}|${data.amountCents}|${data.operationRef || (data.text ?? '').slice(0, 40)}|${bucket2m}`;
  if (seenBefore(key)) return;

  const channel: 'YAPE' | 'PLIN' | 'BANK' =
    data.channel ?? (/yape/i.test(data.appPackage ?? '') ? 'YAPE' : /plin|interbank|lukita/i.test(`${data.appPackage} ${data.text}`) ? 'PLIN' : 'BANK');

  const ev: QueuedEvent = {
    client_id: data.clientId || `ntf_${ts.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    app_package: data.appPackage || 'unknown',
    amount_cents: data.amountCents,
    channel,
    payer_name: data.payerName || undefined,
    operation_ref: data.operationRef || undefined,
    title: data.title ? data.title.trim().slice(0, 120) : undefined,
    raw_text: `${data.title || ''} ${data.text || ''}`.trim().slice(0, 240) || undefined,
    device_timestamp: ts
  };
  const next = [...readQueue(), ev];
  writeQueue(next);
  emit();
  void flushOfflineQueue();
}

async function attach() {
  if (handle) return;
  handle = await KuotaNotifications.addListener('notificationCaptured', enqueueCapture);
}

/** Vuelve a leer el permiso del sistema, drena pagos pendientes recibidos en segundo plano y sincroniza la cola offline. */
export async function refreshListener(): Promise<ListenerStatus> {
  if (!Capacitor.isNativePlatform()) return 'UNSUPPORTED';
  try {
    granted = (await KuotaNotifications.checkPermission()).granted;
  } catch {
    granted = false;
  }
  if (granted && isListenerPreferred()) {
    await syncNativeBackgroundSession();
    await attach();
    try {
      const drained = await KuotaNotifications.drainPending();
      for (const item of drained?.items ?? []) {
        enqueueCapture(item);
      }
    } catch {
      /* best-effort */
    }
    void flushOfflineQueue();
  } else {
    detach();
  }
  emit();
  return listenerStatus();
}

/** Enciende el validador: sin permiso abre Ajustes de notificaciones de Android. */
export async function enableListener(): Promise<'ACTIVE' | 'NEEDS_PERMISSION'> {
  setListenerPreferred(true);
  await refreshListener();
  if (!granted) {
    await KuotaNotifications.openSettings().catch(() => {});
    return 'NEEDS_PERMISSION';
  }
  return 'ACTIVE';
}

/** Envía métricas de tasa de parseo del Validador al backend (APK-006). */
export async function reportTelemetrySnapshot() {
  if (telemetry.received === 0 || !getMerchantId()) return;
  const snap = { ...telemetry, packages: { ...telemetry.packages } };
  telemetry.received = 0;
  telemetry.parsed = 0;
  telemetry.failed = 0;
  telemetry.packages = {};
  try {
    await v2Api.reportListenerTelemetry({
      received_count: snap.received,
      parsed_count: snap.parsed,
      failed_count: snap.failed,
      app_packages: snap.packages
    });
  } catch {
    /* silencioso si no hay red */
  }
}

export async function openBatteryGuideSettings() {
  await KuotaNotifications.requestIgnoreBatteryOptimizations().catch(() =>
    KuotaNotifications.openBatterySettings().catch(() => {})
  );
}

/** Abre Información de la app para habilitar "Permitir ajustes restringidos" en Android 13+ / Xiaomi Redmi / HyperOS. */
export async function openRestrictedSettingsGuide() {
  await KuotaNotifications.openAppInfoSettings().catch(() => {});
}

export async function disableListener() {
  setListenerPreferred(false);
  await refreshListener();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushOfflineQueue());
}

onSettingsChange(() => {
  void refreshListener();
});
