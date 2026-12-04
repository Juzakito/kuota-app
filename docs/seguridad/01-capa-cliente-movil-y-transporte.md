# Capa 1 · Dispositivo Móvil, WebView y Transporte (TLS + Pinning)

**Versión documentada:** Kuota `v4.7.0` (`versionCode 28`, `targetSdk 36`)
**Propósito:** Proteger el dispositivo del emprendedor contra interceptación de tráfico (MITM / Wi-Fi hostil / proxies corporativos), robo de tokens locales, capturas de pantalla/tapjacking, ingeniería inversa del APK y dispositivos comprometidos (root, emuladores, servicios de accesibilidad maliciosos).

---

## 1. Amenazas mitigadas

| Amenaza | Control implementado en Kuota | Evidencia en código |
| --- | --- | --- |
| **MITM / certificado falso (MDM o CA de usuario)** | `cleartextTrafficPermitted="false"`, solo CAs del sistema y **Certificate Pinning SHA-256** de 6 raíces (Let's Encrypt ISRG X1/X2/YE/YR + respaldo Google Trust Services GTS R1/R4) con expiración `2027-12-31` sobre `*.up.railway.app` | [network_security_config.xml](../../frontend/android/app/src/main/res/xml/network_security_config.xml) |
| **Robo de tokens en `localStorage` del WebView** | Bóveda nativa `KuotaVault` con cifrado **AES-256-GCM** cuya llave vive exclusivamente en **Android Keystore** (no exportable), limpieza total (`clearAll`) al cerrar sesión y rotación atómica de llaves (`rotateKey`) | [KuotaVaultPlugin.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaVaultPlugin.kt) |
| **Capturas de pantalla, grabación y tapjacking (overlays)** | `KuotaSecure` activa `WindowManager.LayoutParams.FLAG_SECURE` y `setHideOverlayWindows(true)` (API 31+) en pantallas sensibles (PIN, identidad, KYC, perfil) | [KuotaSecurePlugin.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaSecurePlugin.kt) |
| **Clonación de huella / bypass de UI biométrica** | `KuotaBiometric` exige `BIOMETRIC_STRONG` con `CryptoObject` real: par de llaves **EC P-256 (`secp256r1`)** en Android Keystore/TEE (`SHA256withECDSA`), `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG)` y `setInvalidatedByBiometricEnrollment(true)` (se invalida automáticamente si agregan otra huella) | [KuotaBiometricPlugin.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaBiometricPlugin.kt) |
| **Malware bancario (Accesibilidad, root, emuladores)** | `KuotaIntegrity.checkRisk()` detecta servicios de accesibilidad de terceros fuera de lista blanca (TalkBack, OEM, gestores de contraseñas), binarios `su`/`test-keys` y huellas de emulador | [KuotaIntegrityPlugin.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaIntegrityPlugin.kt) |
| **APK reempaquetado / modificado** | Verificación **Google Play Integrity** (`PLAY_RECOGNIZED` + `MEETS_DEVICE_INTEGRITY` + verificación de `nonce` por operación) en backend | [KuotaPlayIntegrityPlugin.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaPlayIntegrityPlugin.kt) · [playIntegrity.ts](../../backend/src/security/playIntegrity.ts) |
| **Extracción por respaldo ADB / depuración** | `android:allowBackup="false"`, `android:debuggable` ausente en release, minificación/ofuscación **R8**, sin source maps y sin depuración remota de WebView | [AndroidManifest.xml](../../frontend/android/app/src/main/AndroidManifest.xml) · [build.gradle](../../frontend/android/app/build.gradle) |
| **Notificaciones falsas de Yape/Plin** | `KuotaNotificationService` aplica lista blanca estricta de paquetes bancarios peruanos oficiales y clasificador `INCOMING` vs `OUTGOING` vs `IGNORED` | [KuotaNotificationService.kt](../../frontend/android/app/src/main/java/pe/kuota/app/KuotaNotificationService.kt) · [paymentNotificationClassifier.ts](../../backend/src/security/paymentNotificationClassifier.ts) |

---

## 2. Flujo lógico de arranque y comunicación móvil

```mermaid
flowchart TD
    A["Inicio de Kuota APK (R8, allowBackup=false)"] --> B["KuotaVault: carga tokens cifrados AES-256-GCM desde Android Keystore"]
    B --> C["KuotaIntegrity: revisa accesibilidad sospechosa, root y emulador"]
    C --> D{"¿Pantalla sensible (PIN/KYC)?"}
    D -- Sí --> E["KuotaSecure: FLAG_SECURE + setHideOverlayWindows(true)"]
    D -- No --> F["Capacitor HTTP nativo"]
    E --> F
    F --> G["TLS 1.2/1.3 + Certificate Pinning SHA-256 (ISRG/GTS, solo CAs sistema)"]
    G -- Pin inválido / proxy MITM --> H["Conexión abortada en cliente"]
    G -- Pin válido --> I["Petición firmada llega a Capa 2 (Perímetro HTTP)"]
```

---

## 3. Verificación automatizada

- **Auditoría de binario (`security-tests/apk-audit.mjs`):** valida **15/15 controles** (`APK-01` a `APK-15`) sobre el APK firmado antes de cada release (`Kuota-v4.7.0.apk`: **15/15 superados, 0 hallazgos**).
- **Forzado de versión mínima (`D6`):** cuando se rota el `pin-set` TLS (antes del `2027-12-31`), la variable `KUOTA_MIN_APP_VERSION_CODE` en backend devuelve `426 APP_UPDATE_REQUIRED` a APKs antiguos con `download_url`.

---

## 4. Estado actual y brechas Go-Live

- **Activo en producción:** Certificate Pinning (`2027-12-31`), Keystore AES-256-GCM + EC P-256, `FLAG_SECURE`, anti-overlay, R8, `allowBackup=false`, APK audit `15/15`.
- **Pendiente para dinero real (`KUOTA_SANDBOX=0`):** configurar `KUOTA_PLAY_INTEGRITY_KEY` (y opcionalmente `KUOTA_PLAY_INTEGRITY_STRICT=1` para modo fail-closed estricto) en Railway tras publicar el APK en Google Play Console. Si Google Integrity falla o falta en modo live no estricto, `credit.routes.ts` ya registra `PLAY_INTEGRITY_DEGRADED` en `payments.audit_log`.
