package pe.kuota.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicInteger

/**
 * Motor nativo de notificaciones emergentes (heads-up) y tonos personalizados de Kuota.
 * Crea canales Android 8+ con IMPORTANCE_HIGH, sonido propio en res/raw y vibración para
 * garantizar banners flotantes visibles en Samsung One UI, Xiaomi HyperOS/MIUI y Pixel.
 */
object KuotaAlertChannels {

    const val CHANNEL_PAYMENTS = "kuota_payments_popup_v2"
    const val CHANNEL_AGENT = "kuota_agent_popup_v2"
    const val CHANNEL_GENERAL = "kuota_general_popup_v2"
    const val CHANNEL_SILENT_POPUP = "kuota_silent_popup_v2"
    private const val LEGACY_CHANNEL = "kuota_validated_payments"

    private val notifSeq = AtomicInteger(1000)
    private val VIBRATE_PAYMENT = longArrayOf(0, 150, 70, 200)
    private val VIBRATE_ALERT = longArrayOf(0, 120, 60, 140)
    private const val KUOTA_BLUE = 0xFF1A3BB0.toInt()

    fun rawSoundUri(context: Context, rawResId: Int): Uri {
        return Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${context.packageName}/$rawResId")
    }

    fun soundUriForKind(context: Context, kind: String): Uri {
        return try {
            when (kind.lowercase()) {
                "payment", "payments", "pos", "pos_paid", "payment_validated" ->
                    rawSoundUri(context, R.raw.kuota_payment_chime)
                "warning", "error", "alert_warn" ->
                    rawSoundUri(context, R.raw.kuota_warning_tone)
                else ->
                    rawSoundUri(context, R.raw.kuota_alert_chime)
            }
        } catch (_: Exception) {
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        }
    }

    fun resolveChannelId(channelKey: String, playSound: Boolean): String {
        if (!playSound) return CHANNEL_SILENT_POPUP
        return when (channelKey.lowercase()) {
            "payment", "payments", "pos", "pos_paid", "payment_validated" -> CHANNEL_PAYMENTS
            "agent", "orders", "whatsapp", "store_order" -> CHANNEL_AGENT
            else -> CHANNEL_GENERAL
        }
    }

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        // Limpiar canal heredado sin configuración explícita de sonido/vibración.
        try {
            if (nm.getNotificationChannel(LEGACY_CHANNEL) != null) {
                nm.deleteNotificationChannel(LEGACY_CHANNEL)
            }
        } catch (_: Exception) {
            // ignorar
        }

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        if (nm.getNotificationChannel(CHANNEL_PAYMENTS) == null) {
            val ch = NotificationChannel(
                CHANNEL_PAYMENTS,
                "Pagos validados y cobros",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alertas emergentes con sonido al instante cuando recibes un Yape, Plin o cobro Kuota."
                setSound(soundUriForKind(context, "payment"), audioAttrs)
                enableVibration(true)
                vibrationPattern = VIBRATE_PAYMENT
                enableLights(true)
                lightColor = KUOTA_BLUE
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setShowBadge(true)
            }
            nm.createNotificationChannel(ch)
        }

        if (nm.getNotificationChannel(CHANNEL_AGENT) == null) {
            val ch = NotificationChannel(
                CHANNEL_AGENT,
                "Pedidos y Agente WhatsApp",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alertas emergentes con sonido para nuevos pedidos de tu tienda y chats del Agente."
                setSound(soundUriForKind(context, "alert"), audioAttrs)
                enableVibration(true)
                vibrationPattern = VIBRATE_ALERT
                enableLights(true)
                lightColor = KUOTA_BLUE
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setShowBadge(true)
            }
            nm.createNotificationChannel(ch)
        }

        if (nm.getNotificationChannel(CHANNEL_GENERAL) == null) {
            val ch = NotificationChannel(
                CHANNEL_GENERAL,
                "Avisos y alertas Kuota",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Notificaciones emergentes con sonido sobre abonos, crédito y seguridad."
                setSound(soundUriForKind(context, "alert"), audioAttrs)
                enableVibration(true)
                vibrationPattern = VIBRATE_ALERT
                enableLights(true)
                lightColor = KUOTA_BLUE
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setShowBadge(true)
            }
            nm.createNotificationChannel(ch)
        }

        if (nm.getNotificationChannel(CHANNEL_SILENT_POPUP) == null) {
            val ch = NotificationChannel(
                CHANNEL_SILENT_POPUP,
                "Alertas emergentes (solo vibración)",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Notificaciones emergentes visibles en pantalla sin tono de audio."
                setSound(null, null)
                enableVibration(true)
                vibrationPattern = VIBRATE_ALERT
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setShowBadge(true)
            }
            nm.createNotificationChannel(ch)
        }
    }

    fun hasPostPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun showHeadsUp(
        context: Context,
        title: String,
        body: String,
        channelKey: String = "general",
        soundKind: String = channelKey,
        playSound: Boolean = true,
        openTab: String? = null,
        saleId: String? = null,
        notifId: String? = null
    ): Boolean {
        if (!hasPostPermission(context)) return false
        return try {
            ensureChannels(context)
            val channelId = resolveChannelId(channelKey, playSound)
            val id = notifSeq.incrementAndGet()
            val launch = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (!openTab.isNullOrBlank()) putExtra("open_tab", openTab)
                if (!saleId.isNullOrBlank()) putExtra("sale_id", saleId)
                if (!notifId.isNullOrBlank()) putExtra("notif_id", notifId)
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                id,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val soundUri = if (playSound) soundUriForKind(context, soundKind) else null
            val vib = if (channelId == CHANNEL_PAYMENTS) VIBRATE_PAYMENT else VIBRATE_ALERT

            val builder = NotificationCompat.Builder(context, channelId)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setColor(KUOTA_BLUE)
                .setVibrate(vib)
                .setDefaults(NotificationCompat.DEFAULT_LIGHTS)
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .setContentIntent(pendingIntent)

            if (soundUri != null) {
                builder.setSound(soundUri)
            }

            NotificationManagerCompat.from(context).notify(id, builder.build())
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Reproduce un timbre nativo de Kuota respetando el modo silencio del teléfono.
     * Garantiza sonido incluso si el AudioContext del WebView está suspendido.
     */
    fun playNativeSound(context: Context, kind: String = "alert") {
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            if (am != null && am.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
                return
            }
            val resId = when (kind.lowercase()) {
                "payment", "payments", "pos", "pos_paid", "payment_validated" -> R.raw.kuota_payment_chime
                "warning", "error", "alert_warn" -> R.raw.kuota_warning_tone
                else -> R.raw.kuota_alert_chime
            }
            val player = MediaPlayer()
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            player.setAudioAttributes(attrs)
            val afd = context.resources.openRawResourceFd(resId)
            if (afd == null) {
                player.release()
                return
            }
            afd.use {
                player.setDataSource(it.fileDescriptor, it.startOffset, it.length)
            }
            player.setOnCompletionListener { mp ->
                try {
                    mp.release()
                } catch (_: Exception) {
                }
            }
            player.setOnErrorListener { mp, _, _ ->
                try {
                    mp.release()
                } catch (_: Exception) {
                }
                true
            }
            player.prepare()
            player.start()
        } catch (_: Exception) {
            // Fallback al tono de notificación por defecto del sistema si MediaPlayer falla.
            try {
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                RingtoneManager.getRingtone(context.applicationContext, uri)?.play()
            } catch (_: Exception) {
            }
        }
    }
}
