package pe.kuota.app

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.os.Build
import android.view.accessibility.AccessibilityManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * Detecta condiciones de riesgo en el dispositivo antes de mostrar el teclado PIN o habilitar POS:
 *  - servicios de accesibilidad de terceros (excluyendo lectores de pantalla, OEM y gestores de contraseñas conocidos)
 *  - señales básicas de root o emulador
 *
 * La protección activa contra superposiciones (tapjacking) se realiza a nivel de ventana con
 * filterTouchesWhenObscured = true y setHideOverlayWindows(true) en API 31+.
 */
@CapacitorPlugin(name = "KuotaIntegrity")
class KuotaIntegrityPlugin : Plugin() {

    private val allowedA11yPrefixes = listOf(
        "com.google.android.marvin.talkback",
        "com.google.android.apps.accessibility",
        "com.google.android.gms",
        "com.android.",
        "com.samsung.",
        "com.miui.",
        "com.xiaomi.",
        "com.huawei.",
        "com.oppo.",
        "com.coloros.",
        "com.motorola.",
        "com.oneplus.",
        "com.x8bit.bitwarden",
        "com.onepassword",
        "com.agilebits.onepassword",
        "com.lastpass",
        "com.dashlane",
        "keepass"
    )

    private fun isDeviceRooted(): Boolean {
        val buildTags = Build.TAGS
        if (buildTags != null && buildTags.contains("test-keys")) return true
        val paths = arrayOf(
            "/system/app/Superuser.apk",
            "/sbin/su",
            "/system/bin/su",
            "/system/xbin/su",
            "/data/local/xbin/su",
            "/data/local/bin/su",
            "/system/sd/xbin/su",
            "/system/bin/failsafe/su",
            "/data/local/su",
            "/su/bin/su"
        )
        return paths.any {
            try {
                File(it).exists()
            } catch (_: Exception) {
                false
            }
        }
    }

    private fun isEmulator(): Boolean {
        val fp = Build.FINGERPRINT ?: ""
        val model = Build.MODEL ?: ""
        val manufacturer = Build.MANUFACTURER ?: ""
        val brand = Build.BRAND ?: ""
        val device = Build.DEVICE ?: ""
        val product = Build.PRODUCT ?: ""
        val hardware = Build.HARDWARE ?: ""
        return fp.startsWith("generic") ||
            fp.startsWith("unknown") ||
            model.contains("google_sdk") ||
            model.contains("Emulator") ||
            model.contains("Android SDK built for x86") ||
            manufacturer.contains("Genymotion") ||
            hardware.contains("goldfish") ||
            hardware.contains("ranchu") ||
            product.contains("sdk_gphone") ||
            product.contains("emulator") ||
            (brand.startsWith("generic") && device.startsWith("generic"))
    }

    @PluginMethod
    fun checkRisk(call: PluginCall) {
        val ctx = context
        val risks = mutableListOf<String>()

        // 1. Servicios de accesibilidad activos de terceros sospechosos.
        try {
            val am = ctx.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
            val activeServices = am?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).orEmpty()
            val suspiciousA11y = activeServices.filter { info ->
                val pkg = info.resolveInfo?.serviceInfo?.packageName ?: return@filter false
                pkg.isNotEmpty() && pkg != ctx.packageName && allowedA11yPrefixes.none { pkg.startsWith(it, ignoreCase = true) }
            }
            if (suspiciousA11y.isNotEmpty()) {
                risks.add("ACCESSIBILITY_SERVICE")
            }
        } catch (_: Exception) {
            // Best-effort
        }

        val rooted = isDeviceRooted()
        val emulator = isEmulator()
        if (rooted) risks.add("ROOTED_DEVICE")
        if (emulator) risks.add("EMULATOR_DEVICE")

        val risksArray = JSArray()
        for (r in risks) risksArray.put(r)

        val result = JSObject()
            .put("safe", risks.isEmpty())
            .put("risky", risks.isNotEmpty())
            .put("rooted", rooted)
            .put("emulator", emulator)
            .put("risks", risksArray)
            .put("risks_csv", risks.joinToString(","))
        call.resolve(result)
    }
}
