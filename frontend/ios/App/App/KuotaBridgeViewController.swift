import UIKit
import Capacitor

/// Bridge personalizado de Kuota para iOS (Capacitor 8).
/// Registra los plugins nativos equivalentes a los de Android (Keychain, Face ID/Touch ID,
/// privacidad de pantalla, compartir archivos e integridad de dispositivo).
class KuotaBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(KuotaVaultPlugin())
        bridge?.registerPluginInstance(KuotaBiometricPlugin())
        bridge?.registerPluginInstance(KuotaSecurePlugin())
        bridge?.registerPluginInstance(KuotaFilesPlugin())
        bridge?.registerPluginInstance(KuotaIntegrityPlugin())
        bridge?.registerPluginInstance(KuotaPlayIntegrityPlugin())
        bridge?.registerPluginInstance(KuotaNotificationsPlugin())
    }
}
