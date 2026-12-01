# Guía de Compilación y Publicación iOS — Kuota App v3.0

El proyecto iOS nativo vive en `frontend/ios/App/App.xcodeproj` (Capacitor 8 + Swift Package Manager, sin CocoaPods) con Bundle ID `pe.kuota.app`, versión `3.0.0` (`CURRENT_PROJECT_VERSION = 8`).

## 1. Plugins nativos iOS incluidos

Todos los puentes nativos usados por la app React ya tienen su implementación Swift registrada en `KuotaBridgeViewController.swift`:

| Plugin JS | Implementación iOS | Capacidad nativa |
| :--- | :--- | :--- |
| `KuotaVault` | `KuotaVaultPlugin.swift` | iOS Keychain (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`, sin respaldo en iCloud) |
| `KuotaBiometric` | `KuotaBiometricPlugin.swift` | Face ID / Touch ID (`LocalAuthentication`) + firma EC P-256 (`CryptoKit`) + detección de cambio biométrico |
| `KuotaSecure` | `KuotaSecurityPlugins.swift` | Blur de privacidad automático al pasar al App Switcher en pantallas sensibles |
| `KuotaFiles` | `KuotaSecurityPlugins.swift` | Hoja nativa `UIActivityViewController` para exportar CSV y boletas |
| `KuotaIntegrity` | `KuotaSecurityPlugins.swift` | Detección de Jailbreak, escape de sandbox y simulador |
| `KuotaNotifications` | `KuotaSecurityPlugins.swift` | Respuesta controlada `{ granted: false, unsupported: true }` (iOS no permite leer notificaciones de apps de terceros por política de Apple) |

> **Nota sobre Validador Yape/Plin en iOS:** Apple restringe el acceso a notificaciones de otras aplicaciones (`NotificationListenerService` es exclusivo de Android). En iOS, los comercios operan al 100% con **Kuota Payments (1% + IGV)**, **Agente WhatsApp**, **Tienda Agentic Commerce**, **BNPL diario 0%**, **Cashback 2.5%**, **Crédito por niveles**, **Red de Proveedores** y **App Comprador (U6–U8)**.

## 2. Compilar en macOS / Xcode (TestFlight y App Store)

Requisitos en Mac: **macOS 15+**, **Xcode 16+**, **Node.js 22+**, cuenta de **Apple Developer Program**.

```bash
# 1. Instalar dependencias y sincronizar bundle web en iOS
cd frontend
npm ci
npm run build:ios

# 2. Abrir el proyecto en Xcode
npx cap open ios
```

Dentro de Xcode:
1. Selecciona el target **App** → **Signing & Capabilities**.
2. Marca **Automatically manage signing** y elige tu **Team** de Apple Developer (`pe.kuota.app`).
3. Verifica que **Deployment Target** esté en **iOS 15.0+**.
4. Para generar el `.ipa` de TestFlight / App Store: **Product → Archive → Distribute App → App Store Connect**.

## 3. Verificación automática en GitHub Actions (macOS)

El repositorio incluye [`.github/workflows/ios-build.yml`](../../.github/workflows/ios-build.yml), que compila automáticamente el target iOS en `macos-15` con `xcodebuild` en cada cambio dentro de `frontend/`.
