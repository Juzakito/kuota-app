package pe.kuota.app

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class BackgroundAuthConfig(
    val apiBase: String,
    val merchantId: String,
    val merchantToken: String,
    val refreshToken: String,
    val deviceId: String,
    val appVersionCode: String
)

/**
 * Almacén cifrado con AndroidKeyStore (AES-256-GCM) para que WorkManager pueda
 * sincronizar pagos Yape/Plin, rotar su token ante un 401 y consultar alertas
 * indefinidamente con el celular bloqueado.
 */
object KuotaBackgroundAuth {

    private const val PREFS = "kuota_bg_sync_auth"
    private const val KEY_PAYLOAD = "payload_enc"
    private const val KEY_LAST_SYNC_AT = "last_sync_at"
    private const val KEY_LAST_SYNC_COUNT = "last_sync_count"
    private const val KEY_ALIAS = "kuota_bg_sync_aes_key_v1"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private val refreshLock = Any()

    private fun getOrCreateKey(): SecretKey? {
        return try {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
            if (existing != null) return existing
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
            gen.init(spec)
            gen.generateKey()
        } catch (_: Exception) {
            null
        }
    }

    private fun encrypt(plain: String): String? {
        val key = getOrCreateKey() ?: return null
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val iv = cipher.iv
            val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            val combined = ByteArray(iv.size + ct.size)
            System.arraycopy(iv, 0, combined, 0, iv.size)
            System.arraycopy(ct, 0, combined, iv.size, ct.size)
            "gcm:" + Base64.encodeToString(combined, Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    private fun decrypt(stored: String): String? {
        return try {
            // P0-10: Rechazar formatos en texto plano ("plain:") y exigir cifrado AES-GCM en Keystore.
            if (stored.startsWith("gcm:")) {
                val key = getOrCreateKey() ?: return null
                val raw = Base64.decode(stored.removePrefix("gcm:"), Base64.NO_WRAP)
                if (raw.size <= 12) return null
                val iv = raw.copyOfRange(0, 12)
                val ct = raw.copyOfRange(12, raw.size)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
                String(cipher.doFinal(ct), Charsets.UTF_8)
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private val ALLOWED_API_HOSTS = setOf(
        "kuota-studio.vercel.app",
        "kuota.pro",
        "app.kuota.pro",
        "api.kuota.pro"
    )

    // AND-03: validar esquema HTTPS y host en allowlist antes de guardar o enviar credenciales en segundo plano.
    fun isAllowedApiBase(raw: String): Boolean {
        val cleaned = raw.trim().trimEnd('/')
        if (cleaned.isEmpty()) return false
        return try {
            val uri = Uri.parse(cleaned)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (!uri.userInfo.isNullOrEmpty() || !uri.query.isNullOrEmpty() || !uri.fragment.isNullOrEmpty()) {
                return false
            }
            scheme == "https" && host in ALLOWED_API_HOSTS
        } catch (_: Exception) {
            false
        }
    }

    fun save(ctx: Context, cfg: BackgroundAuthConfig) {
        val normalizedBase = cfg.apiBase.trim().trimEnd('/')
        if (!isAllowedApiBase(normalizedBase) || cfg.merchantId.isBlank() || cfg.merchantToken.isBlank()) return
        val json = JSONObject().apply {
            put("apiBase", normalizedBase)
            put("merchantId", cfg.merchantId)
            put("merchantToken", cfg.merchantToken)
            put("refreshToken", cfg.refreshToken)
            put("deviceId", cfg.deviceId)
            put("appVersionCode", cfg.appVersionCode)
        }.toString()
        val encrypted = encrypt(json) ?: return
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PAYLOAD, encrypted)
            .apply()
    }

    fun load(ctx: Context): BackgroundAuthConfig? {
        val raw = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_PAYLOAD, null) ?: return null
        val decoded = decrypt(raw) ?: return null
        return try {
            val obj = JSONObject(decoded)
            val apiBase = obj.optString("apiBase", "")
            val merchantId = obj.optString("merchantId", "")
            val merchantToken = obj.optString("merchantToken", "")
            if (!isAllowedApiBase(apiBase) || merchantId.isBlank() || merchantToken.isBlank()) return null
            BackgroundAuthConfig(
                apiBase = apiBase,
                merchantId = merchantId,
                merchantToken = merchantToken,
                refreshToken = obj.optString("refreshToken", ""),
                deviceId = obj.optString("deviceId", ""),
                appVersionCode = obj.optString("appVersionCode", "28")
            )
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Rota el token de identidad en segundo plano llamando a POST /auth/token/refresh
     * cuando WorkManager recibe HTTP 401 por vencimiento de sesión corta.
     */
    fun refreshSession(ctx: Context, current: BackgroundAuthConfig): BackgroundAuthConfig? {
        if (current.refreshToken.isBlank()) return null
        synchronized(refreshLock) {
            // Releer por si otro worker ya rotó el token justo antes
            val latest = load(ctx)
            if (latest != null && latest.merchantToken != current.merchantToken) {
                return latest
            }
            var conn: HttpURLConnection? = null
            return try {
                val url = URL("${current.apiBase}/auth/token/refresh")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8_000
                    readTimeout = 10_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    if (current.deviceId.isNotBlank()) setRequestProperty("X-Device-Id", current.deviceId)
                    setRequestProperty("X-App-Version-Code", current.appVersionCode)
                }
                val body = JSONObject().put("refresh_token", current.refreshToken).toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                if (conn.responseCode !in 200..299) return null
                val respText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val obj = JSONObject(respText)
                val newIdentity = obj.optString("identity_token", "")
                if (newIdentity.isBlank()) return null
                val newRefresh = obj.optString("refresh_token", "").ifBlank { current.refreshToken }
                val updated = current.copy(merchantToken = newIdentity, refreshToken = newRefresh)
                save(ctx, updated)
                updated
            } catch (_: Exception) {
                null
            } finally {
                conn?.disconnect()
            }
        }
    }

    fun clear(ctx: Context) {
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .apply()
    }

    fun markSyncSuccess(ctx: Context, count: Int) {
        if (count <= 0) return
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val total = prefs.getInt(KEY_LAST_SYNC_COUNT, 0) + count
        prefs.edit()
            .putLong(KEY_LAST_SYNC_AT, System.currentTimeMillis())
            .putInt(KEY_LAST_SYNC_COUNT, total)
            .apply()
    }

    fun getLastSyncStats(ctx: Context): Pair<Long, Int> {
        val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.getLong(KEY_LAST_SYNC_AT, 0L) to prefs.getInt(KEY_LAST_SYNC_COUNT, 0)
    }
}
