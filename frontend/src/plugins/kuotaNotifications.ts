import { registerPlugin } from '@capacitor/core';

export interface CapturedPaymentNotification {
  appPackage: string;
  title: string;
  text: string;
  amountCents: number;
  channel?: 'YAPE' | 'PLIN' | 'BANK';
  payerName?: string;
  operationRef?: string;
  deviceTimestamp?: number;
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
  openSettings(): Promise<void>;
  openAppNotificationSettings(): Promise<void>;
  openAppInfoSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
  addListener(
    event: 'notificationCaptured',
    handler: (data: CapturedPaymentNotification) => void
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
    openSettings: async () => {},
    openAppNotificationSettings: async () => {},
    openAppInfoSettings: async () => {},
    openBatterySettings: async () => {},
    addListener: async () => ({ remove: () => {} })
  }
});
