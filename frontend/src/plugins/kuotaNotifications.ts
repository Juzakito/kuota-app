import { registerPlugin } from '@capacitor/core';
import {
  classifyPaymentNotificationLocal,
  type PaymentClassification,
  type PaymentDirection
} from '../services/paymentNotificationClassifier';

export interface CapturedPaymentNotification {
  clientId?: string;
  appPackage: string;
  title: string;
  text: string;
  amountCents: number;
  channel?: 'YAPE' | 'PLIN' | 'BANK';
  payerName?: string;
  operationRef?: string;
  securityCode?: string;
  deviceTimestamp?: number;
}

export interface DetectedAuditItem {
  direction: PaymentDirection;
  reason: string;
  channel: 'YAPE' | 'PLIN' | 'BANK';
  amountCents: number;
  payerName?: string;
  operationRef?: string;
  securityCode?: string;
  title: string;
  text: string;
  appPackage: string;
  deviceTimestamp: number;
}

export interface NotificationTapPayload {
  openTab?: string;
  saleId?: string;
  notifId?: string;
}

export interface ShowHeadsUpOptions {
  title: string;
  body: string;
  channel?: 'payments' | 'agent' | 'general';
  sound?: 'payment' | 'alert' | 'warning';
  playSound?: boolean;
  openTab?: string;
  saleId?: string;
  notifId?: string;
}

export interface KuotaNotificationsPlugin {
  checkPermission(): Promise<{ granted: boolean }>;
  checkPostPermission(): Promise<{ granted: boolean }>;
  requestPostPermission(): Promise<{ granted: boolean; requested?: boolean }>;
  showHeadsUpNotification(options: ShowHeadsUpOptions): Promise<{ posted: boolean }>;
  playNotificationSound(options?: { kind?: 'payment' | 'alert' | 'warning' }): Promise<{ played: boolean }>;
  consumeInitialTap(): Promise<NotificationTapPayload>;
  drainPending(): Promise<{ items: CapturedPaymentNotification[] }>;
  classifySample(options: { title: string; text: string; appPackage?: string }): Promise<PaymentClassification>;
  getRecentDetections(): Promise<{ items: DetectedAuditItem[] }>;
  clearRecentDetections(): Promise<{ cleared: boolean }>;
  syncBackgroundAuth(options: {
    apiBase: string;
    merchantId: string;
    merchantToken: string;
    refreshToken?: string;
    deviceId?: string;
    appVersionCode?: string;
  }): Promise<{ synced: boolean }>;
  clearBackgroundAuth(): Promise<{ cleared: boolean }>;
  getBackgroundSyncStatus(): Promise<{ active: boolean; lastSyncAt: number; syncedCount: number; pendingCount: number }>;
  getVoiceAnnouncement(): Promise<{ enabled: boolean }>;
  setVoiceAnnouncement(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  speakTestPayment(options?: {
    amountCents?: number;
    payerName?: string;
    securityCode?: string;
    channel?: 'YAPE' | 'PLIN' | 'BANK';
  }): Promise<{ spoken: boolean; phrase?: string }>;
  hapticFeedback(options?: { style?: 'light' | 'medium' | 'success' }): Promise<{ ok: boolean }>;
  getBatteryOptimizationStatus(): Promise<{ ignoring: boolean; manufacturer: string }>;
  requestIgnoreBatteryOptimizations(): Promise<{ requested?: boolean; ignoring?: boolean }>;
  updateWidgetSummary(options: {
    todayTotalCents: number;
    todayCount: number;
    lastChannel?: string;
    lastAmountCents?: number;
    lastPayer?: string;
    lastCode?: string;
  }): Promise<{ updated: boolean }>;
  openSettings(): Promise<void>;
  openAppNotificationSettings(): Promise<void>;
  openAppInfoSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
  addListener(
    event: 'notificationCaptured',
    handler: (data: CapturedPaymentNotification) => void
  ): Promise<{ remove: () => void }>;
  addListener(
    event: 'outgoingPaymentIgnored',
    handler: (data: DetectedAuditItem) => void
  ): Promise<{ remove: () => void }>;
  addListener(
    event: 'notificationTapped',
    handler: (data: NotificationTapPayload) => void
  ): Promise<{ remove: () => void }>;
}

export const KuotaNotifications = registerPlugin<KuotaNotificationsPlugin>('KuotaNotifications', {
  web: {
    checkPermission: async () => ({ granted: false }),
    checkPostPermission: async () => ({
      granted: typeof Notification !== 'undefined' && Notification.permission === 'granted'
    }),
    requestPostPermission: async () => {
      if (typeof Notification === 'undefined') return { granted: false };
      const res = await Notification.requestPermission().catch(() => 'denied');
      return { granted: res === 'granted', requested: true };
    },
    showHeadsUpNotification: async (opts: ShowHeadsUpOptions) => {
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(opts.title, { body: opts.body, icon: '/brand/LogoKuota_.png' });
          return { posted: true };
        }
      } catch {
        /* entorno sin Notification API */
      }
      return { posted: false };
    },
    playNotificationSound: async () => ({ played: false }),
    consumeInitialTap: async () => ({}),
    drainPending: async () => ({ items: [] }),
    classifySample: async (opts: { title: string; text: string; appPackage?: string }) =>
      classifyPaymentNotificationLocal(opts.title, opts.text, opts.appPackage),
    getRecentDetections: async () => ({ items: [] }),
    clearRecentDetections: async () => ({ cleared: true }),
    syncBackgroundAuth: async () => ({ synced: false }),
    clearBackgroundAuth: async () => ({ cleared: true }),
    getBackgroundSyncStatus: async () => ({ active: false, lastSyncAt: 0, syncedCount: 0, pendingCount: 0 }),
    getVoiceAnnouncement: async () => {
      try {
        return { enabled: localStorage.getItem('kuota.voice.enabled') !== '0' };
      } catch {
        return { enabled: true };
      }
    },
    setVoiceAnnouncement: async (opts: { enabled: boolean }) => {
      try {
        localStorage.setItem('kuota.voice.enabled', opts.enabled ? '1' : '0');
      } catch {
        /* sin almacenamiento */
      }
      return { enabled: opts.enabled };
    },
    speakTestPayment: async (opts?: { amountCents?: number; payerName?: string; securityCode?: string; channel?: 'YAPE' | 'PLIN' | 'BANK' }) => {
      const soles = Math.floor((opts?.amountCents ?? 2500) / 100);
      const cents = (opts?.amountCents ?? 2500) % 100;
      const amountText = cents > 0 ? `${soles} soles con ${cents} céntimos` : `${soles} ${soles === 1 ? 'sol' : 'soles'}`;
      const payer = opts?.payerName || 'Juan Pérez';
      const code = (opts?.securityCode || '482').replace(/\D/g, '').split('').join(', ');
      const phrase = `Te yapearon ${amountText} de ${payer}${code ? `, código ${code}` : ''}.`;
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(phrase);
          u.lang = 'es-PE';
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
          return { spoken: true, phrase };
        }
      } catch {
        /* sin speechSynthesis */
      }
      return { spoken: false, phrase };
    },
    hapticFeedback: async (opts?: { style?: 'light' | 'medium' | 'success' }) => {
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate(opts?.style === 'success' ? [18, 45, 24] : opts?.style === 'medium' ? 20 : 10);
        }
      } catch {
        /* sin vibración */
      }
      return { ok: true };
    },
    getBatteryOptimizationStatus: async () => ({ ignoring: true, manufacturer: '' }),
    requestIgnoreBatteryOptimizations: async () => ({ requested: false, ignoring: true }),
    updateWidgetSummary: async () => ({ updated: false }),
    openSettings: async () => {},
    openAppNotificationSettings: async () => {},
    openAppInfoSettings: async () => {},
    openBatterySettings: async () => {},
    addListener: async () => ({ remove: () => {} })
  }
});
