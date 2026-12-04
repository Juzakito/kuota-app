# Capa 3 · Identidad, Autenticación, PIN, Biometría y Sesiones

**Versión documentada:** Kuota `v4.7.0`
**Propósito:** Garantizar que solo el titular legítimo y su dispositivo verificado accedan a la cuenta, evitando robo de sesión, ataques de diccionario sobre PINs de 6 dígitos, suplantación de identidad (DNI/CE/RUC) y secuestro de cuenta por cambio de dispositivo.

---

## 1. Mecanismos de autenticación

### A. Política y almacenamiento del PIN (`crypto.ts`, `auth.ts`)
- **Validación fuerte (`P1-8` · `pinProblem()`):** exactamente 6 dígitos; rechaza combinaciones obvias (`WEAK_PINS`), secuencias ascendentes/descendentes (`234567`, `765432`), patrones de fecha (`DDMMYY`, `YYYYMM`, `MMYYYY`) y subcadenas de 6 dígitos contenidas en el **DNI** o **celular** del usuario.
- **Derivación criptográfica:** `scrypt(N=16384, r=8, p=1, keylen=32)` **asíncrono** (ejecutado en el threadpool `libuv` sin bloquear el event loop de Node.js) sobre **`HMAC-SHA256(KUOTA_PIN_PEPPER, pin)`** con sal aleatoria de 16 bytes y comparación `crypto.timingSafeEqual`. Sin `KUOTA_PIN_PEPPER` (fuera de la base de datos), un volcado de Postgres no sirve para probar las $10^6$ combinaciones.
- **Segregación:** el hash vive únicamente en `payments.merchant_credentials` (esquema `payments`), nunca en `public.users` ni `public.onboarding_sessions`.
- **Bloqueo atómico (`APK-069`):** incremento atómico en SQL (`failed_attempts = failed_attempts + 1 RETURNING`); al **5.º intento fallido** bloquea por **5 minutos** (`423 PIN_LOCKED`), registra en `payments.audit_log` y dispara alerta de seguridad si proviene de un dispositivo no reconocido (`D2`).

### B. Sesiones cortas, rotación de Refresh Tokens y sesión única (`auth.ts`, `session.routes.ts`)
- **Access Token (`ks1.<base64url>.<hmac>`):** firmado con `HMAC-SHA256(KUOTA_SESSION_SECRET)` ligado a `sid` (sesión), `mid` (comercio) y `did` (dispositivo). TTL por defecto: **15 minutos** (`KUOTA_SESSION_TTL_SEC`), verificado contra estado en `payments.merchant_sessions` (`revoked_at IS NULL`).
- **Token de identidad del dispositivo (`X-Merchant-Token` + `X-Device-Id`):** obligatorio en producción en `/merchants/me` y `/credit` ([merchantContext.ts](../../backend/src/security/merchantContext.ts)); un `X-Merchant-Id` por sí solo nunca otorga acceso (`AUTH-02`).
- **Refresh Tokens con detección de reuso (`payments.refresh_tokens`):** TTL 90 días, almacenados solo como `SHA-256(token)`. Cada renovación rota el token y marca el anterior (`used_at`). Si un atacante reusa un refresh token ya rotado (**reuse detection**), **se revoca toda la familia** inmediatamente y el usuario debe reingresar su PIN.
- **Sesión única activa (`BUG-02`):** iniciar sesión en un dispositivo nuevo revoca sesiones y tokens del equipo anterior.
- **Enfriamiento de seguridad (Cooldown 24 h):** vincular un nuevo dispositivo o cambiar el PIN activa `cooldown_until` por **24 horas**, reduciendo los límites de cobro al **25%** (`cooldownFactor = 0.25`) y exigiendo step-up.

### C. Biometría por hardware (`biometric.routes.ts`, `KuotaBiometricPlugin.kt`)
- **Arquitectura tipo Yape (ECDSA P-256 en Keystore/TEE):** el dispositivo genera un par de llaves `secp256r1` dentro del chip seguro y envía solo la llave pública SPKI al servidor (`payments.biometric_keys`).
- Para autenticar, el servidor emite un reto aleatorio único (`payments.biometric_challenges`), el usuario valida su huella fuerte y el hardware firma el reto con `SHA256withECDSA`; el backend verifica la firma con la llave pública registrada. Ningún PIN ni dato biométrico viaja en texto o sale del chip.

### D. Confirmación reforzada (Step-Up) y congelación de cuenta (`P1-3`)
- **Step-Up (`payments.step_up_grants`):** operaciones sensibles (cobros sobre umbral, cambios de límites, retiro de cashback, cuenta de abono) exigen un grant de un solo uso válido por **120 s**, vinculado a `(session_id, action, sha256(params))` y acompañado de un registro inmutable en `payments.consent_records`.
- **Congelación de emergencia (`P1-3`):** revoca todas las sesiones y refresh tokens, bloquea el PIN y pausa la línea de crédito de inmediato.
- **Recuperación de PIN (`pinRecovery.routes.ts`):** mensajes idénticos para cuenta inexistente y documento incorrecto (anti-enumeración `INFO-02`), bloqueo tras 5 fallos y soporte de verificación con prueba de vida (Didit).

### E. Verificación de identidad (KYC / KYB)
- **Didit KYC (`kyc.service.ts`, `diditGuard.ts`):** verifica documento (DNI o Carnet de Extranjería) + prueba de vida + rostro; valida que el número de documento extraído por Didit coincida con el declarado (bloquea suplantación) y aplica topes de gasto anti-abuso (`DIDIT_PER_MERCHANT_DAILY_CAP=3`, `DIDIT_GLOBAL_DAILY_CAP=100`).
- **Titularidad de RUC (`rucOwnership.ts`):** RUC 10 valida automáticamente que los dígitos 3..10 coincidan con el DNI; RUC 20/15/17 y CE pasan a revisión manual KYB.
- **Cuenta bancaria (`cci.ts`):** valida estructura y dígitos verificadores del CCI de 20 dígitos contra el banco declarado.

---

## 2. Flujo lógico de autenticación y renovación

```mermaid
flowchart TD
    L["Login / Petición protegida"] --> T{"¿Tipo de credencial?"}
    T -- "PIN 6 dígitos" --> P1["checkPin(): bloqueado? -> scrypt(HMAC(pepper, PIN))"]
    P1 -- "Fallo #5" --> LOCK["423 PIN_LOCKED (5 min) + Alerta + Audit"]
    P1 -- OK --> DEV["linkDevice(): nuevo equipo -> Cooldown 24h (límites 25%)"]
    T -- "Biometría EC P-256" --> BIO["Servidor emite reto -> Keystore firma SHA256withECDSA -> Verifica SPKI"]
    BIO -- OK --> DEV
    DEV --> SES["Revoca sesión previa + Emite Access Token (15m) + Refresh Token rotatorio (90d)"]
    T -- "Bearer ks1.*" --> VAL["Verifica HMAC + exp + merchant_sessions.revoked_at IS NULL"]
    VAL -- "Token expirado" --> REF["rotateRefreshToken(): ¿ya usado?"]
    REF -- "Reuso detectado" --> KILL["Revoca TODA la familia (posible robo)"]
    REF -- "Válido" --> NEW["Nuevo par Access + Refresh"]
    VAL -- "Acción crítica" --> SU["Exige Step-Up Grant (120s, ligado a params_hash) + Consent Record"]
```

---

## 3. Verificación automatizada

- **Suites backend:** `hardening.test.ts`, `security.test.ts`, `v3.test.ts` (biometría EC P-256, `P1-8`, `P1-3`, `BUG-01`, `BUG-02`, KYC Didit DNI/CE, recuperación PIN).
- **Pentest (`security-tests/pentest.mjs`):** `AUTH-01`..`AUTH-11`, `INFO-02`. Todos **OK en producción**.
