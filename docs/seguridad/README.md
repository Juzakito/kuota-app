# Arquitectura de Seguridad por Capas — Kuota (`v4.7.0`)

Documentación técnica modular de las **7 capas de defensa en profundidad** de Kuota (Android/Capacitor, API Node.js/Express 5, Motor Antifraude/Pagos, PostgreSQL 18.6 y DevSecOps).

---

## Índice de capas

| # | Capa | Documento | Controles clave |
| --- | --- | --- | --- |
| **1** | **Cliente Móvil y Transporte** | [01-capa-cliente-movil-y-transporte.md](./01-capa-cliente-movil-y-transporte.md) | Certificate Pinning SHA-256 (`2027-12-31`), Android Keystore AES-256-GCM (`KuotaVault`), `FLAG_SECURE` + anti-overlay, Biometría EC P-256, anti-root/accesibilidad, Play Integrity, R8 (`apk-audit.mjs` **15/15**) |
| **2** | **Perímetro HTTP y Borde** | [02-capa-perimetro-http-y-borde.md](./02-capa-perimetro-http-y-borde.md) | `trust proxy`, HSTS/CSP/`X-Frame-Options: DENY`, CORS explícito sin `*`, límite `128 KB` (`413`), Rate Limiting distribuido en Postgres (`600 req/min/IP`), `426` versión mínima, `security.txt` |
| **3** | **Identidad, Autenticación y Sesiones** | [03-capa-identidad-autenticacion-y-sesiones.md](./03-capa-identidad-autenticacion-y-sesiones.md) | PIN `scrypt` + `KUOTA_PIN_PEPPER` (`P1-8`), bloqueo atómico (5 fallos / 5 min), sesión única (`15 min`) + Refresh Token con detección de reuso (`90 d`), biometría hardware ECDSA, Step-Up (`120 s`), Cooldown `24 h`, KYC Didit + RUC/CCI |
| **4** | **Autorización, Multi-Tenant y Doble Control** | [04-capa-autorizacion-control-acceso-y-operaciones.md](./04-capa-autorizacion-control-acceso-y-operaciones.md) | Scoping estricto por tenant (`MERCHANT` / `PROVIDER` / `BUYER`), Caja en Vivo revocable sin totales, RBAC interno (`SUPER` / `OPS` / `READ`), **Doble Control** (`X-Admin-Second-Token` + `X-Admin-Approver`), Idempotencia concurrente (`P1-10`) y `pg_advisory_xact_lock` |
| **5** | **Motor Antifraude, Pagos y Webhooks** | [05-capa-motor-antifraude-pagos-y-webhooks.md](./05-capa-motor-antifraude-pagos-y-webhooks.md) | 14 reglas antifraude en vivo (`ALLOW`/`STEP_UP`/`REVIEW`/`BLOCK`), límites por nivel (`BASIC`/`EXTENDED` + cooldown 25%), links firmados HMAC (`<token>.<mac>`), verificación HMAC + anti-replay en 360pay/Openpay/Didit/WhatsApp, conciliación y kill-switches |
| **6** | **Aislamiento de Datos, Criptografía y Bitácora** | [06-capa-aislamiento-datos-criptografia-y-bitacora-inmutable.md](./06-capa-aislamiento-datos-criptografia-y-bitacora-inmutable.md) | Esquemas separados (`public` vs `payments`), usuario dedicado `kuota_payments` (`PAYMENTS_DATABASE_URL`, migración `0046`), triggers WORM (`forbid_change`, `payment_links_guard`), doble cadena **SHA-256 + HMAC-SHA256** (`audit_log` + `audit_anchors`), `AES-256-GCM` en reposo |
| **7** | **Observabilidad, Respaldos y DevSecOps** | [07-capa-observabilidad-respaldos-y-verificacion-continua.md](./07-capa-observabilidad-respaldos-y-verificacion-continua.md) | Monitor 5xx persistente sin PII (`0045`, 30 d), `/health/deep` (2 pools + OpenWA), `/golive-readiness` (16 checks), respaldos nocturnos cifrados AES-256 vía `kuota_backup_ro` + restore drill en Postgres 18, `Kuota CI` (`158/158`) + `pentest.mjs` (`29/30` prod / `30/30` CI) |
| **8** | **Capacidad y Escalamiento (Railway)** | [08-capacidad-y-escalamiento-railway.md](./08-capacidad-y-escalamiento-railway.md) | Métricas reales de CPU/RAM/disco, concurrencia sostenida y picos, `scrypt` asíncrono, purga horaria TTL y hoja de ruta a 10× |
| **9** | **Runbook de Respuesta a Incidentes** | [09-runbook-respuesta-incidentes.md](./09-runbook-respuesta-incidentes.md) | Contención <5 min: kill-switches `feature_flags`, Doble Control, revocación de sesiones, verificación/anclaje `audit_log`, rotación de secretos y restore paso a paso |
| **10** | **Matriz de Cumplimiento (OWASP + Perú)** | [10-matriz-cumplimiento-owasp-peru.md](./10-matriz-cumplimiento-owasp-peru.md) | Mapeo verificable contra OWASP MASVS L2, ASVS 4.0, BCRP Circular 0026-2026, Ley 29733 (ARCO), INDECOPI y PLAFT/SBS |

---

## Mapa lógico de extremo a extremo

```mermaid
flowchart TB
    subgraph C1["Capa 1 · Dispositivo Móvil y Transporte"]
        APP["Kuota APK (R8 · allowBackup=false · FLAG_SECURE)"]
        KS["Android Keystore: AES-256-GCM (Vault) + EC P-256 (Biometría)"]
        PIN["TLS 1.3 + Certificate Pinning SHA-256 (ISRG/GTS)"]
        APP --- KS
        APP --> PIN
    end

    subgraph C2["Capa 2 · Perímetro HTTP y Borde (Express 5)"]
        EDGE["trust proxy · HSTS/CSP/DENY · CORS estricto · Max 128 KB"]
        RL["Rate Limit distribuido (payments.rate_limit_buckets) · Min App Version (426)"]
        EDGE --> RL
    end

    subgraph C3["Capa 3 · Identidad y Sesiones"]
        AUTH["PIN scrypt+Pepper / Biometría ECDSA / X-Merchant-Token"]
        SES["Access ks1 (15m) + Refresh rotatorio (reuse kill) + Step-Up (120s) + KYC Didit"]
        AUTH --> SES
    end

    subgraph C4["Capa 4 · Autorización y Operaciones"]
        AUTHZ["Tenant Scoping · Caja en Vivo sin saldos · RBAC Admin + Doble Control"]
        IDEM["Idempotency-Key (payments.idempotency_keys) + pg_advisory_xact_lock"]
        AUTHZ --> IDEM
    end

    subgraph C5["Capa 5 · Motor Antifraude, Pagos y Webhooks"]
        RISK["14 Reglas Risk Engine + Listas B/G/W + Límites BASIC/EXTENDED/Cooldown 25%"]
        LINK["Links firmados HMAC (<token>.<mac>) + Webhooks HMAC (360pay/Openpay/Didit/WA)"]
        RISK --> LINK
    end

    subgraph C6["Capa 6 · Datos Aislados y Bitácora Inmutable (Postgres 18.6)"]
        CORE["Esquema public (núcleo) · sin acceso a payments"]
        PAY["Esquema payments vía PAYMENTS_DATABASE_URL (kuota_payments_rw)"]
        WORM["Triggers WORM + Ledger doble partida + Audit Log (SHA-256 + HMAC-SHA256)"]
        PAY --- WORM
    end

    subgraph C7["Capa 7 · Observabilidad, Backups y DevSecOps"]
        OBS["Monitor 5xx sin PII (30d) · /health/deep · /golive-readiness · Resend Mail"]
        BKP["Backup nocturno AES-256 (kuota_backup_ro TLS) + Restore Drill Postgres 18"]
        CI["CI 157/157 · pentest 30/30 · apk-audit 15/15 · Dependabot 0"]
    end

    PIN --> EDGE
    RL --> AUTH
    SES --> AUTHZ
    IDEM --> RISK
    LINK --> CORE
    LINK --> PAY
    CORE -. "Solo lectura TLS" .-> BKP
    PAY -. "Solo lectura TLS" .-> BKP
    WORM -. "Verificación /audit/verify" .-> OBS
```

---

## Diagnóstico ejecutivo (`v4.7.0+`) y brechas restantes para dinero real

- **Nivel técnico actual:** **Alto (grado bancario inicial)** — aislamiento **bidireccional** de PostgreSQL (`kuota_core` + `kuota_payments` + `kuota_backup_ro` + migraciones pre-deploy), Certificate Pinning (`2027-12-31`), Android Keystore (`AES-256-GCM` + `EC P-256`), `scrypt` asíncrono + pepper, **Doble Control (Cuatro Ojos)** + roles `READ`/`OPS`/`SUPER` activos en producción, 14 reglas antifraude, purga horaria TTL, bitácora dual `SHA-256` + `HMAC-SHA256` WORM y backups nocturnos cifrados AES-256 con restauración verificada.
- **Brechas externas restantes antes de operar con dinero real (`KUOTA_SANDBOX=0`):**
  1. Desactivar `KUOTA_SANDBOX=0` y conectar credenciales productivas de **360 Pay**, **Didit KYC**, **Openpay** y **Google Play Integrity** (`KUOTA_PLAY_INTEGRITY_KEY` + `KUOTA_PLAY_INTEGRITY_STRICT=1`).
  2. Verificar dominio propio en **Resend** (`KUOTA_MAIL_FROM`) para entregar correos a cualquier cliente externo.
  3. Escalar volumen Postgres (>500 MB) y activar PgBouncer al migrar el workspace de Railway a Pro.
