// Feedback háptico nativo Android (VibrationEffect) con respaldo web (navigator.vibrate).
import { KuotaNotifications } from '../plugins/kuotaNotifications';

export function hapticLight(): void {
  void KuotaNotifications.hapticFeedback({ style: 'light' }).catch(() => {});
}

export function hapticMedium(): void {
  void KuotaNotifications.hapticFeedback({ style: 'medium' }).catch(() => {});
}

export function hapticSuccess(): void {
  void KuotaNotifications.hapticFeedback({ style: 'success' }).catch(() => {});
}
