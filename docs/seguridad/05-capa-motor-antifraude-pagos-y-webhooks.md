# Capa 5 · Motor Antifraude, Límites Transaccionales e Integridad de Webhooks

**Versión documentada:** Kuota `v4.7.0`
**Propósito:** Bloquear fraude transaccional en tiempo real (card testing, pitufeo/structuring, cuentas mula, ráfagas automatizadas), impedir cobros fuera de tope y asegurar que ningún pago se marque como `PAID` o `SETTLED` sin evidencia criptográfica firmada e idempotente de la pasarela.

---

## 1. Límites transaccionales escalonados ([limits.ts](../../backend/src/security/limits.ts))

En cada cobro rige siempre **el valor más restrictivo** entre cuatro topes simultáneos:

| Nivel / Origen | Máximo por cobro | Máximo diario | Cobros/día | Umbral Step-Up |
| --- | --- | --- | --- | --- |
| **BASIC** (DNI/RUC + teléfono + cuenta) | `S/ 1,000` (`100,000` cént.) | `S/ 3,000` | `50` | `S/ 500` |
| **EXTENDED** (KYC Didit `APPROVED`) | `S/ 5,000` (`500,000` cént.) | `S/ 20,000` | `200` | `S/ 2,000` |
| **Tope de pasarela (360pay)** | `KUOTA_PARTNER_MAX_TX_CENTS` (`S/ 10,000`) | `S/ 50,000` | `500` | — |
| **Límite propio del comercio** (`merchant_limit_settings`) | Configurable por el comercio | Configurable | Configurable | — |
| **Enfriamiento (Cooldown 24 h)** | **25 %** del tope del nivel (`cooldownFactor = 0.25`) | **25 %** | — | Activo tras nuevo equipo o cambio de PIN |

- **Subida de límites diferida:** bajar límites aplica al instante; subirlos queda en `pending_json` y entra en vigor tras **24 horas** (`limitRaiseDelayHours = 24`) con alerta al titular.

---

## 2. Motor Antifraude en Tiempo Real ([risk.ts](../../backend/src/security/risk.ts), [riskRules.ts](../../backend/src/security/riskRules.ts))

Evalúa **14 reglas persistidas en `payments.risk_rules`** (editables sin redeploy vía `PUT /internal/risk/rules/:id` bajo Doble Control) más listas `BLACK` / `GRAY` / `WHITE` por `MERCHANT`, `DEVICE` o `IP`:

| Contexto | Reglas activas | Acción por defecto |
| --- | --- | --- |
| **`ANY`** | `list_black` (lista negra) · `list_gray` (lista gris) | `BLOCK` · `REVIEW` |
| **`LINK_CREATE`** | `link_velocity_block` (>25 links/10m) | `BLOCK` |
| **`LINK_CREATE`** | `link_velocity_review` (>10 links/10m) · `new_merchant_volume` (<7 días y >S/ 1,500/día) · `structuring` (>=3 links/60m al 90% del límite) · `shared_device` (>2 comercios en mismo equipo) | `REVIEW` (cola manual `payments.risk_reviews`, link en `ON_HOLD`) |
| **`LINK_CREATE`** | `high_amount` · `amount_vs_history` (>5× promedio histórico) · `unpaid_spike` (>15 impagos activos) · `night_high_amount` (00:00–05:00 Lima >S/ 200) · `device_cooldown` (>S/ 100 en enfriamiento) | `STEP_UP` (exige PIN + consentimiento) |
| **`PAY_ATTEMPT`** | `card_testing` (>5 fallos en 10m) · `payer_velocity` (>20 intentos en 10m) | `BLOCK` |

- Cada evaluación se registra de forma inmutable en `payments.risk_decisions` (con `reasons_json` y `latency_ms`).
- Si un analista resuelve una revisión como `REJECT` + `FRAUD`, el sistema alimenta la lista gris del dispositivo automáticamente.
- **Interruptores de emergencia (`payments.feature_flags`):** `LINK_CREATE`, `PUBLIC_PAY` y `WEBHOOK_PROCESSING` permiten pausar cualquier flujo sin redeploy (webhooks devuelven `503` para que 360pay reintente sin pérdida de eventos).

---

## 3. Links de cobro firmados ([links.ts](../../backend/src/security/links.ts))

1. **Token opaco de 128 bits** (`22` chars base64url).
2. **MAC corto en URL (`<token>.<mac12>`):** calculado con `HMAC-SHA256(KUOTA_LINK_SIGNING_KEY, "url|token")`; cualquier código inventado se descarta **antes de tocar PostgreSQL** (anti-enumeración).
3. **Firma HMAC de fila (`sig`):** firma `kl1|id|merchant_id|token|amount_cents|fee_cents|net_cents|currency|expires_at`. Si un atacante con acceso a DB alterara el monto, `linkSignatureValid()` falla y el trigger `payment_links_guard` bloquea cualquier `UPDATE` de campos inmutables o cambio de estado tras `PAID`.
4. **Regla de liquidación en producción:** jamás se marca `settled_at` por temporizador; únicamente por evidencia firmada de 360pay (SLA máximo legal: **48 h hábiles**, Circular BCRP 0026-2026).

---

## 4. Integridad criptográfica de Webhooks y Conciliación ([webhook.ts](../../backend/src/security/webhook.ts), [reconciliation.ts](../../backend/src/security/reconciliation.ts))

| Proveedor | Verificación criptográfica | Anti-replay e Idempotencia |
| --- | --- | --- |
| **360 Pay** (`/webhooks/360pay`) | `X-360Pay-Signature: sha256=HMAC(KUOTA_WEBHOOK_SECRET, "<timestamp>.<rawBody>")` + `X-360Pay-Hook-Id` | Ventana `<= 300 s` (`X-360Pay-Timestamp`) + `payments.webhook_events(event_id)` + `payments.payments(gateway_ref UNIQUE)` |
| **Openpay** (`/webhooks/openpay`) | `openpay-event-signature` verificado contra `rawBody` | `payments.openpay_webhook_events(event_id)` (grant asegurado por migración `0046`) |
| **Didit KYC** (`/webhooks/didit`) | HMAC v1/v2 (`x-signature*` + `x-timestamp` sobre `rawBody`) | `public.kyc_webhook_events(event_id)` |
| **Meta WhatsApp / OpenWA** (`/agent/webhooks/*`) | Firma HMAC de webhook (`X-Hub-Signature-256` / `OPENWA_WEBHOOK_SECRET`) + verificación `WHATSAPP_VERIFY_TOKEN` | Deduplicación de `message_id` + tokens Meta cifrados con `AES-256-GCM` en reposo (`encryptSecret`) |

- **Conciliación (`reconciliation.ts`):** compara pagos confirmados, entradas de doble partida en `payments.ledger_entries` y reportes externos de 360pay guardando cada corrida en `payments.reconciliation_runs`.

---

## 5. Estado actual y brechas Go-Live

- **Activo en producción:** 14 reglas antifraude, topes por tier, links firmados HMAC, verificación HMAC en los 4 webhooks (`HOOK-01`, `HOOK-02`, `HOOK-03` **OK** en `pentest.mjs`), conciliación y kill-switches.
- **Pendiente para dinero real:** apagar `KUOTA_SANDBOX=0` (único hallazgo esperado `SBX-01` en `pentest.mjs`) y conectar `KUOTA_360PAY_API_KEY` + `DIDIT_*` + `OPENPAY_*` de producción.
