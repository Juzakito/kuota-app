# Guía de Release a Producción y Google Play — Kuota App v5.12.0

Esta guía cubre los pasos exactos para pasar **Kuota App v5.12 (`versionCode 39`)** de modo beta/sandbox a **producción real en Google Play Console**, junto con la operación desde el backoffice interno (`/ops`).

---

## 1. Generar el Android App Bundle (`.aab`) firmado para Google Play

### 1.1 Crear el upload keystore (una sola vez)
Ejecuta en PowerShell dentro de `frontend/android/`:

```powershell
keytool -genkeypair -v -storetype PKCS12 `
  -keystore kuota-upload.jks `
  -alias kuota-upload `
  -keyalg RSA -keysize 4096 -validity 10000
```

> **Importante:** guarda `kuota-upload.jks` y sus contraseñas en un gestor de secretos corporativo (1Password / Google Cloud Secret Manager). **Nunca** lo subas a git (`*.jks`, `*.keystore` y `keystore.properties` están bloqueados en `.gitignore`).

### 1.2 Configurar `frontend/android/keystore.properties`
Copia `frontend/android/keystore.properties.example` a `frontend/android/keystore.properties` y completa los 4 campos reales.

### 1.3 Compilar el `.aab` de producción (con R8/ProGuard)
Desde la raíz del proyecto:

```powershell
npm --prefix frontend run bundle:release
```

El archivo listo para subir a Google Play Console se genera en:
`frontend/android/app/build/outputs/bundle/release/app-release.aab`

Verifica la firma antes de subirlo:
```powershell
jarsigner -verify -verbose -certs frontend\android\app\build\outputs\bundle\release\app-release.aab
```

> Para probar el build ofuscado con R8 en un celular físico antes de publicar, usa `npm --prefix frontend run apk:release` (genera `app-release.apk`).

---

## 2. Declaración de permisos en Google Play Console (`NotificationListenerService`)

Kuota utiliza `BIND_NOTIFICATION_LISTENER_SERVICE` únicamente para el **Validador automático de pagos Yape y Plin**. Google Play exige una declaración clara y un video demostrativo para aprobarlo.

### Texto sugerido para la declaración (español / inglés)
> **Propósito central:** Kuota es una aplicación de validación de cobros y conciliación de ventas para comercios minoristas en Perú. El servicio `NotificationListenerService` se limita estrictamente a una lista blanca cerrada de aplicaciones financieras peruanas (Yape, Plin/Interbank, BCP, BBVA, Scotiabank, Lukita, BanBif y Caja Arequipa) para detectar depósitos entrantes reales y alertar al comercio con sonido, previniendo fraudes por comprobantes falsos.
>
> **Privacidad:** La aplicación ignora y descarta inmediatamente cualquier notificación proveniente de apps de mensajería, redes sociales, correo o sistema. No se leen, almacenan ni transmiten conversaciones personales. El permiso es 100% opt-in en el paso R5 del registro y puede desactivarse en cualquier momento desde *Cuenta › Validador Yape y Plin*.

### Guion de video demostrativo (60 s, requerido por Google Play)
1. **0:00–0:15:** Mostrar pantalla `R5 Activa el validador`, leyendo el aviso de privacidad (*«Solo leemos notificaciones de Yape, Plin y bancos peruanos. Nunca chats privados»*).
2. **0:15–0:30:** Tocar *«Permitir en ajustes de Android»*, activar `Kuota — Detector de pagos` en Ajustes de Android y regresar a la app mostrando el estado activo.
3. **0:30–0:45:** Recibir un Yape o Plin real de S/ 1.00 y mostrar la notificación nativa con sonido (`Te yapearon S/ 1.00 · Validado`) + registro automático en `Inicio (I1)` y `Ventas (V1)`.
4. **0:45–1:00:** Entrar a `Cuenta › Validador Yape y Plin`, mostrar el interruptor para pausar/desactivar y confirmar la alerta roja en `Inicio` cuando el permiso está apagado.

---

## 3. Data Safety y Cumplimiento Legal en Google Play Console

| Campo en Play Console | Valor en Kuota v5.12 |
| --- | --- |
| **Política de Privacidad** | `https://kuota-studio.vercel.app/legal/privacidad` (o `https://app.kuota.pro/legal/privacidad`) |
| **Términos y Condiciones** | `https://kuota-studio.vercel.app/legal/terminos` |
| **URL de eliminación de cuenta (ARCO)** | `https://kuota-studio.vercel.app/legal/eliminar-cuenta` |
| **Libro de Reclamaciones Virtual** | `https://kuota-studio.vercel.app/reclamaciones` |
| **App Links (`assetlinks.json`)** | `https://kuota-studio.vercel.app/.well-known/assetlinks.json` |
| **Cifrado en tránsito** | Sí (HTTPS obligatorio, `usesCleartextTraffic=false`, HSTS) |
| **Almacenamiento local de tokens** | Cifrado con Android Keystore (`KuotaVaultPlugin` + `allowBackup=false`) |
| **Compartición con terceros** | Solo pasarelas/validadores declarados (360pay, OSE SUNAT, Meta WhatsApp, Didit) |

---

## 4. Checklist de variables de producción en Railway (salir de Sandbox)

Cuando tengas las cuentas productivas contratadas, configura estas variables en Railway (`kuota-app` › `production`):

### 4.1 Desactivar Sandbox y activar 360pay real
- Eliminar `KUOTA_SANDBOX` (o fijar `KUOTA_SANDBOX=0`).
- `KUOTA_360PAY_BASE_URL` = URL productiva de 360pay.
- `KUOTA_360PAY_API_KEY` = API key productiva de 360pay.
- `KUOTA_WEBHOOK_SECRET` = secreto HMAC productivo compartido con 360pay (≥ 32 chars).
- `KUOTA_SETTLEMENT_CALENDAR_MODE` = `BUSINESS_HOURS` o `CALENDAR_HOURS` (según contrato 360pay).
- `KUOTA_PAY_BASE_URL` = `https://pagar.kuota.pe/pay` (dominio propio HTTPS).
- `KUOTA_CORS_ORIGINS` = orígenes productivos explícitos (sin `localhost`).

### 4.2 Facturación electrónica OSE/PSE SUNAT (`V7`)
- `NUBEFACT_API_URL` = endpoint API JSON de Nubefact (producción).
- `NUBEFACT_API_TOKEN` = token OSE de producción.

### 4.3 WhatsApp Business Cloud API + Twilio SMS (`A4`, `G1–G8`, `K5–K6`)
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_APP_SECRET` (firma `X-Hub-Signature-256` obligatoria en producción)
- `WHATSAPP_VERIFY_TOKEN`
- Registrar webhook en Meta Developers → `https://<tu-dominio>/api/v1/agent/webhook/whatsapp`
- Respaldo SMS: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`

### 4.4 Identidad, Seguridad, Suscripciones y Bancos
- **Didit KYC / Liveness:** `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET`, `DIDIT_WORKFLOW_ID`, `DIDIT_CALLBACK_URL=https://kuota-studio.vercel.app/kyc/callback`
- **RENIEC + SUNAT pagado (Decolecta / ApiPeru / Factiliza):** `KUOTA_RENIEC_PROVIDER=DECOLECTA`, `KUOTA_RENIEC_API_TOKEN`
- **OCR DNI / Vouchers / Agente IA:** `GEMINI_API_KEY`, `GEMINI_VISION_MODEL=gemini-2.5-flash`
- **Google Play Integrity:** `GOOGLE_PLAY_INTEGRITY_SA_JSON`, `KUOTA_PLAY_INTEGRITY_MODE=warn` (o `enforce`), `KUOTA_ANDROID_SHA256_CERT_FINGERPRINTS`
- **Observabilidad crashes:** `SENTRY_DSN` (backend) y `VITE_SENTRY_DSN` (frontend)
- **Cobros recurrentes (`M3`):** `KUOTA_BILLING_API_URL`, `KUOTA_BILLING_SECRET_KEY`
- **Titularidad CCI vs RUC (`F5`/`P6`):** `KUOTA_CCI_VERIFY_URL`, `KUOTA_CCI_VERIFY_TOKEN`
- **Alertas operativas (Slack/Discord/Webhook):** `KUOTA_OPS_ALERT_WEBHOOK_URL`

### 4.5 Cron jobs recomendados en Railway / externo
1. **Cada 10 minutos:** `POST /api/v1/internal/reminders/dispatch` con header `Authorization: Bearer $KUOTA_ADMIN_TOKEN`.
2. **Diario (02:00 Lima):** `POST /api/v1/internal/reconciliation/scheduled` con `Authorization: Bearer $KUOTA_ADMIN_TOKEN`.
3. **Cada 5 minutos (UptimeRobot / BetterStack):** `GET /api/v1/internal/ops/health?strict=1` (alerta si devuelve `503 DEGRADED`).

---

## 5. Backoffice Operativo (`/ops`)

Disponible en `https://<tu-dominio>/ops` (protegido con `KUOTA_ADMIN_TOKEN`, sin indexación `noindex, nofollow`):
- **Salud operativa:** métricas en vivo + botones para despachar recordatorios, correr conciliación y verificar la cadena de auditoría HMAC.
- **Revisiones KYB RUC 20:** aprobar o rechazar solicitudes `PENDING` con registro en auditoría.
- **Disputas POS (`K6`):** revisar evidencia adjuntada por el comercio y resolver a favor del comercio o cliente.
- **Liquidaciones (`payout_events`):** registrar abonos (`SETTLED`) o rechazos/devoluciones bancarias (`REJECTED`/`RETURNED`) con notificación automática al comercio.
- **Libro de Reclamaciones y ARCO (Ley 29733):** responder reclamos y auditar bajas de cuenta.

---

## 6. QA físico recomendado antes de publicar en producción

Probar `app-release.apk` en al menos 3 fabricantes Android (ej. **Samsung One UI**, **Xiaomi HyperOS/MIUI**, **Motorola**):
- [ ] Registro comercio informal (`R1–R6`), permiso de notificaciones en `R5` y exclusión de ahorro de batería.
- [ ] Yape y Plin reales de S/ 1.00 con pantalla apagada → verificar notificación nativa `V6` con sonido y registro en `V1` sin duplicados.
- [ ] Formalización `F1–F6` con RUC 10 y RUC 20 (revisión manual aprobada desde `/ops`).
- [ ] Cobro POS (`K2 → K3 → K4 → K5`), boleta automática en `V7`, reembolso parcial y disputa en `K6`.
- [ ] Agente WhatsApp (`G1` QR/código, `G2` paso a paso, `G8` envío de cobro y conciliación automática al recibir Yape).
- [ ] Registro Comprador (`U1–U8`) y cambio de perfil en el mismo celular (`A3`).
