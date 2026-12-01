package pe.kuota.app

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.notification.NotificationListenerService
import androidx.core.app.NotificationManagerCompat

/**
 * Kuota v3.8 · Receptor de arranque y actualización de APK.
 * Re-vincula automáticamente el NotificationListenerService tras reiniciar el equipo
 * (crítico en Xiaomi/Samsung/Motorola) y reprograma WorkManager + Widget de inicio.
 */
class KuotaBootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val valid = action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON"
        if (!valid) return

        val appCtx = context.applicationContext
        try {
            KuotaAlertChannels.ensureChannels(appCtx)
        } catch (_: Exception) {
            // Best-effort
        }

        // Re-vincular el detector de notificaciones si el comercio ya dio permiso
        try {
            val enabled = NotificationManagerCompat.getEnabledListenerPackages(appCtx).contains(appCtx.packageName)
            if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                NotificationListenerService.requestRebind(ComponentName(appCtx, KuotaNotificationService::class.java))
            }
        } catch (_: Exception) {
            // Best-effort en OEMs restrictivos
        }

        // Reprogramar sincronización en segundo plano si el comercio tiene sesión guardada
        try {
            if (KuotaBackgroundAuth.load(appCtx) != null) {
                KuotaInboxPollWorker.ensureScheduled(appCtx)
                if (KuotaNotificationService.peekPending(appCtx).isNotEmpty()) {
                    KuotaBackgroundSyncWorker.scheduleImmediate(appCtx)
                }
            }
        } catch (_: Exception) {
            // Best-effort
        }

        // Actualizar Widget de inicio con los datos vigentes del día
        try {
            KuotaWidgetProvider.refreshAll(appCtx)
        } catch (_: Exception) {
            // Best-effort
        }
    }
}
