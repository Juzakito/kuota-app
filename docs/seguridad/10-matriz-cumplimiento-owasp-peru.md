# Matriz de Cumplimiento Normativo y Estándares (OWASP + Perú)

**Versión documentada:** Kuota `v4.7.0+`
**Propósito:** Mapear los controles técnicos verificables de Kuota contra estándares internacionales (**OWASP MASVS L2 / ASVS 4.0**) y el marco regulatorio peruano (**Ley 29733**, **BCRP Circular 0026-2026**, **INDECOPI** y controles preventivos **PLAFT / SBS**) para due diligence con pasarelas, bancos y auditores.

---

## 1. Estándar móvil — OWASP MASVS (Nivel L2)

| Dominio MASVS | Requisito clave | Implementación en Kuota | Estado |
| --- | --- | --- | --- |
| **MASVS-STORAGE** | Sin secretos en `localStorage` ni backups del SO | `KuotaVaultPlugin.kt` (Android Keystore AES-256-GCM + rotación atómica + `clearAll`), `allowBackup="false"`, `data_extraction_rules.xml` | **Cumplido** (`APK-04`, `APK-12`) |
| **MASVS-CRYPTO** | Primitivas modernas y llaves no exportables en hardware | AES-256-GCM y ECDSA P-256 (`secp256r1`) en Android Keystore/TEE; `scrypt` asíncrono + pepper en backend | **Cumplido** |
| **MASVS-AUTH** | Biometría ligada criptográficamente (`CryptoObject`) | `KuotaBiometricPlugin.kt` (`BIOMETRIC_STRONG`, `setInvalidatedByBiometricEnrollment(true)`, reto ECDSA verificado en servidor) | **Cumplido** |
| **MASVS-NETWORK** | Solo TLS, sin CAs de usuario y Certificate Pinning | `network_security_config.xml` (6 raíces ISRG/GTS hasta `2027-12-31`, `cleartextTrafficPermitted="false"`, solo CAs sistema) | **Cumplido** (`APK-03/05/09/14/15`) |
| **MASVS-PLATFORM** | Anti-capturas, anti-overlay y WebView endurecido | `FLAG_SECURE`, `setHideOverlayWindows(true)`, sin depuración remota WebView, sin `allowMixedContent` | **Cumplido** (`APK-06/07`) |
| **MASVS-CODE** | Release firmado, no depurable, ofuscado y sin sourcemaps | R8 activo, certificado release, `debuggable` ausente, sin `.map` | **Cumplido** (`APK-01/02/10/13`) |
| **MASVS-RESILIENCE** | Detección de root, emulador, accesibilidad maliciosa y Play Integrity | `KuotaIntegrityPlugin.kt` + `KuotaPlayIntegrityPlugin.kt` + `playIntegrity.ts` (auditoría de degradación + modo `STRICT`) | **Parcial** *(activar `KUOTA_PLAY_INTEGRITY_KEY` al publicar en Play Store)* |

---

## 2. Estándar API y Web — OWASP ASVS 4.0

| Dominio ASVS | Requisito clave | Implementación en Kuota | Estado |
| --- | --- | --- | --- |
| **V2 · Authentication** | Hash lento resistente a GPU, bloqueo de fuerza bruta, anti-enumeración | `scrypt(N=16384)` asíncrono + `KUOTA_PIN_PEPPER`, bloqueo 5 fallos / 5 min, `pinProblem` (`P1-8`), mensajes uniformes (`INFO-02`) | **Cumplido** |
| **V3 · Session Management** | Sesiones cortas, rotación y detección de robo de refresh tokens | Access `ks1` 15 min, sesión única (`BUG-02`), Refresh 90 d con **reuse detection** (revoca toda la familia) | **Cumplido** |
| **V4 · Access Control** | Mínimo privilegio, anti-IDOR, separación de funciones | Tenant scoping estricto, Caja en Vivo sin saldos, RBAC Admin (`SUPER`/`OPS`/`READ`), **Doble Control** (`P1-9`), aislamiento bidireccional Postgres (`kuota_core_rw` + `kuota_payments_rw`) | **Cumplido** |
| **V5 · Input Validation** | Consultas parametrizadas, límites de tamaño, escape HTML | Consultas SQL 100 % parametrizadas (`$1..$n`), JSON `<=128 KB` (`413`), escape en `/pay`, `/t`, `/caja`, `/ops` (`INJ-01..05`) | **Cumplido** |
| **V7 · Error & Logging** | Bitácora íntegra, sin fugas de secretos ni PII | Doble cadena `SHA-256` + `HMAC-SHA256` WORM + redacción `REDACT` + monitor 5xx sin PII (`0045`, 30 d) | **Cumplido** |
| **V13 · API & Webhooks** | Firmas criptográficas, anti-replay e idempotencia | Webhooks HMAC con ventana `<=300 s`, `Idempotency-Key` concurrente (`P1-10`), `rate_limit_buckets` distribuido + purga TTL | **Cumplido** |

---

## 3. Marco regulatorio Perú (BCRP, Ley 29733, INDECOPI y PLAFT)

| Norma / Entidad | Obligación aplicable a Kuota | Evidencia y control implementado | Estado |
| --- | --- | --- | --- |
| **BCRP · Circular 0026-2026** | Plazo máximo legal de liquidación de pagos (`48 horas hábiles`) y transparencia en plazos | Unificado a `"48 h hábiles"` (PR #39) en UI, API (`settlement_sla_note`), legales y docs; liquidación solo por confirmación firmada de 360pay | **Cumplido** |
| **Ley 29733 (LPDP · Datos Personales)** | Consentimiento informado, minimización de PII y derechos **ARCO** (Acceso, Rectificación, Cancelación, Oposición) | `/legal/privacidad`, exportación ARCO autenticada (`/merchants/me/arco-export`, `AUTH-10`), flujo de solicitud de eliminación bloqueando acceso (`DELETION_REQUESTED`/`CLOSED`), monitor 5xx sin PII | **Cumplido** |
| **INDECOPI (Código de Protección al Consumidor)** | Libro de Reclamaciones digital con hoja numerada, copia automática al cliente y plazo máximo de **15 días hábiles** | `/reclamaciones` + `POST /api/v1/complaints`, seguimiento de vencimiento en `/ops`, envío de correos vía Resend (`mail_provider_live: true`) | **Activo** *(verificar dominio propio en Resend para entrega a cualquier correo externo)* |
| **SBS / PLAFT (Prevención de Fraude y Lavado)** | Conoce a tu Cliente (KYC/KYB), monitoreo transaccional, detección de fraccionamiento (pitufeo) y trazabilidad inmutable | Didit KYC (DNI/CE + liveness + anti-suplantación), titularidad RUC 10 y revisión KYB RUC 20, validación CCI, topes `BASIC`/`EXTENDED`, regla `structuring` + 13 reglas antifraude, `audit_log` + `ledger_entries` WORM | **Listo para Go-Live** *(conectar llaves productivas Didit + 360pay + `KUOTA_SANDBOX=0`)* |
| **Continuidad Operativa / DR** | Respaldos periódicos cifrados con pruebas verificadas de recuperación | `db-backup.yml` diario (03:00 Lima), usuario `kuota_backup_ro` sobre TLS, cifrado AES-256-CBC + PBKDF2, retención 30 d y restore drill automático en Postgres 18 (`106` tablas verificadas) | **Cumplido** |
