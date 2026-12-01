package pe.kuota.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class BackgroundAuthConfig(
    val apiBase: String,
    val merchantId: String,
    val merchantToken: String,
    val deviceId: String,
    val appVersionCode: String
)

/**
 * Almacén cifrado con AndroidKeyStore (AES-256-GCM) para que WorkManager pueda
 * sincronizar pagos Yape/Plin y consultar alertas en segundo plano con el celular bloqueado.
 */
object KuotaBackgroundAuth {

    private const val PREFS = "kuota_bg_sync_auth"
    private const val KEY_PAYLOAD = "payload_enc"
    private const val KEY_LAST_SYNC_AT = "last_sync_at"
    private const val KEY_LAST_SYNC_COUNT = "last_sync_count"
    private const val KEY_ALIAS = "kuota_bg_sync_aes_key_v1"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"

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

    private fun encrypt(plain: String): String {
        val key = getOrCreateKey() ?: return "plain:" + Base64.encodeToString(plain.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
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
            "plain:" + Base64.encodeToString(plain.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        }
    }

    private fun decrypt(stored: String): String? {
        return try {
            if (stored.startsWith("plain:")) {
                String(Base64.decode(stored.removePrefix("plain:"), Base64.NO_WRAP), Charsets.UTF_8)
            } else if (stored.startsWith("gcm:")) {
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

    fun save(ctx: Context, cfg: BackgroundAuthConfig) {
        if (cfg.apiBase.isBlank() || cfg.merchantId.isBlank() || cfg.merchantToken.isBlank()) return
        val json = JSONObject().apply {
            put("apiBase", cfg.apiBase.trimEnd('/'))
            put("merchantId", cfg.merchantId)
            put("merchantToken", cfg.merchantToken)
            put("deviceId", cfg.deviceId)
            put("appVersionCode", cfg.appVersionCode)
        }.toString()
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PAYLOAD, encrypt(json))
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
            if (apiBase.isBlank() || merchantId.isBlank() || merchantToken.isBlank()) return null
            BackgroundAuthConfig(
                apiBase = apiBase,
                merchantId = merchantId,
                merchantToken = merchantToken,
                deviceId = obj.optString("deviceId", ""),
                appVersionCode = obj.optString("appVersionCode", "17")
            )
        } catch (_: Exception) {
            null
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
