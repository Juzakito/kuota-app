import Foundation
import Security
import Capacitor

/// Bóveda cifrada en iOS Keychain (kSecAttrAccessibleWhenUnlockedThisDeviceOnly).
/// Equivale a KuotaVaultPlugin.kt (Android Keystore AES-256-GCM).
@objc(KuotaVaultPlugin)
public class KuotaVaultPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuotaVaultPlugin"
    public let jsName = "KuotaVault"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearAll", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rotateKey", returnType: CAPPluginReturnPromise)
    ]

    private let service = "pe.kuota.app.vault"

    @objc func get(_ call: CAPPluginCall) {
        let keys = call.getArray("keys", String.self) ?? []
        var values: [String: String] = [:]
        for key in keys {
            if let val = readKeychain(account: key) {
                values[key] = val
            }
        }
        call.resolve(["values": values])
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty,
              let value = call.getString("value") else {
            call.reject("key and value are required", "INVALID_ARGS")
            return
        }
        if saveKeychain(account: key, value: value) {
            call.resolve()
        } else {
            call.reject("Failed to save secret in iOS Keychain", "KEYCHAIN_ERROR")
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else {
            call.resolve()
            return
        }
        deleteKeychain(account: key)
        call.resolve()
    }

    @objc func clearAll(_ call: CAPPluginCall) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service
        ]
        SecItemDelete(query as CFDictionary)
        call.resolve(["cleared": true])
    }

    @objc func rotateKey(_ call: CAPPluginCall) {
        // iOS Keychain cifra cada item con claves hardware de Secure Enclave; re-guardamos todos los registros activos.
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnAttributes as String: true,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        var reencrypted = 0
        if status == errSecSuccess, let items = result as? [[String: Any]] {
            for item in items {
                if let account = item[kSecAttrAccount as String] as? String,
                   let data = item[kSecValueData as String] as? Data,
                   let value = String(data: data, encoding: .utf8) {
                    if saveKeychain(account: account, value: value) {
                        reencrypted += 1
                    }
                }
            }
        }
        call.resolve([
            "rotated": true,
            "alias": service,
            "reencrypted": reencrypted
        ])
    }

    private func readKeychain(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    private func saveKeychain(account: String, value: String) -> Bool {
        deleteKeychain(account: account)
        guard let data = value.data(using: .utf8) else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    private func deleteKeychain(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }
}
