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

export interface KuotaNotificationsPlugin {
  checkPermission(): Promise<{ granted: boolean }>;
  drainPending(): Promise<{ items: CapturedPaymentNotification[] }>;
  openSettings(): Promise<void>;
  openAppInfoSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
  addListener(
    event: 'notificationCaptured',
    handler: (data: CapturedPaymentNotification) => void
  ): Promise<{ remove: () => void }>;
}

export const KuotaNotifications = registerPlugin<KuotaNotificationsPlugin>('KuotaNotifications', {
  web: {
    checkPermission: async () => ({ granted: false }),
    drainPending: async () => ({ items: [] }),
    openSettings: async () => {},
    openAppInfoSettings: async () => {},
    openBatterySettings: async () => {},
    addListener: async () => ({ remove: () => {} })
  }
});
