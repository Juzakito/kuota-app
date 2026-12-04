# Capa 6 · Aislamiento de Base de Datos (PostgreSQL), Criptografía y Bitácora Inmutable

**Versión documentada:** Kuota `v4.7.0` (PostgreSQL `18.6` en Railway)
**Propósito:** Aplicar defensa en profundidad dentro de la propia base de datos: aunque una vulnerabilidad comprometiera un pool o un módulo, la segregación de esquemas, los roles de privilegio mínimo y los triggers WORM impiden robar credenciales de pago o alterar el libro contable y la bitácora forense.

---

## 1. Arquitectura de dos esquemas y tres roles en producción

Kuota separa físicamente el dominio operativo (**`public`**) de la zona de dinero (**`payments`**) usando dos pools independientes (`db` y `paymentsDb` en [client.ts](../../backend/src/db/client.ts)) y roles con privilegio mínimo ([0003_roles.sql](../../backend/migrations/0003_roles.sql), [0046_v4_7_role_grants_hardening.sql](../../backend/migrations/0046_v4_7_role_grants_hardening.sql)):

| Rol / Usuario en Postgres | Variable / Uso | Esquemas y tablas permitidos | Bloqueos activos verificados en producción |
| --- | --- | --- | --- |
| **`kuota_core`** *(miembro de `kuota_core_rw`, `NOSUPERUSER`)* | **`DATABASE_URL`** en `kuota-app` (red privada `postgres.railway.internal:5432`, `KUOTA_AUTO_MIGRATE=0`) | `SELECT/INSERT/UPDATE/DELETE` en `public.*` (solo lectura sobre `public.schema_migrations`) | **Denegado en producción (5/5 verificado):** `permission denied` en `payments.payment_links`, `payments.merchant_credentials`, `payments.audit_log`, `payments.didit_session_log` y `DELETE public.schema_migrations`. |
| **`kuota_payments`** *(miembro de `kuota_payments_rw`, `NOSUPERUSER`)* | **`PAYMENTS_DATABASE_URL`** en `kuota-app` (red privada `postgres.railway.internal:5432`) | `SELECT/INSERT` en tablas WORM de `payments`; `SELECT/INSERT/UPDATE` en tablas de estado de `payments` (`openpay_webhook_events`, `didit_session_log` vía `0046`+`0047`) y mínimo indispensable de `public` (`sales`, `score_events`, `cashback_ledger`, `credit_scores(score)`) | **Denegado en producción (4/4 verificado):** sin acceso a `public.complaints`, `public.server_error_events`, `public.credit_purchases`, `public.buyer_profiles`; sin `UPDATE`/`DELETE` en `payments.audit_log` ni `payments.ledger_entries`; `REVOKE CREATE ON SCHEMA public`. |
| **`postgres`** *(dueño, solo pre-deploy)* | **`MIGRATE_DATABASE_URL`** en paso *pre-deploy* (`node dist/db/migrate-cli.js`) | Ejecuta migraciones versionadas antes de arrancar tráfico | No se usa en el runtime HTTP de `kuota-app` (`KUOTA_AUTO_MIGRATE=0`). |
| **`kuota_backup_ro`** | **`PROD_DATABASE_URL`** en GitHub Actions (TLS `?sslmode=require`) | `pg_read_all_data` (`SELECT` global para `pg_dump`) | **`default_transaction_read_only = on`**: cualquier `INSERT`/`UPDATE`/`DELETE` o DDL es rechazado por el motor. |

> **Aislamiento bidireccional completo:** ni el pool núcleo puede tocar el esquema `payments` ni el pool de pagos puede acceder a tablas ajenas del núcleo o alterar registros WORM.

---

## 2. Tablas WORM (Solo Agregado) y Triggers Inmutables ([0002_payments.sql](../../backend/migrations/0002_payments.sql))

Además de carecer de `GRANT UPDATE/DELETE`, PostgreSQL impone triggers a nivel de motor que bloquean incluso al dueño del esquema:
- **`forbid_change()` (`BEFORE UPDATE OR DELETE` y `BEFORE TRUNCATE`):** protege `payments.audit_log`, `payments.payment_events`, `payments.ledger_entries`, `payments.consent_records` y `payments.risk_decisions`.
- **`payment_links_guard()` (`BEFORE UPDATE`):** hace inmutables `merchant_id`, `token`, `amount_cents`, `fee_cents`, `net_cents`, `fee_bps`, `currency`, `expires_at` y `sig`, e impide que un link `PAID` vuelva a otro estado.
- **Invariante contable en esquema:** `CHECK (fee_cents + net_cents = amount_cents)` y doble partida (`DEBIT`/`CREDIT`) en `payments.ledger_entries`.

---

## 3. Bitácora encadenada con doble integridad SHA-256 + HMAC-SHA256 ([audit.ts](../../backend/src/security/audit.ts))

Cada evento crítico (`MERCHANT`, `PAYER`, `GATEWAY`, `ADMIN`, `SYSTEM`) se inserta serializado mediante `pg_advisory_xact_lock('kuota:audit-chain')` y encadena **dos hashes**:
1. **Cadena pública (`hash` / `prev_hash`):** `SHA-256` del registro completo + hash anterior.
2. **Cadena privada (`hmac_hash` / `prev_hmac_hash`):** `HMAC-SHA256(KUOTA_SESSION_SECRET, registro + prev_hmac_hash)` — evita que un atacante que altere la DB recalcule la cadena sin conocer el secreto del servidor.
3. **Anclaje WORM (`P1-6` · `payments.audit_anchors`):** `POST /api/v1/internal/audit/anchor` congela el `seq` y `hmac_hash` de cola para auditoría externa; `GET /api/v1/internal/audit/verify` recorre y valida ambos eslabones de principio a fin.
4. **Redacción automática de secretos:** la lista `REDACT` sustituye por `[redacted]` cualquier campo `pin`, `current_pin`, `new_pin`, `access_token`, `step_up_token`, `token` o `secret` antes de escribir.

---

## 4. Criptografía en reposo, secretos y timeouts defensivos

| Control | Especificación técnica | Archivo |
| --- | --- | --- |
| **Arranque fail-fast de secretos (`P0-9`)** | Exige `>= 32` chars en los 5 secretos (`KUOTA_LINK_SIGNING_KEY`, `KUOTA_WEBHOOK_SECRET`, `KUOTA_SESSION_SECRET`, `KUOTA_PIN_PEPPER`, `KUOTA_ADMIN_TOKEN`) + `HTTPS` en `KUOTA_PAY_BASE_URL` | [config.ts](../../backend/src/security/config.ts) |
| **Cifrado de tokens externos en reposo** | `AES-256-GCM` con IV de 12 bytes, authTag de 16 bytes y prefijo `v1:` (`encryptSecret`/`decryptSecret`) para tokens de Meta WhatsApp por comercio | [crypto.ts](../../backend/src/security/crypto.ts) |
| **Timeouts defensivos del pool PostgreSQL** | `max=10` por pool, `connectionTimeoutMillis=5000`, `idleTimeoutMillis=30000`, `statement_timeout=15000 ms`, `lock_timeout=5000 ms` | [client.ts](../../backend/src/db/client.ts) |
| **Privacidad ARCO (Ley 29733)** | Portabilidad (`/merchants/me/arco-export`) y solicitud de eliminación bajo sesión verificada (`AUTH-10`) | [merchant.routes.ts](../../backend/src/routes/merchant.routes.ts) |

---

## 5. Verificación automatizada

- **Tests:** [platform.test.ts](../../backend/test/platform.test.ts) prueba en vivo los roles `kuota_core_rw` y `kuota_payments_rw` (incluso `openpay_webhook_events` tras `0046`), triggers WORM y `verifyAuditChain()`.
- **Producción verificada:** `GET /api/v1/internal/golive-readiness` reporta `postgres_live: true`, `payments_db_isolated: true` y `audit_hmac_valid: true` (`523` eventos íntegros); `GET /api/v1/health/deep` valida ambos pools (`postgres` + `postgres_payments`).
