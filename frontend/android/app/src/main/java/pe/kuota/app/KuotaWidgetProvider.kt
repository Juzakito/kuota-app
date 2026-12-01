package pe.kuota.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Kuota v3.8 · Widget nativo de pantalla de inicio ("Kuota · Ventas de hoy").
 * Muestra ventas validadas del día, cantidad de pagos, último Yape/Plin (con código de 3 dígitos)
 * y acceso directo de 1 toque al Modo Mostrador Antifraude.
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

            val labelCh = when (channel.uppercase(Locale.ROOT)) {
                "PLIN" -> "Plin"
                "YAPE" -> "Yape"
                else -> "Pago"
            }
            val payerShort = payerName.trim().take(22)
            val lastLine = if (payerShort.isNotBlank()) {
                "Último: $labelCh ${formatSoles(amountCents)} · $payerShort"
            } else {
                "Último: $labelCh ${formatSoles(amountCents)}"
            }

            prefs.edit()
                .putString(KEY_DAY, today)
                .putInt(KEY_TOTAL_CENTS, prevTotal + amountCents)
                .putInt(KEY_COUNT, prevCount + 1)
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
            val lastLine = if (lastAmountCents > 0) {
                val labelCh = when (lastChannel.uppercase(Locale.ROOT)) {
                    "PLIN" -> "Plin"
                    "YAPE" -> "Yape"
                    else -> "Pago"
                }
                val payerShort = lastPayer.trim().take(22)
                if (payerShort.isNotBlank()) "Último: $labelCh ${formatSoles(lastAmountCents)} · $payerShort"
                else "Último: $labelCh ${formatSoles(lastAmountCents)}"
            } else {
                "Esperando tu próximo pago de hoy…"
            }

            prefs.edit()
                .putString(KEY_DAY, today)
                .putInt(KEY_TOTAL_CENTS, todayTotalCents.coerceAtLeast(0))
                .putInt(KEY_COUNT, todayCount.coerceAtLeast(0))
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

        private fun updateSingleWidget(context: Context, manager: AppWidgetManager, widgetId: Int) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val today = limaToday()
            val isSameDay = (prefs.getString(KEY_DAY, "") ?: "") == today
            val totalCents = if (isSameDay) prefs.getInt(KEY_TOTAL_CENTS, 0) else 0
            val count = if (isSameDay) prefs.getInt(KEY_COUNT, 0) else 0
            val lastLine = if (isSameDay) {
                prefs.getString(KEY_LAST_LINE, "Esperando pagos validados hoy…") ?: "Esperando pagos validados hoy…"
            } else {
                "Nuevo día · Esperando pagos…"
            }
            val lastCode = if (isSameDay) prefs.getString(KEY_LAST_CODE, "") ?: "" else ""
            val updatedAt = prefs.getString(KEY_UPDATED_AT, "") ?: ""

            val views = RemoteViews(context.packageName, R.layout.widget_kuota_summary)
            views.setTextViewText(R.id.widget_total_amount, formatSoles(totalCents))
            val countLabel = if (count == 1) "1 pago hoy" else "$count pagos hoy"
            val metaText = if (updatedAt.isNotBlank()) "$countLabel · $updatedAt" else countLabel
            views.setTextViewText(R.id.widget_meta, metaText)
            val fullLast = if (lastCode.isNotBlank()) "$lastLine · Cód. $lastCode" else lastLine
            views.setTextViewText(R.id.widget_last_payment, fullLast)

            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

            val openHome = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("open_tab", "inicio")
            }
            views.setOnClickPendingIntent(
                R.id.widget_root,
                PendingIntent.getActivity(context, 701, openHome, flags)
            )

            val openCounter = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("open_tab", "counter")
            }
            views.setOnClickPendingIntent(
                R.id.widget_counter_btn,
                PendingIntent.getActivity(context, 702, openCounter, flags)
            )

            manager.updateAppWidget(widgetId, views)
        }
    }
}
