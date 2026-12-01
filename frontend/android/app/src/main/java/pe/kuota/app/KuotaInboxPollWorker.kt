package pe.kuota.app

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Worker periódico en segundo plano (cada 15 min) que consulta alertas no leídas del servidor
 * (pedidos nuevos en tienda /t/:slug, cobros 360pay, leads del Agente WhatsApp y cierre de caja diario)
 * y emite notificación emergente con sonido Kuota aunque la app esté cerrada.
 */
class KuotaInboxPollWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    companion object {
        private const val UNIQUE_PERIODIC_NAME = "kuota_bg_inbox_poll"
        private const val SEEN_PREFS = "kuota_bg_inbox_seen"
        private const val SEEN_KEY = "ids"
        private const val SEEDED_KEY = "seeded"

        fun ensureScheduled(ctx: Context) {
            try {
                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
                val req = PeriodicWorkRequestBuilder<KuotaInboxPollWorker>(15, TimeUnit.MINUTES)
                    .setConstraints(constraints)
                    .build()
                WorkManager.getInstance(ctx.applicationContext)
                    .enqueueUniquePeriodicWork(UNIQUE_PERIODIC_NAME, ExistingPeriodicWorkPolicy.KEEP, req)
            } catch (_: Exception) {
                // Best-effort
            }
        }

        fun cancel(ctx: Context) {
            try {
                WorkManager.getInstance(ctx.applicationContext).cancelUniqueWork(UNIQUE_PERIODIC_NAME)
                ctx.applicationContext.getSharedPreferences(SEEN_PREFS, Context.MODE_PRIVATE).edit().clear().apply()
            } catch (_: Exception) {
                // Best-effort
            }
        }
    }

    override fun doWork(): Result {
        if (MainActivity.isForeground) return Result.success()
        val auth = KuotaBackgroundAuth.load(applicationContext) ?: return Result.success()
        return pollInbox(auth, allowRefresh = true)
    }

    private fun pollInbox(auth: BackgroundAuthConfig, allowRefresh: Boolean): Result {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("${auth.apiBase}/merchants/me/notifications/inbox?unread=1&limit=6")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8_000
                readTimeout = 10_000
                setRequestProperty("X-Merchant-Id", auth.merchantId)
                setRequestProperty("X-Merchant-Token", auth.merchantToken)
                if (auth.deviceId.isNotBlank()) setRequestProperty("X-Device-Id", auth.deviceId)
                setRequestProperty("X-App-Version-Code", auth.appVersionCode)
            }
            val code = conn.responseCode
            if (code == 401 && allowRefresh) {
                conn.disconnect()
                conn = null
                val refreshed = KuotaBackgroundAuth.refreshSession(applicationContext, auth)
                if (refreshed != null) {
                    return pollInbox(refreshed, allowRefresh = false)
                }
                return Result.success()
            }
            if (code !in 200..299) {
                return if (code == 401 || code == 403) Result.success() else Result.retry()
            }

            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val items = json.optJSONArray("items") ?: JSONArray()

            val prefs = applicationContext.getSharedPreferences(SEEN_PREFS, Context.MODE_PRIVATE)
            val seeded = prefs.getBoolean(SEEDED_KEY, false)
            val seenSet = mutableSetOf<String>()
            val existingArr = try {
                JSONArray(prefs.getString(SEEN_KEY, "[]") ?: "[]")
            } catch (_: Exception) {
                JSONArray()
            }
            for (i in 0 until existingArr.length()) {
                existingArr.optString(i)?.takeIf { it.isNotBlank() }?.let { seenSet.add(it) }
            }

            val freshItems = mutableListOf<JSONObject>()
            for (i in 0 until items.length()) {
                val it = items.optJSONObject(i) ?: continue
                val id = it.optString("id", "")
                if (id.isBlank()) continue
                if (!seenSet.contains(id)) {
                    seenSet.add(id)
                    if (seeded) freshItems.add(it)
                }
            }

            val nextArr = JSONArray()
            seenSet.toList().takeLast(80).forEach { nextArr.put(it) }
            prefs.edit()
                .putString(SEEN_KEY, nextArr.toString())
                .putBoolean(SEEDED_KEY, true)
                .apply()

            // Emitir alertas emergentes solo para eventos nuevos (máx. 2 para no saturar)
            for (it in freshItems.take(2)) {
                val kind = it.optString("kind", "").uppercase()
                // Los Yape/Plin validados ya sonaron instantáneamente en KuotaNotificationService.
                if (kind == "PAYMENT_VALIDATED") continue
                val title = it.optString("title", "Kuota").ifBlank { "Kuota" }
                val nBody = it.optString("body", "").ifBlank { "Tienes una actualización en tu negocio." }
                val channelKey = when {
                    kind.contains("POS") || kind.contains("DAILY_CLOSE") || kind.contains("SETTLEMENT") -> "payments"
                    kind.contains("AGENT") || kind.contains("ORDER") || kind.contains("WHATSAPP") -> "agent"
                    else -> "general"
                }
                val soundKind = if (channelKey == "payments") "payment" else if (kind.contains("ALERT")) "warning" else "alert"
                val openTab = if (channelKey == "agent") "agente" else "ventas"
                KuotaAlertChannels.showHeadsUp(
                    context = applicationContext,
                    title = title,
                    body = nBody,
                    channelKey = channelKey,
                    soundKind = soundKind,
                    playSound = true,
                    openTab = openTab,
                    notifId = it.optString("id", "")
                )
            }
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        } finally {
            conn?.disconnect()
        }
    }
}
