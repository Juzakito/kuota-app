package pe.kuota.app

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    companion object {
        @Volatile
        var isForeground: Boolean = false
        private const val REQ_POST_NOTIFICATIONS = 4011
    }

    private var askedPostNotifications = false

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(KuotaNotificationsPlugin::class.java)
        registerPlugin(KuotaSecurePlugin::class.java)
        registerPlugin(KuotaBiometricPlugin::class.java)
        registerPlugin(KuotaVaultPlugin::class.java)
        registerPlugin(KuotaIntegrityPlugin::class.java)
        registerPlugin(KuotaPlayIntegrityPlugin::class.java)
        registerPlugin(KuotaFilesPlugin::class.java)
        super.onCreate(savedInstanceState)

        // Defensa real contra tapjacking: ignora toques si una ventana superpuesta cubre el WebView.
        bridge?.webView?.filterTouchesWhenObscured = true
        // Android 13+: evita que la miniatura de "apps recientes" muestre datos del comercio.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false)
        }
    }

    // Al pasar a segundo plano se marca la ventana como segura: la miniatura de "apps recientes"
    // sale en negro y no muestra saldos ni datos.
    override fun onPause() {
        isForeground = false
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        super.onPause()
    }

    // Al volver se quita, salvo que la pantalla visible sea sensible (PIN, identidad, perfil): ahí
    // sigue bloqueada la captura. En el resto de pantallas se permiten capturas (p. ej. compartir un cobro).
    override fun onResume() {
        super.onResume()
        isForeground = true
        if (!KuotaSecurePlugin.sensitive) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        // V6 · Android 13+: si el comercio ya activó el Validador, solicitar permiso de notificaciones
        // locales una vez para mostrar alertas con sonido cuando la app esté en segundo plano.
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !askedPostNotifications &&
            NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName) &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askedPostNotifications = true
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_POST_NOTIFICATIONS)
        }
    }
}
