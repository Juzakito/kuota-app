package pe.kuota.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.RingtoneManager
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.regex.Pattern

class KuotaNotificationService : NotificationListenerService() {

    companion object {
        const val ACTION_PAYMENT = "pe.kuota.app.PAYMENT_DETECTED"
        const val EXTRA_APP = "app_package"
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        const val EXTRA_AMOUNT_CENTS = "amount_cents"
        const val EXTRA_CHANNEL = "channel"
        const val EXTRA_PAYER_NAME = "payer_name"
        const val EXTRA_OPERATION_REF = "operation_ref"
        const val EXTRA_TIMESTAMP = "device_timestamp"

        private const val PENDING_PREFS = "kuota_notif_pending"
        private const val PENDING_KEY = "items"
        private const val MAX_PENDING = 50
        private const val ALERT_CHANNEL_ID = "kuota_validated_payments"
        private val pendingLock = Any()

        // Lista blanca estricta de billeteras y bancos peruanos (APK-005 / APK-008 Google Play).
        private val PAYMENT_APPS = setOf(
            "com.bcp.innovacxion.yapeapp",
            "pe.com.yape.android",
            "com.yape.android",
            "pe.com.interbank.mobilebanking",
            "pe.bhp.interbank.homebanking",
            "com.bbva.nxt_peru",
            "pe.bbva.homebanking",
            "com.bcp.bank.bcp",
            "pe.com.scotiabank.blpm.android.client",
            "pe.com.scotiabank.banca_movil",
            "com.bbva.lukita",
            "pe.com.billetera.lukita",
            "pe.com.banbif.app",
            "pe.com.cajaarequipa.movil"
        )

        // Detecta monto en soles con o sin separador de miles: "S/ 1,250.00", "S/. 45.50", "PEN 500.00", "150 soles"
        private val AMOUNT_PATTERNS = listOf(
            Pattern.compile("""(?:S/\.?|PEN)\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)""", Pattern.CASE_INSENSITIVE),
            Pattern.compile("""(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*soles""", Pattern.CASE_INSENSITIVE)
        )

        // Extrae nombre del pagador en formatos usuales de Yape/Plin/bancos (APK-004).
        private val PAYER_PATTERNS = listOf(
            Pattern.compile("""^([A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{2,45}?)\s+te\s+(?:yape[oó]|pline[oó]|envi[oó]|pag[oó]|transfiri[oó])""", Pattern.CASE_INSENSITIVE),
            Pattern.compile("""(?:de|por)\s+([A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{2,45}?)(?:\s+por\s+S/|\s+S/|[.!]|$)""", Pattern.CASE_INSENSITIVE)
        )

        // Extrae número de operación o código de referencia (4 a 20 caracteres).
        private val OP_REF_PATTERN = Pattern.compile("""(?:op(?:eraci[oó]n)?|c[oó]d(?:igo)?|nro\.?|n[°º]|ref\.?)\s*[:#.-]?\s*([A-Z0-9-]{4,20})""", Pattern.CASE_INSENSITIVE)

        fun enqueuePending(ctx: Context, item: JSONObject) {
            synchronized(pendingLock) {
                try {
                    val prefs = ctx.applicationContext.getSharedPreferences(PENDING_PREFS, Context.MODE_PRIVATE)
                    val arr = try {
                        JSONArray(prefs.getString(PENDING_KEY, "[]") ?: "[]")
                    } catch (_: Exception) {
                        JSONArray()
                    }
                    val next = JSONArray()
                    val start = if (arr.length() >= MAX_PENDING) arr.length() - (MAX_PENDING - 1) else 0
                    for (i in start until arr.length()) {
                        next.put(arr.get(i))
                    }
                    next.put(item)
                    prefs.edit().putString(PENDING_KEY, next.toString()).apply()
                } catch (_: Exception) {
                    // Best-effort ring buffer; broadcast still fires.
                }
            }
        }

        fun consumePending(ctx: Context): List<JSONObject> {
            synchronized(pendingLock) {
                val prefs = ctx.applicationContext.getSharedPreferences(PENDING_PREFS, Context.MODE_PRIVATE)
                val raw = prefs.getString(PENDING_KEY, null) ?: return emptyList()
                prefs.edit().remove(PENDING_KEY).apply()
                return try {
                    val arr = JSONArray(raw)
                    val out = ArrayList<JSONObject>(arr.length())
                    for (i in 0 until arr.length()) {
                        arr.optJSONObject(i)?.let { out.add(it) }
                    }
                    out
                } catch (_: Exception) {
                    emptyList()
                }
            }
        }

        fun extractAmountCents(text: String): Int {
            for (p in AMOUNT_PATTERNS) {
                val m = p.matcher(text)
                if (m.find()) {
                    val token = m.group(1) ?: continue
                    val normalized = if (token.contains(",") && token.contains(".")) {
                        token.replace(",", "")
                    } else if (Regex("""^\d{1,3}(,\d{3})+$""").matches(token)) {
                        token.replace(",", "")
                    } else {
                        token.replace(",", ".")
                    }
                    val parsed = normalized.toDoubleOrNull() ?: continue
                    if (parsed > 0.0) return Math.round(parsed * 100.0).toInt()
                }
            }
            return 0
        }

        fun extractPayerName(title: String, text: String): String {
            for (candidate in listOf(text, title)) {
                for (p in PAYER_PATTERNS) {
                    val m = p.matcher(candidate.trim())
                    if (m.find()) {
                        val cleaned = m.group(1)?.trim()?.replace(Regex("""\s+"""), " ") ?: ""
                        if (cleaned.length >= 2) return cleaned.take(60)
                    }
                }
            }
            return ""
        }

        fun extractOperationRef(title: String, text: String): String {
            val m = OP_REF_PATTERN.matcher("$title $text")
            return if (m.find()) (m.group(1) ?: "").uppercase() else ""
        }

        fun classifyChannel(pkg: String, title: String, text: String): String {
            val lower = "$pkg $title $text".lowercase()
            return when {
                pkg.contains("yape", ignoreCase = true) || lower.contains("yape") -> "YAPE"
                lower.contains("plin") || pkg.contains("interbank", ignoreCase = true) || pkg.contains("lukita", ignoreCase = true) -> "PLIN"
                else -> "BANK"
            }
        }

        fun isPaymentNotification(title: String, text: String): Boolean {
            val combined = "$title $text".lowercase()
            // Evitar registrar pagos salientes ("enviaste", "yapeaste", "pagaste").
            if (combined.contains("enviaste") || combined.contains("yapeaste") || combined.contains("plineaste") || combined.contains("pagaste")) {
                return false
            }
            return combined.contains("recib") ||
                combined.contains("te envi") ||
                combined.contains("te yape") ||
                combined.contains("te pline") ||
                combined.contains("te pag") ||
                combined.contains("transfer") ||
                combined.contains("abono") ||
                combined.contains("s/")
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val pkg = sbn.packageName ?: return
        if (pkg !in PAYMENT_APPS) return

        val extras = sbn.notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: ""
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString() ?: ""
        val text = when {
            bigText.isNotBlank() && bigText.length >= shortText.length -> bigText
            shortText.isNotBlank() -> shortText
            else -> bigText
        }

        if (!isPaymentNotification(title, text)) return

        val amountCents = extractAmountCents("$title $text")
        if (amountCents <= 0) return

        val channel = classifyChannel(pkg, title, text)
        val payerName = extractPayerName(title, text)
        val opRef = extractOperationRef(title, text)
        val ts = sbn.postTime

        // Persistir en cola local antes del broadcast para no perder pagos recibidos con la app cerrada/bloqueada.
        val pendingItem = JSONObject().apply {
            put("appPackage", pkg)
            put("title", title)
            put("text", text)
            put("amountCents", amountCents)
            put("channel", channel)
            put("payerName", payerName)
            put("operationRef", opRef)
            put("deviceTimestamp", ts)
        }
        enqueuePending(applicationContext, pendingItem)

        val broadcast = Intent(ACTION_PAYMENT).apply {
            setPackage(applicationContext.packageName)
            putExtra(EXTRA_APP, pkg)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_TEXT, text)
            putExtra(EXTRA_AMOUNT_CENTS, amountCents)
            putExtra(EXTRA_CHANNEL, channel)
            putExtra(EXTRA_PAYER_NAME, payerName)
            putExtra(EXTRA_OPERATION_REF, opRef)
            putExtra(EXTRA_TIMESTAMP, ts)
        }
        sendBroadcast(broadcast)

        // V6 · Si la app está en segundo plano o cerrada, emitir notificación nativa Android con sonido.
        if (!MainActivity.isForeground) {
            postValidatedAlert(channel, amountCents, payerName, opRef)
        }
    }

    private fun ensureAlertChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(ALERT_CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            ALERT_CHANNEL_ID,
            "Pagos validados Yape y Plin",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Confirmaciones con sonido cuando recibes un pago real por Yape, Plin o banco."
            enableVibration(true)
        }
        nm.createNotificationChannel(ch)
    }

    private fun postValidatedAlert(channel: String, amountCents: Int, payerName: String, opRef: String) {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        try {
            ensureAlertChannel()
            val verb = when (channel) {
                "YAPE" -> "Te yapearon"
                "PLIN" -> "Te plinearon"
                else -> "Recibiste"
            }
            val soles = String.format(Locale.US, "S/ %.2f", amountCents / 100.0)
            val alertTitle = "$verb $soles · Validado"
            val alertBody = when {
                payerName.isNotBlank() && opRef.isNotBlank() -> "$payerName · Op. $opRef · Toca para ver el detalle."
                payerName.isNotBlank() -> "De $payerName · Toca para ver el detalle."
                else -> "Pago real confirmado por Kuota. Toca para ver el detalle."
            }

            val launch = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("open_tab", "ventas")
            }
            val pendingIntent = PendingIntent.getActivity(
                this,
                (System.currentTimeMillis() and 0x7FFFFFFF).toInt(),
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val notif = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(alertTitle)
                .setContentText(alertBody)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setSound(soundUri)
                .setDefaults(NotificationCompat.DEFAULT_VIBRATE)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            NotificationManagerCompat.from(this).notify(
                (System.currentTimeMillis() and 0x7FFFFFFF).toInt(),
                notif
            )
        } catch (_: SecurityException) {
            // Sin permiso POST_NOTIFICATIONS en tiempo de ejecución
        } catch (_: Exception) {
            // Best-effort; la cola persistente ya guardó el pago para sincronizar al abrir la app.
        }
    }
}
