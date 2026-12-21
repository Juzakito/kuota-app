package pe.kuota.app

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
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

    companion object {
        @Volatile
        private var instance: KuotaNotificationsPlugin? = null
        @Volatile
        private var pendingTap: JSObject? = null

        fun captureTapIntent(intent: Intent?) {
            val extras = intent?.extras ?: return
            val openTab = extras.getString("open_tab")
            val saleId = extras.getString("sale_id")
            val notifId = extras.getString("notif_id")
            if (openTab.isNullOrBlank() && saleId.isNullOrBlank() && notifId.isNullOrBlank()) return
            val payload = JSObject().apply {
                if (!openTab.isNullOrBlank()) put("openTab", openTab)
                if (!saleId.isNullOrBlank()) put("saleId", saleId)
                if (!notifId.isNullOrBlank()) put("notifId", notifId)
            }
            val active = instance
            if (active != null) {
                active.notifyListeners("notificationTapped", payload, true)
            } else {
                pendingTap = payload
            }
        }
    }

    private var receiver: BroadcastReceiver? = null

    override fun load() {
        instance = this
        KuotaAlertChannels.ensureChannels(context)
        val filter = IntentFilter().apply {
            addAction(KuotaNotificationService.ACTION_PAYMENT)
            addAction(KuotaNotificationService.ACTION_PAYMENT_OUTGOING)
        }
        receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                intent ?: return
                if (intent.action == KuotaNotificationService.ACTION_PAYMENT_OUTGOING) {
                    val outPayload = JSObject().apply {
                        put("appPackage", intent.getStringExtra(KuotaNotificationService.EXTRA_APP) ?: "")
                        put("title", intent.getStringExtra(KuotaNotificationService.EXTRA_TITLE) ?: "")
                        put("text", intent.getStringExtra(KuotaNotificationService.EXTRA_TEXT) ?: "")
                        put("amountCents", intent.getIntExtra(KuotaNotificationService.EXTRA_AMOUNT_CENTS, 0))
                        put("channel", intent.getStringExtra(KuotaNotificationService.EXTRA_CHANNEL) ?: "YAPE")
                        put("direction", "OUTGOING")
                        put("reason", intent.getStringExtra(KuotaNotificationService.EXTRA_REASON) ?: "OUTGOING")
                        put("deviceTimestamp", intent.getLongExtra(KuotaNotificationService.EXTRA_TIMESTAMP, System.currentTimeMillis()))
                    }
                    notifyListeners("outgoingPaymentIgnored", outPayload, true)
                    return
                }
                val payload = JSObject().apply {
                    put("appPackage", intent.getStringExtra(KuotaNotificationService.EXTRA_APP) ?: "")
                    put("title", intent.getStringExtra(KuotaNotificationService.EXTRA_TITLE) ?: "")
                    put("text", intent.getStringExtra(KuotaNotificationService.EXTRA_TEXT) ?: "")
                    put("amountCents", intent.getIntExtra(KuotaNotificationService.EXTRA_AMOUNT_CENTS, 0))
                    put("channel", intent.getStringExtra(KuotaNotificationService.EXTRA_CHANNEL) ?: "YAPE")
                    put("payerName", intent.getStringExtra(KuotaNotificationService.EXTRA_PAYER_NAME) ?: "")
                    put("operationRef", intent.getStringExtra(KuotaNotificationService.EXTRA_OPERATION_REF) ?: "")
                    put("securityCode", intent.getStringExtra(KuotaNotificationService.EXTRA_SECURITY_CODE) ?: "")
                    put("deviceTimestamp", intent.getLongExtra(KuotaNotificationService.EXTRA_TIMESTAMP, System.currentTimeMillis()))
                }
                notifyListeners("notificationCaptured", payload, true)
            }
        }
        ContextCompat.registerReceiver(activity, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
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
    fun checkPostPermission(call: PluginCall) {
        val granted = KuotaAlertChannels.hasPostPermission(context)
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun requestPostPermission(call: PluginCall) {
        KuotaAlertChannels.ensureChannels(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    MainActivity.REQ_POST_NOTIFICATIONS
                )
                call.resolve(JSObject().put("granted", false).put("requested", true))
                return
            }
        }
        call.resolve(JSObject().put("granted", KuotaAlertChannels.hasPostPermission(context)).put("requested", false))
    }

    @PluginMethod
    fun showHeadsUpNotification(call: PluginCall) {
        val title = call.getString("title")?.trim().orEmpty().ifEmpty { "Kuota" }
        val body = call.getString("body")?.trim().orEmpty()
        val channel = call.getString("channel") ?: "general"
        val sound = call.getString("sound") ?: channel
        val playSound = call.getBoolean("playSound", true) ?: true
        val openTab = call.getString("openTab")
        val saleId = call.getString("saleId")
        val notifId = call.getString("notifId")

        val posted = KuotaAlertChannels.showHeadsUp(
            context = context.applicationContext,
            title = title,
            body = body,
            channelKey = channel,
            soundKind = sound,
            playSound = playSound,
            openTab = openTab,
            saleId = saleId,
            notifId = notifId
        )
        call.resolve(JSObject().put("posted", posted))
    }

    @PluginMethod
    fun playNotificationSound(call: PluginCall) {
        val kind = call.getString("kind") ?: "alert"
        KuotaAlertChannels.playNativeSound(context.applicationContext, kind)
        call.resolve(JSObject().put("played", true))
    }

    @PluginMethod
    fun consumeInitialTap(call: PluginCall) {
        val tap = pendingTap
        pendingTap = null
        call.resolve(tap ?: JSObject())
    }

    @PluginMethod
    fun drainPending(call: PluginCall) {
        val pending = KuotaNotificationService.consumePending(context)
        val arr = JSArray()
        for (item in pending) {
            val obj = JSObject().apply {
                put("clientId", item.optString("clientId", ""))
                put("appPackage", item.optString("appPackage", ""))
                put("title", item.optString("title", ""))
                put("text", item.optString("text", ""))
                put("amountCents", item.optInt("amountCents", 0))
                put("channel", item.optString("channel", "YAPE"))
                put("payerName", item.optString("payerName", ""))
                put("operationRef", item.optString("operationRef", ""))
                put("securityCode", item.optString("securityCode", ""))
                put("deviceTimestamp", item.optLong("deviceTimestamp", System.currentTimeMillis()))
            }
            arr.put(obj)
        }
        call.resolve(JSObject().put("items", arr))
    }

    @PluginMethod
    fun classifySample(call: PluginCall) {
        val pkg = call.getString("appPackage") ?: "com.bcp.innovacxion.yapeapp"
        val title = call.getString("title") ?: ""
        val text = call.getString("text") ?: ""
        val res = KuotaNotificationService.classifyNotification(pkg, title, text)
        call.resolve(
            JSObject().apply {
                put("direction", res.direction.name)
                put("reason", res.reason)
                put("channel", res.channel)
                put("amountCents", res.amountCents)
                put("payerName", res.payerName)
                put("operationRef", res.operationRef)
                put("securityCode", res.securityCode)
            }
        )
    }

    @PluginMethod
    fun getRecentDetections(call: PluginCall) {
        val items = KuotaNotificationService.getRecentAudit(context)
        val arr = JSArray()
        for (item in items) {
            val obj = JSObject().apply {
                put("direction", item.optString("direction", "IGNORED"))
                put("reason", item.optString("reason", ""))
                put("channel", item.optString("channel", "YAPE"))
                put("amountCents", item.optInt("amountCents", 0))
                put("payerName", item.optString("payerName", ""))
                put("operationRef", item.optString("operationRef", ""))
                put("securityCode", item.optString("securityCode", ""))
                put("title", item.optString("title", ""))
                put("text", item.optString("text", ""))
                put("appPackage", item.optString("appPackage", ""))
                put("deviceTimestamp", item.optLong("deviceTimestamp", System.currentTimeMillis()))
            }
            arr.put(obj)
        }
        call.resolve(JSObject().put("items", arr))
    }

    @PluginMethod
    fun clearRecentDetections(call: PluginCall) {
        KuotaNotificationService.clearRecentAudit(context)
        call.resolve(JSObject().put("cleared", true))
    }

    @PluginMethod
    fun syncBackgroundAuth(call: PluginCall) {
        val apiBase = call.getString("apiBase")?.trim().orEmpty()
        val merchantId = call.getString("merchantId")?.trim().orEmpty()
        val merchantToken = call.getString("merchantToken")?.trim().orEmpty()
        val refreshToken = call.getString("refreshToken")?.trim().orEmpty()
        val deviceId = call.getString("deviceId")?.trim().orEmpty()
        val appVersionCode = call.getString("appVersionCode")?.trim().orEmpty().ifEmpty { "28" }

        if (apiBase.isBlank() || merchantId.isBlank() || merchantToken.isBlank()) {
            call.resolve(JSObject().put("synced", false))
            return
        }
        KuotaBackgroundAuth.save(
            context,
            BackgroundAuthConfig(
                apiBase = apiBase,
                merchantId = merchantId,
                merchantToken = merchantToken,
                refreshToken = refreshToken,
                deviceId = deviceId,
                appVersionCode = appVersionCode
            )
        )
        KuotaInboxPollWorker.ensureScheduled(context)
        if (KuotaNotificationService.peekPending(context).isNotEmpty()) {
            KuotaBackgroundSyncWorker.scheduleImmediate(context)
        }
        call.resolve(JSObject().put("synced", true))
    }

    @PluginMethod
    fun getVoiceAnnouncement(call: PluginCall) {
        call.resolve(JSObject().put("enabled", KuotaVoiceSpeaker.isEnabled(context)))
    }

    @PluginMethod
    fun setVoiceAnnouncement(call: PluginCall) {
        val enabled = call.getBoolean("enabled", true) ?: true
        KuotaVoiceSpeaker.setEnabled(context, enabled)
        call.resolve(JSObject().put("enabled", enabled))
    }

    @PluginMethod
    fun speakTestPayment(call: PluginCall) {
        val amountCents = call.getInt("amountCents", 2500) ?: 2500
        val payerName = call.getString("payerName") ?: "Juan Pérez"
        val securityCode = call.getString("securityCode") ?: "482"
        val channel = call.getString("channel") ?: "YAPE"
        val phrase = KuotaVoiceSpeaker.buildPaymentPhrase(channel, amountCents, payerName, securityCode)
        KuotaVoiceSpeaker.speak(context, phrase, forceIfDisabled = true)
        call.resolve(JSObject().put("spoken", true).put("phrase", phrase))
    }

    @PluginMethod
    fun hapticFeedback(call: PluginCall) {
        val style = call.getString("style") ?: "light"
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val effect = when (style) {
                        "success" -> VibrationEffect.createWaveform(longArrayOf(0, 18, 45, 24), intArrayOf(0, 140, 0, 200), -1)
                        "medium" -> VibrationEffect.createOneShot(20, 140)
                        else -> VibrationEffect.createOneShot(11, 80)
                    }
                    vibrator.vibrate(effect)
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(if (style == "medium") 20L else 12L)
                }
            }
        } catch (_: Exception) {
            // Best-effort haptic
        }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun clearBackgroundAuth(call: PluginCall) {
        KuotaBackgroundAuth.clear(context)
        KuotaInboxPollWorker.cancel(context)
        // AND-02: limpiar cola pendiente, auditoría de pagos, resumen de widget y archivos temporales al cerrar sesión.
        KuotaNotificationService.clearAllLocalState(context)
        context.applicationContext.getSharedPreferences("kuota_widget_summary_v1", Context.MODE_PRIVATE).edit().clear().apply()
        try {
            java.io.File(context.cacheDir, "exports").deleteRecursively()
        } catch (_: Exception) {
            // Best-effort cleanup
        }
        call.resolve(JSObject().put("cleared", true))
    }

    @PluginMethod
    fun getBackgroundSyncStatus(call: PluginCall) {
        val configured = KuotaBackgroundAuth.load(context) != null
        val (lastSyncAt, syncedCount) = KuotaBackgroundAuth.getLastSyncStats(context)
        val pendingCount = KuotaNotificationService.peekPending(context).size
        call.resolve(
            JSObject()
                .put("active", configured)
                .put("lastSyncAt", lastSyncAt)
                .put("syncedCount", syncedCount)
                .put("pendingCount", pendingCount)
        )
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

    @PluginMethod
    fun openAppNotificationSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", activity.packageName, null)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            }
            activity.startActivity(intent)
            call.resolve()
        } catch (_: Exception) {
            try {
                openAppDetailsFallback()
                call.resolve()
            } catch (e: Exception) {
                call.reject("No pudimos abrir los ajustes de alertas.", "FAILED", e)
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
    fun getBatteryOptimizationStatus(call: PluginCall) {
        val ignoring = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isIgnoringBatteryOptimizations(context.packageName) ?: true
        } else {
            true
        }
        call.resolve(
            JSObject()
                .put("ignoring", ignoring)
                .put("manufacturer", Build.MANUFACTURER ?: "")
        )
    }

    @PluginMethod
    fun requestIgnoreBatteryOptimizations(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
                if (pm?.isIgnoringBatteryOptimizations(context.packageName) == true) {
                    call.resolve(JSObject().put("requested", false).put("ignoring", true))
                    return
                }
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:${activity.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                activity.startActivity(intent)
                call.resolve(JSObject().put("requested", true).put("ignoring", false))
                return
            } catch (_: Exception) {
                // Fallback a la lista general de optimización de batería
            }
        }
        openBatterySettings(call)
    }

    @PluginMethod
    fun updateWidgetSummary(call: PluginCall) {
        val todayTotalCents = call.getInt("todayTotalCents", 0) ?: 0
        val todayCount = call.getInt("todayCount", 0) ?: 0
        val lastChannel = call.getString("lastChannel") ?: "YAPE"
        val lastAmountCents = call.getInt("lastAmountCents", 0) ?: 0
        val lastPayer = call.getString("lastPayer") ?: ""
        val lastCode = call.getString("lastCode") ?: ""
        try {
            KuotaWidgetProvider.saveDashboardSummary(
                context.applicationContext,
                todayTotalCents,
                todayCount,
                lastChannel,
                lastAmountCents,
                lastPayer,
                lastCode
            )
            call.resolve(JSObject().put("updated", true))
        } catch (_: Exception) {
            call.resolve(JSObject().put("updated", false))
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
