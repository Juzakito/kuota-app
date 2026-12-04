# Capa 7 · Observabilidad Segura, Respaldos Cifrados y Verificación Continua (DevSecOps)

**Versión documentada:** Kuota `v4.7.0`
**Propósito:** Detectar incidentes y picos de fallo sin filtrar datos personales (PII), garantizar recuperación verificada ante desastres (DR) con pruebas reales de restauración y bloquear regresiones de seguridad en CI antes de que lleguen a producción.

---

## 1. Monitoreo persistente de errores 5xx sin PII ([errorMonitor.service.ts](../../backend/src/services/errorMonitor.service.ts))

- **Normalización de rutas sin PII:** reemplaza IDs, UUIDs, teléfonos y códigos de pago por `:id` antes de registrar. Nunca almacena cuerpos HTTP, cabeceras, tokens ni datos de clientes.
- **Persistencia en PostgreSQL (`0045_v4_7_server_error_events.sql`):** tabla `public.server_error_events` (`occurred_at`, `method`, `route`, `status`, `request_id`) con purga automática a los **30 días**, sobreviviendo a reinicios y despliegues.
- **Alertas de pico con enfriamiento:** si supera el umbral en la ventana activa, notifica una única vez al webhook `KUOTA_OPS_ALERT_WEBHOOK_URL` respetando cooldown.
- **Exposición protegida:** `GET /api/v1/internal/ops/errors` (exige token admin → `401` sin credenciales) y pestaña **Errores 5xx** en `/ops` mostrando métricas de 24 h / 7 d / 30 d y top rutas afectadas.

---

## 2. Salud profunda, diagnóstico Go-Live y correo transaccional

- **`GET /api/v1/health/deep` ([app.ts](../../backend/src/app.ts)):** verifica latencia real (`SELECT 1`) tanto del pool núcleo (`postgres`) como del pool aislado de pagos (`postgres_payments`), además de la conectividad con `openwa_gateway` — sin exponer topología interna ni secretos.
- **`GET /api/v1/internal/golive-readiness` ([internal.routes.ts](../../backend/src/routes/internal.routes.ts)):** evalúa **16 controles booleanos** (nunca filtra valores de secretos): `sandbox_disabled`, `gateway_360pay_live`, `postgres_live`, `secrets_hardened`, `https_public_origin`, `cors_strict_prod`, `didit_kyc_live`, `play_integrity`, `audit_hmac_valid`, `sunat_ose_live`, `openwa_gateway`, `ops_alerts_webhook`, `payments_db_isolated`, `core_db_isolated`, `dual_control_rbac` y `mail_provider_live`.
- **`GET /api/v1/internal/ops/db-stats`:** tamaño de BD, conexiones activas, top 12 tablas y consultas lentas (`pg_stat_statements`).
- **Correo transaccional ([mailer.ts](../../backend/src/services/mailer.ts)):** activo en producción con **Resend** (`RESEND_API_KEY`, `mail_provider_live: true`) para Libro de Reclamaciones y avisos operativos (soporta fallback/prioridad SMTP vía `KUOTA_SMTP_URL`).

---

## 3. Respaldos nocturnos cifrados + prueba automática de restauración ([db-backup.yml](../../.github/workflows/db-backup.yml))

1. **Programación:** diario a las `08:00 UTC` (`03:00` hora Lima) y bajo demanda (`workflow_dispatch`).
2. **Fallo ruidoso (Fail-Closed):** si falta `PROD_DATABASE_URL`, el workflow falla en rojo (cero falsos verdes).
3. **Extracción con mínimo privilegio sobre TLS:** usa `kuota_backup_ro` (`pg_read_all_data` + `default_transaction_read_only = on`) sobre `interchange.proxy.rlwy.net:58571?sslmode=require` ejecutando `pg_dump --format=custom --compress=9 --no-owner --no-acl`.
4. **Cifrado fuerte en reposo:** `openssl enc -aes-256-cbc -pbkdf2 -salt` con `BACKUP_PASSPHRASE` (256 bits) antes de subir el artefacto (retención de **30 días**).
5. **Simulacro automático de restauración (`restore-verify`):** en cada corrida, un segundo job levanta un contenedor limpio `postgres:18-alpine`, descifra el dump, ejecuta `pg_restore` y verifica conteo mínimo de tablas y lectura de `public.merchant_profiles` y `payments.audit_log`.
   - **Última corrida verificada (`SUCCESS`):** `106` tablas · `7` comercios · `523` eventos de bitácora restaurados sin pérdida.

---

## 4. Puertas de seguridad automatizadas (DevSecOps / CI)

| Suite / Herramienta | Qué verifica | Resultado actual (`v4.7.0`) |
| --- | --- | --- |
| **Backend Tests (`npm test`)** | 15 archivos, 39 suites: roles Postgres (`kuota_core_rw` + `kuota_payments_rw`), `scrypt` asíncrono, purga TTL, HMAC audit, biometría, antifraude, idempotencia, webhooks, ARCO, 5xx | **158/158 pass** |
| **Pentest API (`security-tests/pentest.mjs`)** | 30 controles OWASP/fintech (`AUTH`, `HOOK`, `INJ`, `HDR`, `CAJA`, `SEO`, `INFO`, `SBX`) | **30/30 en CI** · **29/30 en prod** (solo `SBX-01` por sandbox beta) |
| **Auditoría APK (`security-tests/apk-audit.mjs`)** | 15 controles binarios (firma release, no debuggable, sin secretos, HTTPS/pinning, R8, Keystore, sin sourcemaps) | **15/15 superados, 0 hallazgos** |
| **Frontend Lint & Tests** | `oxlint --deny-warnings`, `vitest`, build Vite + Capacitor sync Android/iOS | **0 warnings, 12/12 pass, iOS Build GREEN** |
| **Dependabot & `npm audit`** | Vulnerabilidades en dependencias backend, frontend y Gradle | **0 alertas abiertas, 0 vulns** |
