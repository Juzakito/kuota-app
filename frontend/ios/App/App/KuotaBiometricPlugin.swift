import Foundation
import LocalAuthentication
import Security
import CryptoKit
import UIKit
import Capacitor

/// Biometría nativa iOS (Face ID / Touch ID) + firma EC P-256 respaldada en Keychain.
/// Equivale a KuotaBiometricPlugin.kt en Android.
@objc(KuotaBiometricPlugin)
public class KuotaBiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaBiometricPlugin"
    public let jsName = "KuotaBiometric"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openEnrollment", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "enrollSigningKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "registerSigningKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signChallenge", returnType: CAPPluginReturnPromise)
    ]

    private let bioService = "pe.kuota.app.biometric"
    private let pinAccount = "sealed_pin"
    private let signKeyAccount = "ec_p256_private_raw"
    private let domainStateAccount = "biometry_domain_state"

    @objc func isAvailable(_ call: CAPPluginCall) {
        let avail = evaluateAvailability()
        call.resolve(["available": avail.available, "reason": avail.reason])
    }

    @objc func status(_ call: CAPPluginCall) {
        let avail = evaluateAvailability()
        let hasPin = readSecret(account: pinAccount) != nil
        let hasKey = readSecret(account: signKeyAccount) != nil
        let anyReg = hasPin || hasKey
        let invalidated = anyReg && isBiometryDomainChanged()
        call.resolve([
            "available": avail.available,
            "reason": avail.reason,
            "registered": anyReg && !invalidated,
            "hasSigningKey": hasKey && !invalidated,
            "invalidated": invalidated
        ])
    }

    @objc func openEnrollment(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            call.resolve()
        }
    }

    @objc func register(_ call: CAPPluginCall) {
        guard let pin = call.getString("pin"), pin.count == 6 else {
            call.reject("PIN inválido", "FAILED")
            return
        }
        let reason = call.getString("subtitle") ?? call.getString("title") ?? "Confirma tu identidad para activar Face ID / Touch ID en Kuota"
        evaluateBiometrics(reason: reason) { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let domainState):
                guard let pinData = pin.data(using: .utf8), self.saveSecret(account: self.pinAccount, data: pinData) else {
                    call.reject("No pudimos guardar el registro biométrico.", "FAILED")
                    return
                }
                if let ds = domainState {
                    self.saveSecret(account: self.domainStateAccount, data: ds)
                }
                call.resolve(["registered": true])
            case .failure(let err):
                call.reject(err.message, err.code)
            }
        }
    }

    @objc func getPin(_ call: CAPPluginCall) {
        guard let pinData = readSecret(account: pinAccount),
              let pin = String(data: pinData, encoding: .utf8) else {
            call.reject("Biometría no registrada.", "NOT_REGISTERED")
            return
        }
        if isBiometryDomainChanged() {
            clearSecrets()
            call.reject("Tus datos biométricos cambiaron. Registra tu huella o Face ID nuevamente.", "INVALIDATED")
            return
        }
        let reason = call.getString("subtitle") ?? call.getString("title") ?? "Confirma con Face ID o Touch ID"
        evaluateBiometrics(reason: reason) { result in
            switch result {
            case .success:
                call.resolve(["pin": pin])
            case .failure(let err):
                call.reject(err.message, err.code)
            }
        }
    }

    @objc func authenticate(_ call: CAPPluginCall) {
        guard readSecret(account: pinAccount) != nil else {
            call.reject("Biometría no registrada.", "NOT_REGISTERED")
            return
        }
        if isBiometryDomainChanged() {
            clearSecrets()
            call.reject("Tus datos biométricos cambiaron.", "INVALIDATED")
            return
        }
        let reason = call.getString("subtitle") ?? call.getString("title") ?? "Desbloquear Kuota"
        evaluateBiometrics(reason: reason) { result in
            switch result {
            case .success:
                call.resolve()
            case .failure(let err):
                call.reject(err.message, err.code)
            }
        }
    }

    @objc func disable(_ call: CAPPluginCall) {
        clearSecrets()
        call.resolve()
    }

    /// Arquitectura Yape iOS: valida Face ID/Touch ID, genera par de llaves EC P-256 en Keychain hardware
    /// y devuelve únicamente la llave pública SPKI DER base64 (sin almacenar PIN ni datos biométricos).
    @objc func enrollSigningKey(_ call: CAPPluginCall) {
        let reason = call.getString("subtitle") ?? call.getString("title") ?? "Confirma con Face ID o Touch ID para vincular Kuota"
        evaluateBiometrics(reason: reason) { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let domainState):
                let key = P256.Signing.PrivateKey()
                guard self.saveSecret(account: self.signKeyAccount, data: key.rawRepresentation) else {
                    call.reject("No pudimos guardar la llave criptográfica en Keychain.", "FAILED")
                    return
                }
                if let ds = domainState {
                    self.saveSecret(account: self.domainStateAccount, data: ds)
                }
                call.resolve([
                    "publicKey": key.publicKey.derRepresentation.base64EncodedString(),
                    "enrolled": true,
                    "algorithm": "ECDSA_P256_SHA256"
                ])
            case .failure(let err):
                call.reject(err.message, err.code)
            }
        }
    }

    @objc func registerSigningKey(_ call: CAPPluginCall) {
        let key = P256.Signing.PrivateKey()
        guard saveSecret(account: signKeyAccount, data: key.rawRepresentation) else {
            call.reject("No pudimos guardar la llave criptográfica.", "FAILED")
            return
        }
        // SPKI DER en Base64 (mismo formato que Android KeyPairGenerator EC P-256).
        let spkiBase64 = key.publicKey.derRepresentation.base64EncodedString()
        call.resolve(["publicKey": spkiBase64])
    }

    @objc func signChallenge(_ call: CAPPluginCall) {
        guard let challenge = call.getString("challenge"), !challenge.isEmpty,
              let challengeData = decodeHex(challenge) else {
            call.reject("El desafío criptográfico no es hex válido.", "FAILED")
            return
        }
        guard let rawKey = readSecret(account: signKeyAccount),
              let privKey = try? P256.Signing.PrivateKey(rawRepresentation: rawKey) else {
            call.reject("Llave biométrica no registrada.", "NOT_REGISTERED")
            return
        }
        if isBiometryDomainChanged() {
            clearSecrets()
            call.reject("Biometría invalidada.", "INVALIDATED")
            return
        }
        let reason = call.getString("subtitle") ?? call.getString("title") ?? "Firmar operación segura"
        evaluateBiometrics(reason: reason) { result in
            switch result {
            case .success:
                guard let sig = try? privKey.signature(for: challengeData) else {
                    call.reject("No pudimos firmar el reto.", "FAILED")
                    return
                }
                call.resolve(["signature": sig.derRepresentation.base64EncodedString()])
            case .failure(let err):
                call.reject(err.message, err.code)
            }
        }
    }

    private func decodeHex(_ hex: String) -> Data? {
        let chars = Array(hex)
        guard chars.count % 2 == 0 else { return nil }
        var data = Data(capacity: chars.count / 2)
        var i = 0
        while i < chars.count {
            guard let byte = UInt8(String(chars[i...i + 1]), radix: 16) else { return nil }
            data.append(byte)
            i += 2
        }
        return data
    }

    // MARK: - Helpers

    private struct BioError: Error {
        let code: String
        let message: String
    }

    private func evaluateAvailability() -> (available: Bool, reason: String) {
        let ctx = LAContext()
        var err: NSError?
        if ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) {
            return (true, "OK")
        }
        guard let laErr = err as? LAError else { return (false, "UNSUPPORTED") }
        switch laErr.code {
        case .biometryNotEnrolled:
            return (false, "NONE_ENROLLED")
        case .biometryNotAvailable:
            return (false, "NO_HARDWARE")
        case .biometryLockout:
            return (false, "HW_UNAVAILABLE")
        default:
            return (false, "UNSUPPORTED")
        }
    }

    private func isBiometryDomainChanged() -> Bool {
        guard let saved = readSecret(account: domainStateAccount) else { return false }
        let ctx = LAContext()
        var err: NSError?
        _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        guard let current = ctx.evaluatedPolicyDomainState else { return false }
        return current != saved
    }

    private func evaluateBiometrics(reason: String, completion: @escaping (Result<Data?, BioError>) -> Void) {
        let ctx = LAContext()
        ctx.localizedFallbackTitle = "Usar PIN"
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) else {
            let code = (err as? LAError)?.code == .biometryLockout ? "LOCKOUT" : "FAILED"
            completion(.failure(BioError(code: code, message: err?.localizedDescription ?? "Biometría no disponible.")))
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, evalErr in
            if ok {
                completion(.success(ctx.evaluatedPolicyDomainState))
            } else if let laErr = evalErr as? LAError {
                switch laErr.code {
                case .userCancel, .userFallback, .systemCancel, .appCancel:
                    completion(.failure(BioError(code: "CANCELED", message: "Cancelado por el usuario.")))
                case .biometryLockout:
                    completion(.failure(BioError(code: "LOCKOUT", message: "Biometría bloqueada por demasiados intentos.")))
                default:
                    completion(.failure(BioError(code: "FAILED", message: laErr.localizedDescription)))
                }
            } else {
                completion(.failure(BioError(code: "FAILED", message: "No pudimos verificar tu biometría.")))
            }
        }
    }

    private func readSecret(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: bioService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var out: AnyObject?
        return SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess ? (out as? Data) : nil
    }

    @discardableResult
    private func saveSecret(account: String, data: Data) -> Bool {
        let del: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: bioService,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(del as CFDictionary)
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: bioService,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }

    private func clearSecrets() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: bioService
        ]
        SecItemDelete(query as CFDictionary)
    }
}
