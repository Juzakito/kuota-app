package pe.kuota.app

import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "KuotaNotifications")
class KuotaNotificationsPlugin : Plugin() {

    private var receiver: BroadcastReceiver? = null

    override fun load() {
        val filter = IntentFilter(KuotaNotificationService.ACTION_PAYMENT)
        receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                intent ?: return
                val payload = JSObject().apply {
                    put("appPackage", intent.getStringExtra(KuotaNotificationService.EXTRA_APP) ?: "")
                    put("title", intent.getStringExtra(KuotaNotificationService.EXTRA_TITLE) ?: "")
                    put("text", intent.getStringExtra(KuotaNotificationService.EXTRA_TEXT) ?: "")
                    put("amountCents", intent.getIntExtra(KuotaNotificationService.EXTRA_AMOUNT_CENTS, 0))
                    put("channel", intent.getStringExtra(KuotaNotificationService.EXTRA_CHANNEL) ?: "YAPE")
                    put("payerName", intent.getStringExtra(KuotaNotificationService.EXTRA_PAYER_NAME) ?: "")
                    put("operationRef", intent.getStringExtra(KuotaNotificationService.EXTRA_OPERATION_REF) ?: "")
                    put("deviceTimestamp", intent.getLongExtra(KuotaNotificationService.EXTRA_TIMESTAMP, System.currentTimeMillis()))
                }
                notifyListeners("notificationCaptured", payload, true)
            }
        }
        ContextCompat.registerReceiver(activity, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun handleOnDestroy() {
        receiver?.let {
            try {
                activity.unregisterReceiver(it)
            } catch (_: IllegalArgumentException) {
                // Ya desregistrado
            }
        }
        receiver = null
    }

    @PluginMethod
    fun checkPermission(call: PluginCall) {
        val granted = isListenerEnabled()
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun drainPending(call: PluginCall) {
        val pending = KuotaNotificationService.consumePending(context)
        val arr = JSArray()
        for (item in pending) {
            val obj = JSObject().apply {
                put("appPackage", item.optString("appPackage", ""))
                put("title", item.optString("title", ""))
                put("text", item.optString("text", ""))
                put("amountCents", item.optInt("amountCents", 0))
                put("channel", item.optString("channel", "YAPE"))
                put("payerName", item.optString("payerName", ""))
                put("operationRef", item.optString("operationRef", ""))
                put("deviceTimestamp", item.optLong("deviceTimestamp", System.currentTimeMillis()))
            }
            arr.put(obj)
        }
        call.resolve(JSObject().put("items", arr))
    }

    private fun openAppDetailsFallback() {
        val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", activity.packageName, null)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        activity.startActivity(fallback)
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            activity.startActivity(intent)
            call.resolve()
        } catch (_: ActivityNotFoundException) {
            try {
                openAppDetailsFallback()
                call.resolve()
            } catch (e: Exception) {
                call.reject("No pudimos abrir los ajustes de notificaciones.", "FAILED", e)
            }
        }
    }

    /**
     * Abre Información de la app (ACTION_APPLICATION_DETAILS_SETTINGS) para que equipos
     * Android 13+ / Xiaomi Redmi / HyperOS puedan tocar ⋮ -> "Permitir ajustes restringidos"
     * antes de activar Acceso a notificaciones en APKs fuera de Play Store.
     */
    @PluginMethod
    fun openAppInfoSettings(call: PluginCall) {
        try {
            openAppDetailsFallback()
            call.resolve()
        } catch (e: Exception) {
            call.reject("No pudimos abrir Información de la app.", "FAILED", e)
        }
    }

    @PluginMethod
    fun openBatterySettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            activity.startActivity(intent)
            call.resolve()
        } catch (_: ActivityNotFoundException) {
            try {
                openAppDetailsFallback()
                call.resolve()
            } catch (e: Exception) {
                call.reject("No pudimos abrir los ajustes de batería.", "FAILED", e)
            }
        }
    }

    private fun isListenerEnabled(): Boolean {
        return try {
            NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        } catch (_: Exception) {
            false
        }
    }
}
