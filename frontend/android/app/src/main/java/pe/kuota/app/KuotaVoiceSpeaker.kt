package pe.kuota.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import java.util.Locale

/**
 * Motor nativo "Yape Parlante" de Kuota usando TextToSpeech (es-PE).
 * Lee en voz alta el monto, pagador y código de seguridad de 3 dígitos (dígito a dígito)
 * al validar un pago real, respetando siempre el modo silencio del celular y el ajuste del usuario.
 */
object KuotaVoiceSpeaker {

    private const val PREFS = "kuota_voice_prefs"
    private const val KEY_ENABLED = "voice_announce_enabled"
    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var tts: TextToSpeech? = null
    @Volatile
    private var ready: Boolean = false
    private val pendingQueue = ArrayDeque<String>()

    fun isEnabled(ctx: Context): Boolean {
        return ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_ENABLED, true)
    }

    fun setEnabled(ctx: Context, enabled: Boolean) {
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ENABLED, enabled)
            .apply()
    }

    fun formatAmountPhrase(amountCents: Int): String {
        val soles = amountCents / 100
        val centimos = amountCents % 100
        return when {
            soles > 0 && centimos > 0 -> {
                val unit = if (soles == 1) "sol" else "soles"
                val cUnit = if (centimos == 1) "céntimo" else "céntimos"
                "$soles $unit con $centimos $cUnit"
            }
            soles > 0 -> {
                val unit = if (soles == 1) "sol" else "soles"
                "$soles $unit"
            }
            else -> "$centimos céntimos"
        }
    }

    fun buildPaymentPhrase(channel: String, amountCents: Int, payerName: String, securityCode: String): String {
        val verb = when (channel.uppercase(Locale.ROOT)) {
            "YAPE" -> "Te yapearon"
            "PLIN" -> "Te plinearon"
            else -> "Recibiste"
        }
        val amountPart = formatAmountPhrase(amountCents)
        val cleanPayer = payerName.trim().take(36)
        val payerPart = if (cleanPayer.isNotBlank()) " de $cleanPayer" else ""
        val cleanCode = securityCode.filter { it.isDigit() }
        val codePart = if (cleanCode.length in 3..4) {
            ", código ${cleanCode.toCharArray().joinToString(", ")}"
        } else {
            ""
        }
        return "$verb $amountPart$payerPart$codePart."
    }

    fun announcePayment(ctx: Context, channel: String, amountCents: Int, payerName: String, securityCode: String) {
        if (!isEnabled(ctx) || amountCents <= 0) return
        val phrase = buildPaymentPhrase(channel, amountCents, payerName, securityCode)
        speak(ctx, phrase, forceIfDisabled = false)
    }

    fun speak(ctx: Context, phrase: String, forceIfDisabled: Boolean = false) {
        val appCtx = ctx.applicationContext
        if (!forceIfDisabled && !isEnabled(appCtx)) return

        // Respetar siempre modo silencio / solo vibración del celular
        val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (am != null && am.ringerMode != AudioManager.RINGER_MODE_NORMAL) return

        mainHandler.post {
            synchronized(lock) {
                val engine = tts
                if (engine != null && ready) {
                    speakNow(engine, phrase)
                    return@post
                }
                if (pendingQueue.size >= 3) pendingQueue.removeFirst()
                pendingQueue.addLast(phrase)
                if (engine == null) {
                    initEngine(appCtx)
                }
            }
        }
    }

    private fun initEngine(appCtx: Context) {
        try {
            var created: TextToSpeech? = null
            created = TextToSpeech(appCtx) { status ->
                synchronized(lock) {
                    val eng = created ?: tts
                    if (status == TextToSpeech.SUCCESS && eng != null) {
                        val locales = listOf(Locale("es", "PE"), Locale("es", "419"), Locale("es", "ES"), Locale("es"))
                        for (loc in locales) {
                            val res = eng.setLanguage(loc)
                            if (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED) {
                                break
                            }
                        }
                        eng.setSpeechRate(1.02f)
                        eng.setPitch(1.0f)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            eng.setAudioAttributes(
                                AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build()
                            )
                        }
                        ready = true
                        while (pendingQueue.isNotEmpty()) {
                            speakNow(eng, pendingQueue.removeFirst())
                        }
                    } else {
                        pendingQueue.clear()
                        tts = null
                        ready = false
                    }
                }
            }
            tts = created
        } catch (_: Exception) {
            pendingQueue.clear()
            tts = null
            ready = false
        }
    }

    private fun speakNow(engine: TextToSpeech, phrase: String) {
        try {
            val params = Bundle().apply {
                putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_NOTIFICATION)
                putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
            }
            engine.speak(phrase, TextToSpeech.QUEUE_ADD, params, "kuota_tts_${System.currentTimeMillis()}")
        } catch (_: Exception) {
            // Best-effort voice playback
        }
    }
}
