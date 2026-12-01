import Foundation
import UIKit
import Capacitor

// MARK: - KuotaSecure (privacidad de pantalla en App Switcher)
@objc(KuotaSecurePlugin)
public class KuotaSecurePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaSecurePlugin"
    public let jsName = "KuotaSecure"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSecure", returnType: CAPPluginReturnPromise)
    ]

    private var secureEnabled = false
    private var privacyView: UIVisualEffectView?

    override public func load() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleWillResignActive),
            name: UIApplication.willResignActiveNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc func setSecure(_ call: CAPPluginCall) {
        secureEnabled = call.getBool("enabled") ?? false
        if !secureEnabled {
            DispatchQueue.main.async { self.removeOverlay() }
        }
        call.resolve()
    }

    @objc private func handleWillResignActive() {
        guard secureEnabled else { return }
        DispatchQueue.main.async {
            guard self.privacyView == nil,
                  let window = self.bridge?.viewController?.view.window else { return }
            let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
            blur.frame = window.bounds
            blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            window.addSubview(blur)
            self.privacyView = blur
        }
    }

    @objc private func handleDidBecomeActive() {
        DispatchQueue.main.async { self.removeOverlay() }
    }

    private func removeOverlay() {
        privacyView?.removeFromSuperview()
        privacyView = nil
    }
}

// MARK: - KuotaFiles (hoja nativa de compartir CSV y boletas HTML)
@objc(KuotaFilesPlugin)
public class KuotaFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaFilesPlugin"
    public let jsName = "KuotaFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "shareTextFile", returnType: CAPPluginReturnPromise)
    ]

    @objc func shareTextFile(_ call: CAPPluginCall) {
        let rawName = call.getString("filename") ?? "kuota-export.txt"
        let safeName = (rawName as NSString).lastPathComponent
        let content = call.getString("content") ?? ""

        let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        do {
            try content.write(to: tmpUrl, atomically: true, encoding: .utf8)
        } catch {
            call.reject("No pudimos crear el archivo temporal.", "FILE_WRITE_ERROR")
            return
        }

        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("Vista no disponible.", "NO_VIEW")
                return
            }
            let activity = UIActivityViewController(activityItems: [tmpUrl], applicationActivities: nil)
            if let pop = activity.popoverPresentationController {
                pop.sourceView = vc.view
                pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.midY, width: 1, height: 1)
            }
            vc.present(activity, animated: true) {
                call.resolve(["shared": true, "filename": safeName])
            }
        }
    }
}

// MARK: - KuotaIntegrity (detección de jailbreak y simulador)
@objc(KuotaIntegrityPlugin)
public class KuotaIntegrityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaIntegrityPlugin"
    public let jsName = "KuotaIntegrity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkRisk", returnType: CAPPluginReturnPromise)
    ]

    @objc func checkRisk(_ call: CAPPluginCall) {
        var risks: [String] = []
        #if targetEnvironment(simulator)
        let isEmulator = true
        risks.append("SIMULATOR")
        #else
        let isEmulator = false
        #endif

        let jailbreakPaths = [
            "/Applications/Cydia.app",
            "/Library/MobileSubstrate/MobileSubstrate.dylib",
            "/bin/bash",
            "/usr/sbin/sshd",
            "/etc/apt",
            "/private/var/lib/apt/"
        ]
        var isJailbroken = false
        if !isEmulator {
            for p in jailbreakPaths where FileManager.default.fileExists(atPath: p) {
                isJailbroken = true
                risks.append("JAILBREAK_PATH")
                break
            }
            if !isJailbroken {
                let probe = "/private/kuota_jb_probe.txt"
                if (try? "test".write(toFile: probe, atomically: true, encoding: .utf8)) != nil {
                    try? FileManager.default.removeItem(atPath: probe)
                    isJailbroken = true
                    risks.append("SANDBOX_ESCAPE")
                }
            }
        }

        call.resolve([
            "safe": !isJailbroken,
            "risky": isJailbroken,
            "rooted": isJailbroken,
            "emulator": isEmulator,
            "risks": risks
        ])
    }
}

// MARK: - KuotaPlayIntegrity (compatibilidad iOS; App Attest se configura en Apple Developer)
@objc(KuotaPlayIntegrityPlugin)
public class KuotaPlayIntegrityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaPlayIntegrityPlugin"
    public let jsName = "KuotaPlayIntegrity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestToken", returnType: CAPPluginReturnPromise)
    ]

    @objc func requestToken(_ call: CAPPluginCall) {
        call.resolve(["token": ""])
    }
}

// MARK: - KuotaNotifications (iOS no permite leer notificaciones de terceros por política de Apple)
@objc(KuotaNotificationsPlugin)
public class KuotaNotificationsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaNotificationsPlugin"
    public let jsName = "KuotaNotifications"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "drainPending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openBatterySettings", returnType: CAPPluginReturnPromise)
    ]

    @objc func checkPermission(_ call: CAPPluginCall) {
        call.resolve(["granted": false, "unsupported": true])
    }

    @objc func drainPending(_ call: CAPPluginCall) {
        call.resolve(["items": []])
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            call.resolve()
        }
    }

    @objc func openBatterySettings(_ call: CAPPluginCall) {
        call.resolve()
    }
}
