package pe.kuota.app

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Worker de Android (WorkManager) que sube pagos Yape/Plin validados directo al backend
 * aunque la app Kuota esté cerrada o el celular bloqueado. Así el Agente WhatsApp concilia
 * y responde "¡Recibimos tu pago!" al instante sin tener que abrir la app.
 */
class KuotaBackgroundSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    companion object {
        private const val UNIQUE_WORK_NAME = "kuota_bg_sales_ingest"

        fun scheduleImmediate(ctx: Context) {
            try {
                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
                val req = OneTimeWorkRequestBuilder<KuotaBackgroundSyncWorker>()
                    .setConstraints(constraints)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(ctx.applicationContext)
                    .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, req)
            } catch (_: Exception) {
                // Best-effort; la cola persistente se drena igual al abrir la app.
            }
        }
    }

    override fun doWork(): Result {
        val auth = KuotaBackgroundAuth.load(applicationContext) ?: return Result.success()
        val pending = KuotaNotificationService.peekPending(applicationContext)
        if (pending.isEmpty()) return Result.success()

        val batch = pending.take(25)
        val eventsArr = JSONArray()
        for (item in batch) {
            val clientId = item.optString("clientId", "")
            val ts = item.optLong("deviceTimestamp", System.currentTimeMillis())
            val ev = JSONObject().apply {
                put("client_id", if (clientId.isNotBlank()) clientId else "bg_${ts}_${item.optInt("amountCents", 0)}")
                put("app_package", item.optString("appPackage", "unknown"))
                put("amount_cents", item.optInt("amountCents", 0))
                put("channel", item.optString("channel", "YAPE"))
                val payer = item.optString("payerName", "")
                if (payer.isNotBlank()) put("payer_name", payer)
                val opRef = item.optString("operationRef", "")
                if (opRef.isNotBlank()) put("operation_ref", opRef)
                val title = item.optString("title", "")
                if (title.isNotBlank()) put("title", title)
                val raw = "$title ${item.optString("text", "")}".trim().take(240)
                if (raw.isNotBlank()) put("raw_text", raw)
                put("device_timestamp", ts)
            }
            eventsArr.put(ev)
        }

        val payload = JSONObject().put("events", eventsArr).toString()
        return sendBatch(auth, payload, allowRefresh = true)
    }

    private fun sendBatch(auth: BackgroundAuthConfig, payload: String, allowRefresh: Boolean): Result {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("${auth.apiBase}/merchants/me/sales/ingest")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 12_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Merchant-Id", auth.merchantId)
                setRequestProperty("X-Merchant-Token", auth.merchantToken)
                if (auth.deviceId.isNotBlank()) setRequestProperty("X-Device-Id", auth.deviceId)
                setRequestProperty("X-App-Version-Code", auth.appVersionCode)
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload) }
            val code = conn.responseCode

            if (code == 401 && allowRefresh) {
                conn.disconnect()
                conn = null
                val refreshed = KuotaBackgroundAuth.refreshSession(applicationContext, auth)
                if (refreshed != null) {
                    return sendBatch(refreshed, payload, allowRefresh = false)
                }
                return Result.failure()
            }

            if (code in 200..299) {
                val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val json = JSONObject(body)
                val results = json.optJSONArray("results") ?: JSONArray()
                val settledIds = mutableSetOf<String>()
                var validatedCount = 0
                var reconciledAgentCount = 0

                for (i in 0 until results.length()) {
                    val r = results.optJSONObject(i) ?: continue
                    val st = r.optString("status", "")
                    val cid = r.optString("client_id", "")
                    if (cid.isNotBlank() && (st == "VALIDATED" || st == "DUPLICATE" || st == "REJECTED")) {
                        settledIds.add(cid)
                    }
                    if (st == "VALIDATED") {
                        validatedCount += 1
                        if (r.optString("reconciled_agent_payment_id", "").isNotBlank()) {
                            reconciledAgentCount += 1
                        }
                    }
                }

                if (settledIds.isNotEmpty()) {
                    KuotaNotificationService.removePendingByIds(applicationContext, settledIds)
                }
                if (validatedCount > 0) {
                    KuotaBackgroundAuth.markSyncSuccess(applicationContext, validatedCount)
                }
                if (reconciledAgentCount > 0 && !MainActivity.isForeground) {
                    KuotaAlertChannels.showHeadsUp(
                        context = applicationContext,
                        title = "Agente WhatsApp · Pago conciliado",
                        body = "Confirmamos el pago al cliente automáticamente por WhatsApp.",
                        channelKey = "agent",
                        soundKind = "alert",
                        playSound = true,
                        openTab = "agente"
                    )
                }

                // Si quedaron más de 25 en cola, volver a programar otro lote
                if (KuotaNotificationService.peekPending(applicationContext).isNotEmpty()) {
                    scheduleImmediate(applicationContext)
                }
                Result.success()
            } else if (code == 401 || code == 403 || code == 426) {
                // Sesión vencida: no reintentar en bucle; se renovará al abrir Kuota.
                Result.failure()
            } else {
                Result.retry()
            }
        } catch (_: Exception) {
            Result.retry()
        } finally {
            conn?.disconnect()
        }
    }
}
