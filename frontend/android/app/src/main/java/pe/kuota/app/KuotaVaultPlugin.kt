package pe.kuota.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Bóveda de credenciales: guarda los tokens de sesión cifrados con AES-256-GCM. La clave vive en el
 * Android Keystore (no se puede exportar ni leer fuera de esta app) y los datos cifrados en
 * preferencias privadas excluidas del respaldo. Reemplaza al localStorage del WebView para secretos.
 */
@CapacitorPlugin(name = "KuotaVault")
class KuotaVaultPlugin : Plugin() {

    private val defaultAlias = "kuota_vault_key_v1"
    private val aliasMetaKey = "__kuota_vault_active_alias"
    private val prefsName = "kuota_vault"

    private fun prefs() = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    private fun activeAlias(): String = prefs().getString(aliasMetaKey, defaultAlias) ?: defaultAlias

    private fun getOrCreateKey(targetAlias: String): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(targetAlias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(targetAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    private fun encryptWith(plain: String, targetAlias: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(targetAlias))
        val iv = cipher.iv
        val data = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP)
    }

    private fun decryptWith(stored: String, targetAlias: String): String? = try {
        val parts = stored.split(":")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(targetAlias), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
        String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
    } catch (e: Exception) {
        null // dato dañado o clave rotada: se trata como ausente (la app pide iniciar sesión)
    }

    @Synchronized
    @PluginMethod
    fun get(call: PluginCall) {
        val keys = call.getArray("keys")?.toList<String>() ?: emptyList()
        val values = JSObject()
        val p = prefs()
        val alias = activeAlias()
        for (k in keys) {
            if (k == aliasMetaKey) continue
            val v = p.getString(k, null)?.let { decryptWith(it, alias) }
            if (v != null) values.put(k, v)
        }
        call.resolve(JSObject().put("values", values))
    }

    @Synchronized
    @PluginMethod
    fun set(call: PluginCall) {
        val k = call.getString("key")
        val v = call.getString("value")
        if (k.isNullOrEmpty() || k == aliasMetaKey || v == null) {
            call.reject("key y value son obligatorios")
            return
        }
        try {
            prefs().edit().putString(k, encryptWith(v, activeAlias())).apply()
            call.resolve()
        } catch (e: Exception) {
            call.reject("No se pudo guardar en la bóveda", e)
        }
    }

    @Synchronized
    @PluginMethod
    fun remove(call: PluginCall) {
        val k = call.getString("key")
        if (!k.isNullOrEmpty() && k != aliasMetaKey) prefs().edit().remove(k).apply()
        call.resolve()
    }

    /** APK-070: Limpieza completa de secretos cifrados al cerrar sesión. */
    @Synchronized
    @PluginMethod
    fun clearAll(call: PluginCall) {
        val p = prefs()
        val alias = activeAlias()
        p.edit().clear().putString(aliasMetaKey, alias).apply()
        call.resolve(JSObject().put("cleared", true))
    }

    /** APK-070: Rotación real de clave AES-256-GCM en Android Keystore con recifrado atómico. */
    @Synchronized
    @PluginMethod
    fun rotateKey(call: PluginCall) {
        try {
            val p = prefs()
            val oldAlias = activeAlias()
            val currentVer = oldAlias.substringAfterLast("_v", "1").toIntOrNull() ?: 1
            val newAlias = "kuota_vault_key_v${currentVer + 1}"

            val plaintextMap = mutableMapOf<String, String>()
            for ((k, raw) in p.all) {
                if (k == aliasMetaKey || raw !is String) continue
                val dec = decryptWith(raw, oldAlias)
                if (dec != null) plaintextMap[k] = dec
            }

            // Generar nueva llave y recifrar todas las entradas
            getOrCreateKey(newAlias)
            val editor = p.edit()
            for ((k, plain) in plaintextMap) {
                editor.putString(k, encryptWith(plain, newAlias))
            }
            editor.putString(aliasMetaKey, newAlias)
            if (!editor.commit()) {
                throw IllegalStateException("No se pudo persistir el recifrado de la bóveda")
            }

            // Eliminar clave anterior del Keystore solo después de confirmar escritura síncrona
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (ks.containsAlias(oldAlias)) {
                ks.deleteEntry(oldAlias)
            }

            call.resolve(
                JSObject()
                    .put("rotated", true)
                    .put("alias", newAlias)
                    .put("reencrypted", plaintextMap.size)
            )
        } catch (e: Exception) {
            call.reject("No se pudo rotar la clave de la bóveda", e)
        }
    }
}
