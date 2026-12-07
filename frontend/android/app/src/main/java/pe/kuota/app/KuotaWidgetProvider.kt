package pe.kuota.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Kuota v5.6 · Widget nativo rediseñado de pantalla de inicio ("Kuota · Ventas de hoy").
 * - Encabezado con insignia Kuota, estado EN VIVO y última actualización (hora Lima).
 * - Total de ventas validadas del día + pill de cantidad de pagos.
 * - Tarjeta glass del último pago con badge de canal (YAPE / PLIN / POS) y pill verde de código de 3 dígitos.
 * - Barra inferior de 3 accesos directos: Mostrador, Cobrar (POS 360 Pay) y Venta rápida.
 */
class KuotaWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (widgetId in appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, widgetId)
        }
    }

    companion object {
        private const val PREFS = "kuota_widget_summary_v1"
        private const val KEY_DAY = "lima_day"
        private const val KEY_TOTAL_CENTS = "today_total_cents"
        private const val KEY_COUNT = "today_count"
        private const val KEY_LAST_LINE = "last_line"
        private const val KEY_LAST_CHANNEL = "last_channel"
        private const val KEY_LAST_CODE = "last_code"
        private const val KEY_UPDATED_AT = "updated_at_hhmm"

        private fun limaToday(): String {
            val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("America/Lima")
            }
            return sdf.format(Date())
        }

        private fun limaHourMin(): String {
            val sdf = SimpleDateFormat("HH:mm", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("America/Lima")
            }
            return sdf.format(Date())
        }

        private fun formatSoles(cents: Int): String {
            val safe = if (cents < 0) 0 else cents
            return String.format(Locale.US, "S/ %.2f", safe / 100.0)
        }

        private fun channelBadge(raw: String): String {
            return when (raw.uppercase(Locale.ROOT)) {
                "YAPE" -> "YAPE"
                "PLIN" -> "PLIN"
                "PAYMENT_LINK", "POS" -> "POS"
                "AGENT_QR", "AGENT_POS", "WHATSAPP" -> "WA"
                "BANK" -> "BANCO"
                else -> "PAGO"
            }
        }

        /** Llamado desde KuotaNotificationService al recibir un Yape/Plin real (incluso con app cerrada). */
        fun recordIncomingPayment(
            context: Context,
            channel: String,
            amountCents: Int,
            payerName: String,
            securityCode: String
        ) {
            if (amountCents <= 0) return
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val today = limaToday()
            val storedDay = prefs.getString(KEY_DAY, "") ?: ""
            val prevTotal = if (storedDay == today) prefs.getInt(KEY_TOTAL_CENTS, 0) else 0
            val prevCount = if (storedDay == today) prefs.getInt(KEY_COUNT, 0) else 0

            val payerShort = payerName.trim().take(20)
            val lastLine = if (payerShort.isNotBlank()) {
                "${formatSoles(amountCents)} · $payerShort"
            } else {
                "${formatSoles(amountCents)} recibido"
            }

            prefs.edit()
                .putString(KEY_DAY, today)
                .putInt(KEY_TOTAL_CENTS, prevTotal + amountCents)
                .putInt(KEY_COUNT, prevCount + 1)
                .putString(KEY_LAST_CHANNEL, channelBadge(channel))
                .putString(KEY_LAST_LINE, lastLine)
                .putString(KEY_LAST_CODE, securityCode.trim().take(6))
                .putString(KEY_UPDATED_AT, limaHourMin())
                .apply()

            refreshAll(context)
        }

        /** Llamado desde el WebView (HomeScreen) cuando llegan datos exactos del servidor. */
        fun saveDashboardSummary(
            context: Context,
            todayTotalCents: Int,
            todayCount: Int,
            lastChannel: String,
            lastAmountCents: Int,
            lastPayer: String,
            lastCode: String
        ) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val today = limaToday()
            val badge = if (lastAmountCents > 0) channelBadge(lastChannel) else "HOY"
            val lastLine = if (lastAmountCents > 0) {
                val payerShort = lastPayer.trim().take(20)
                if (payerShort.isNotBlank()) "${formatSoles(lastAmountCents)} · $payerShort"
                else "${formatSoles(lastAmountCents)} validado"
            } else {
                "Esperando tu próximo pago…"
            }

            prefs.edit()
                .putString(KEY_DAY, today)
                .putInt(KEY_TOTAL_CENTS, todayTotalCents.coerceAtLeast(0))
                .putInt(KEY_COUNT, todayCount.coerceAtLeast(0))
                .putString(KEY_LAST_CHANNEL, badge)
                .putString(KEY_LAST_LINE, lastLine)
                .putString(KEY_LAST_CODE, lastCode.trim().take(6))
                .putString(KEY_UPDATED_AT, limaHourMin())
                .apply()

            refreshAll(context)
        }

        fun refreshAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(context, KuotaWidgetProvider::class.java))
            if (ids == null || ids.isEmpty()) return
            for (id in ids) {
                updateSingleWidget(context, manager, id)
            }
        }

        private fun launchIntent(context: Context, requestCode: Int, openTab: String): PendingIntent {
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val intent = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("open_tab", openTab)
            }
            return PendingIntent.getActivity(context, requestCode, intent, flags)
        }

        private fun updateSingleWidget(context: Context, manager: AppWidgetManager, widgetId: Int) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val today = limaToday()
            val isSameDay = (prefs.getString(KEY_DAY, "") ?: "") == today
            val totalCents = if (isSameDay) prefs.getInt(KEY_TOTAL_CENTS, 0) else 0
            val count = if (isSameDay) prefs.getInt(KEY_COUNT, 0) else 0
            val channelText = if (isSameDay) (prefs.getString(KEY_LAST_CHANNEL, "HOY") ?: "HOY") else "HOY"
            val lastLine = if (isSameDay) {
                prefs.getString(KEY_LAST_LINE, "Esperando pagos validados hoy…") ?: "Esperando pagos validados hoy…"
            } else {
                "Nuevo día · Esperando pagos…"
            }
            val lastCode = if (isSameDay) prefs.getString(KEY_LAST_CODE, "") ?: "" else ""
            val updatedAt = prefs.getString(KEY_UPDATED_AT, "") ?: ""

            val views = RemoteViews(context.packageName, R.layout.widget_kuota_summary)
            views.setTextViewText(R.id.widget_total_amount, formatSoles(totalCents))
            views.setTextViewText(R.id.widget_meta, if (count == 1) "1 pago" else "$count pagos")
            views.setTextViewText(R.id.widget_updated_at, updatedAt)
            views.setTextViewText(R.id.widget_channel_badge, channelText)
            views.setTextViewText(R.id.widget_last_payment, lastLine)

            if (lastCode.isNotBlank()) {
                views.setTextViewText(R.id.widget_code_pill, "Cód. $lastCode")
                views.setViewVisibility(R.id.widget_code_pill, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.widget_code_pill, View.GONE)
            }

            views.setOnClickPendingIntent(R.id.widget_root, launchIntent(context, 701, "inicio"))
            views.setOnClickPendingIntent(R.id.widget_counter_btn, launchIntent(context, 702, "counter"))
            views.setOnClickPendingIntent(R.id.widget_charge_btn, launchIntent(context, 703, "cobros"))
            views.setOnClickPendingIntent(R.id.widget_quick_sale_btn, launchIntent(context, 704, "quick_sale"))

            manager.updateAppWidget(widgetId, views)
        }
    }
}
