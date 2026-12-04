# Runbook de Respuesta a Incidentes (< 5 Minutos) — Kuota

**Versión documentada:** Kuota `v4.7.0+`
**Objetivo:** Contener cualquier incidente de seguridad (fraude activo, compromiso de credenciales, anomalía de pasarela o pérdida de datos) en menos de 5 minutos con comandos verificados y auditables.

---

## 1. Matriz de severidad y tiempos objetivo

| Severidad | Ejemplos | Tiempo de contención | Primera acción |
| --- | --- | --- | --- |
| **SEV-1 (Crítico)** | Fraude masivo, webhook comprometido, fuga de `KUOTA_SESSION_SECRET` / `KUOTA_ADMIN_TOKEN`, ruptura de `audit_log` | **< 5 min** | Apagar `feature_flags` + revocar sesiones + rotar secretos |
| **SEV-2 (Alto)** | Cuenta de comercio secuestrada, ráfaga de card testing, pico sostenido de 5xx | **< 15 min** | Congelar comercio + agregar a `risk_lists (BLACK)` |
| **SEV-3 (Medio)** | Fallo temporal de Resend/OpenWA, fallo en backup nocturno | **< 2 h** | Revisar `/ops`, logs de Railway y re-ejecutar workflow |

---

## 2. Contención inmediata con Doble Control (Cuatro Ojos)

Las acciones críticas requieren **dos operadores distintos** (`X-Admin-Actor` ≠ `X-Admin-Approver`) y el segundo token (`X-Admin-Second-Token` = `KUOTA_ADMIN_SECOND_TOKEN` en Railway):

### A. Apagar un flujo global sin redeploy (Kill-Switch `feature_flags`)
Flags disponibles: `LINK_CREATE`, `PUBLIC_PAY`, `WEBHOOK_PROCESSING` *(al apagar `WEBHOOK_PROCESSING`, el servidor responde `503` para que 360pay reintente después sin perder eventos)*.

```bash
curl -X PUT "https://kuota-app-production.up.railway.app/api/v1/internal/features/LINK_CREATE" \
  -H "Authorization: Bearer $KUOTA_ADMIN_TOKEN" \
  -H "X-Admin-Actor: jose.ops" \
  -H "X-Admin-Second-Token: $KUOTA_ADMIN_SECOND_TOKEN" \
  -H "X-Admin-Approver: aprobador.sec" \
  -H "Content-Type: application/json" \
  -d '{"enabled": false, "reason": "Contención SEV-1 fraude activo"}'
```

### B. Revocar sesiones masivamente o de un comercio específico
```bash
# Un comercio específico (no requiere all:true)
curl -X POST "https://kuota-app-production.up.railway.app/api/v1/internal/sessions/revoke" \
  -H "Authorization: Bearer $KUOTA_ADMIN_TOKEN" \
  -H "X-Admin-Actor: jose.ops" \
  -H "Content-Type: application/json" \
  -d '{"merchant_id": "mer_XXXXXX", "reason": "Cuenta comprometida"}'

# TODAS las sesiones de la plataforma (exige Doble Control)
curl -X POST "https://kuota-app-production.up.railway.app/api/v1/internal/sessions/revoke" \
  -H "Authorization: Bearer $KUOTA_ADMIN_TOKEN" \
  -H "X-Admin-Actor: jose.ops" \
  -H "X-Admin-Second-Token: $KUOTA_ADMIN_SECOND_TOKEN" \
  -H "X-Admin-Approver: aprobador.sec" \
  -H "Content-Type: application/json" \
  -d '{"all": true, "reason": "Rotación de emergencia de sesiones"}'
```

### C. Bloquear comercio, dispositivo o IP en lista negra antifraude
```bash
curl -X POST "https://kuota-app-production.up.railway.app/api/v1/internal/risk/lists" \
  -H "Authorization: Bearer $KUOTA_ADMIN_OPS_TOKEN" \
  -H "X-Admin-Actor: jose.ops" \
  -H "Content-Type: application/json" \
  -d '{"list":"BLACK","kind":"MERCHANT","value":"mer_XXXXXX","reason":"Fraude confirmado"}'
```

---

## 3. Verificación forense de la bitácora inmutable HMAC

```bash
# 1. Verificar integridad completa de SHA-256 + HMAC-SHA256
curl -sS "https://kuota-app-production.up.railway.app/api/v1/internal/audit/verify" \
  -H "Authorization: Bearer $KUOTA_ADMIN_READ_TOKEN"

# 2. Anclar el estado actual en tabla WORM audit_anchors antes de investigar
curl -sS -X POST "https://kuota-app-production.up.railway.app/api/v1/internal/audit/anchor" \
  -H "Authorization: Bearer $KUOTA_ADMIN_TOKEN" \
  -H "X-Admin-Actor: jose.ops" \
  -H "Content-Type: application/json" \
  -d '{"note":"Snapshot pre-investigación incidente"}'
```

---

## 4. Rotación rápida de secretos en Railway

1. Generar nuevo secreto de 256 bits (`openssl rand -base64 36`).
2. Cargar sin exponer en historial (`railway variable set <NOMBRE> --stdin --service kuota-app`).
3. **Impacto por secreto:**
   - `KUOTA_SESSION_SECRET`: invalida todos los access tokens activos (los clientes renuevan vía refresh token o PIN) y cambia la llave de `encryptSecret` (si hay tokens Meta WhatsApp guardados, re-vincularlos) y el HMAC futuro de `audit_log` (anclar antes).
   - `KUOTA_WEBHOOK_SECRET`: coordinar el nuevo `whsec_...` en consola 360 Pay al mismo tiempo.
   - `KUOTA_PIN_PEPPER`: **NO rotar sin plan de migración** — invalida todos los hashes de PIN existentes (obligaría a recuperación de PIN masiva).
   - `KUOTA_ADMIN_TOKEN` / `READ` / `OPS` / `SECOND`: rotación inmediata sin impacto a comercios.
   - `RESEND_API_KEY`: crear nueva key *Sending access* en Resend, cargar en Railway y revocar la anterior.
   - `DATABASE_URL` / `PAYMENTS_DATABASE_URL`: ejecutar `ALTER ROLE kuota_core PASSWORD '...'` o `kuota_payments` y actualizar la variable en Railway.

---

## 5. Restauración de emergencia desde respaldo cifrado (`db-backup.yml`)

1. Descargar el artefacto `kuota-postgres-backup-<run_id>` desde *GitHub Actions → Kuota Postgres Nightly Backup*.
2. Descifrar localmente con `BACKUP_PASSPHRASE`:
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 \
     -in kuota-pg-YYYYMMDD-HHMMSS.dump.enc \
     -out kuota-restore.dump
   ```
3. Restaurar en una base limpia de verificación (o servicio Postgres nuevo en Railway) usando el usuario dueño (`MIGRATE_DATABASE_URL`):
   ```bash
   pg_restore --no-owner --no-acl --clean --if-exists \
     --dbname="$TARGET_POSTGRES_URL" kuota-restore.dump
   ```
4. Verificar conteos (`merchant_profiles`, `payments.payments`, `payments.audit_log`) y correr `GET /api/v1/internal/audit/verify` antes de apuntar tráfico.
