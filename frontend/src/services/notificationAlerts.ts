// Motor unificado de notificaciones emergentes (heads-up) y sonido personalizado para Kuota.
// En Android nativo dispara notificaciones IMPORTANCE_HIGH con tonos propios en res/raw/ + vibración
// y reproduce sonido nativo vía MediaPlayer; en Web usa Web Audio API + banner flotante superior.
import { Capacitor } from '@capacitor/core';
import { KuotaNotifications } from '../plugins/kuotaNotifications';

export type AlertSoundKind = 'payment' | 'alert' | 'warning';

export interface EmergingBannerItem {
  id: string;
  title: string;
  body: string;
  kind: AlertSoundKind;
  openTab?: string;
  saleId?: string;
}

const SOUND_KEY = 'kuota.notif_sound_enabled';
const POPUP_KEY = 'kuota.notif_heads_up_enabled';

let sharedAudioCtx: AudioContext | null = null;
let lastSoundAt = 0;
const bannerListeners = new Set<(item: EmergingBannerItem) => void>();

export function isNotificationSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch {
    /* sin almacenamiento */
  }
}

export function isHeadsUpEnabled(): boolean {
  try {
    return localStorage.getItem(POPUP_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setHeadsUpEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(POPUP_KEY, enabled ? '1' : '0');
  } catch {
    /* sin almacenamiento */
  }
}

export function onEmergingBanner(fn: (item: EmergingBannerItem) => void): () => void {
  bannerListeners.add(fn);
  return () => {
    bannerListeners.delete(fn);
  };
}

function playWebAudioChime(kind: AlertSoundKind): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes =
      kind === 'payment'
        ? [659.25, 987.77, 1318.51] // E5 -> B5 -> E6
        : kind === 'warning'
          ? [659.25, 523.25] // E5 -> C5
          : [783.99, 1046.5]; // G5 -> C6
    const step = kind === 'payment' ? 0.09 : 0.11;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * step;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.2, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  } catch {
    /* entorno sin audio */
  }
}

/**
 * Reproduce el sonido de notificación de Kuota (nativo en Android, Web Audio en navegador).
 * Incluye anti-rebote de 220 ms para evitar superposición estridente si llegan varios avisos juntos.
 */
export function playAlertSound(kind: AlertSoundKind = 'alert', force = false): void {
  if (!force && !isNotificationSoundEnabled()) return;
  const now = Date.now();
  if (!force && now - lastSoundAt < 220) return;
  lastSoundAt = now;

  if (Capacitor.isNativePlatform()) {
    void KuotaNotifications.playNotificationSound({ kind }).catch(() => {
      playWebAudioChime(kind);
    });
    return;
  }
  playWebAudioChime(kind);
}

/**
 * Emite una notificación emergente completa:
 * - En Android nativo: notificación heads-up (IMPORTANCE_HIGH) con tono propio y vibración + tarjeta superior in-app.
 * - En Web: tarjeta flotante superior animada + sonido Web Audio + Web Notification si fue autorizada.
 */
export async function dispatchEmergingAlert(opts: {
  id?: string;
  title: string;
  body: string;
  kind?: AlertSoundKind;
  channel?: 'payments' | 'agent' | 'general';
  openTab?: string;
  saleId?: string;
  showInAppBanner?: boolean;
}): Promise<{ postedNative: boolean }> {
  const kind = opts.kind ?? (opts.channel === 'payments' ? 'payment' : 'alert');
  const channel = opts.channel ?? (kind === 'payment' ? 'payments' : 'general');
  const soundOn = isNotificationSoundEnabled();
  const popupOn = isHeadsUpEnabled();
  const id = opts.id || `alrt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  let postedNative = false;
  if (popupOn) {
    try {
      const res = await KuotaNotifications.showHeadsUpNotification({
        title: opts.title,
        body: opts.body,
        channel,
        sound: kind,
        playSound: soundOn,
        openTab: opts.openTab,
        saleId: opts.saleId,
        notifId: id
      });
      postedNative = Boolean(res?.posted);
    } catch {
      postedNative = false;
    }
  }

  // Si el sistema no emitió sonido nativo (web o permiso pendiente), reproducir timbre directo.
  if (soundOn && (!postedNative || !Capacitor.isNativePlatform())) {
    playAlertSound(kind);
  }

  if (opts.showInAppBanner !== false) {
    const banner: EmergingBannerItem = {
      id,
      title: opts.title,
      body: opts.body,
      kind,
      openTab: opts.openTab,
      saleId: opts.saleId
    };
    bannerListeners.forEach((fn) => fn(banner));
  }

  return { postedNative };
}

/**
 * Prueba inmediata de notificación emergente y sonido (usable desde Cuenta → Notificaciones y Centro de avisos).
 */
export async function sendTestEmergingNotification(): Promise<{ granted: boolean; postedNative: boolean }> {
  let granted = true;
  if (Capacitor.isNativePlatform()) {
    try {
      const cur = await KuotaNotifications.checkPostPermission();
      granted = Boolean(cur?.granted);
      if (!granted) {
        const req = await KuotaNotifications.requestPostPermission();
        granted = Boolean(req?.granted);
      }
    } catch {
      granted = false;
    }
  }
  const { postedNative } = await dispatchEmergingAlert({
    title: '¡Notificación emergente activa!',
    body: 'Así sonarán y aparecerán tus pagos Yape/Plin, pedidos y avisos del Agente Kuota.',
    kind: 'payment',
    channel: 'payments',
    openTab: 'ventas'
  });
  return { granted, postedNative };
}
