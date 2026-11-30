# Plan Técnico de Implementación — Kuota App v2

**Repositorio:** `Kuota Android` (Frontend React/Capacitor + Backend Express/Postgres + Android Kotlin)  
**Objetivo:** Migrar la app a la arquitectura v2 (Comercio unificado + Agente WhatsApp + Kuota Payments con boleta automática + Comprador en lista de espera + Crédito congelado sin borrar).

---

## Fase 1 — Base de Datos y Migración (`0032_v2_commerce_agent_buyer.sql`) [P0]

1. **Roles y compatibilidad (`0003_roles.sql`):**
   - Mantener intactas todas las tablas de crédito y el aislamiento entre `public` (`kuota_core_rw`) y `payments` (`kuota_payments_rw`).
   - Otorgar `SELECT, INSERT, UPDATE, DELETE` a `kuota_core_rw` sobre las tablas nuevas en `public`, y `SELECT, INSERT` a `kuota_payments_rw` sobre `public.electronic_receipts` y `public.merchant_notifications` (para emitir boletas y avisos desde el webhook de `paymentsDb`).
2. **Cambios de esquema:**
   - Ampliar `CHECK` de `users.role` y `onboarding_sessions.role` para incluir `'BUYER'`.
   - Ampliar `merchant_profiles`: `zone`, `lat`, `lng`, `billing_series`, `billing_email`, `billing_enabled`, `settlement_bank`, `settlement_account_type`, `settlement_cci`, `settlement_account_masked`, `validator_enabled`.
   - Ampliar `sales`: `payer_name`, `channel_type` (`PHYSICAL`/`ONLINE`), `status` (`VALIDATED`/`PENDING`/`CANCELLED`), `client_hash`, `boleta_number`, `payment_link_id`; ampliar `source` para `'AGENT_QR'` y `'AGENT_POS'`; índices únicos parciales por `(merchant_id, client_id)` y `(merchant_id, client_hash)`.
   - Ampliar `notification_preferences` con los 5 interruptores granulares de `P10`.
   - Crear tablas: `phone_otps`, `electronic_receipts`, `product_interests`, `merchant_subscriptions`, `agent_configs`, `agent_conversations`, `agent_messages`, `agent_payment_requests`, `buyer_profiles`, `merchant_notifications`, `account_deletion_requests`.

---

## Fase 2 — Backend API v2 (`backend/src`) [P0]

1. **Precios y planes (`security/pricing.ts`):**
   - Mantener `PLANS` (`BASIC` S/ 80 + IGV, `PRO` S/ 120 + IGV) y `MIN_FEE_CENTS = 450`.
   - Agregar `AGENT_PLANS` (`AGENT_QR` S/ 17/mes · 150 convs; `AGENT_STORE` S/ 337/mes · 1,500+ convs) + cálculo anual con beneficio de implementación presencial.
2. **OTP y Registro v2 (`routes/onboarding.routes.ts`):**
   - `POST /api/v1/onboarding/otp/send` y `POST /api/v1/onboarding/otp/verify` (`A4`, `APK-052`).
   - `PUT /api/v1/onboarding/sessions/:id/merchant-location` (`R4`).
   - Aceptar `role: 'BUYER'` en sesiones de onboarding.
3. **Listener real, Conciliación y Ventas (`routes/merchant.routes.ts` + `security/webhook.ts`):**
   - `POST /api/v1/merchants/me/sales/ingest` (`APK-001`–`APK-005`): ingesta en lote idempotente por `client_id` + dedupe en servidor por hash/operación/ventana; guarda `verified = 1`, `status = 'VALIDATED'`; **concilia automáticamente** cobros pendientes del Agente (`agent_payment_requests`) y dispara mensaje de confirmación del agente; alimenta pre-scoring silencioso.
   - `GET /api/v1/merchants/me/sales/summary` (con `period=today|week|month` y desglose por canal + 48 h) y `GET /api/v1/merchants/me/sales/:id` (`V2`).
   - **Boleta automática (`V2-014`, `APK-027`):** En `security/webhook.ts`, al confirmar `PAYMENT_PAID` para un comercio con `ruc_verified = TRUE`, generar correlativo `B001-XXXXXX` en `public.electronic_receipts`, vincularlo a la venta y notificar.
   - `GET /api/v1/merchants/me/boletas`, `POST /api/v1/merchants/me/boletas/:id/resend` (`V7`), `GET /api/v1/merchants/me/settlements` (`L1`), `GET /api/v1/merchants/me/kuota-invoices` (`P5`).
   - CRUD completo de catálogo `V5` (`PATCH`/`DELETE /merchants/me/products/:id`, límite 50 productos `APK-058`).
4. **Inicio v2, Mis productos, Formalización y Cuenta (`routes/merchant.routes.ts`):**
   - `GET /api/v1/merchants/me/v2/home` (`I1`), `GET /api/v1/merchants/me/v2/products` (`M1`/`M2`), `POST /api/v1/merchants/me/v2/products/:code/interest`, `GET/POST /api/v1/merchants/me/v2/subscriptions` (`M3`/`P4`).
   - `POST /api/v1/merchants/me/formalize` (`F1–F6`) con consulta SUNAT, validación RUC 10/20, CCI + PIN (`APK-048`), ahorro real vs. 3.45 % (`APK-049`).
   - `PUT /api/v1/merchants/me/business` (`P2`), `PUT /api/v1/merchants/me/billing` (`P3`), `PUT /api/v1/merchants/me/settlement-account` (`P6`).
   - `GET /api/v1/merchants/me/notifications/inbox` + `POST /notifications/:id/read` (`P11`, `APK-064`).
   - `POST /api/v1/merchants/me/account/delete` (`APK-062`, Ley 29733 / Google Play).
5. **Agente de venta WhatsApp (`routes/agent.routes.ts` → `/api/v1/agent`):**
   - `GET /overview` (`G3`), `POST /connect` (`G1`), `PUT /config` (`G2`/`G9`), `GET /conversations` (`G4`), `GET /conversations/:id` (`G5`), `POST /conversations/:id/takeover`, `POST /conversations/:id/messages`, `GET /payments` (`G6`), `POST /payments/:id/cancel`, `POST /charge` (`G8`).
6. **Comprador lista de espera (`routes/buyer.routes.ts` → `/api/v1/buyer` + `routes/security.routes.ts`):**
   - `POST /buyer/register` (`U1–U5`), `POST /buyer/login`, `GET /buyer/me` (`U6`), `PUT /buyer/preferences` (`U7`), `PUT /buyer/profile`, `POST /buyer/logout`, `POST /buyer/account/delete` (`U8`).
   - En `/auth/sessions`, detectar si el mismo número posee cuenta Comercio + Comprador para activar `A3` («Mi comercio» / «Mis compras»).

---

## Fase 3 — Android Nativo y Sync Offline (`frontend/android` + `frontend/src/services`) [P0/P1]

1. **`KuotaNotificationService.kt` + `KuotaNotificationsPlugin.kt`:**
   - Ampliar lista blanca de paquetes (Yape, Interbank/Plin, BBVA, BCP, Scotiabank, Lukita, BanBif, Caja Arequipa).
   - Clasificar canal (`YAPE` / `PLIN` / `BANK`), extraer nombre del pagador y número de operación.
2. **`paymentListener.ts`:**
   - Migrar de `simulateOcr` a `POST /merchants/me/sales/ingest` con `client_id` único y hash.
   - Implementar cola offline persistente (`kuota.listener.queue`) con reintento automático al recuperar conectividad o volver a primer plano.
   - Disparar sonido (Web Audio chime) y evento `V6` para banner in-app («Te yapearon S/ X · Validado»).
3. **`frontend/vite.config.ts` (`APK-072`):**
   - Excluir `demo.html` y mocks del bundle cuando `mode === 'android'` o `mode === 'production'`.

---

## Fase 4 — Frontend App v2 (`frontend/src`) [P0/P1]

1. **Congelamiento sin borrado (`V2-018`):** Mantener intactos en el repo `BuyOnCreditScreen`, `CalendarScreen`, `CreditLineScreen`, `KuotearModal`, `ProviderHomeScreen`, `ProviderActivityScreen`, `ProviderNotificationsScreen`; retirarlos de la navegación activa.
2. **Acceso y Navegación (`App.tsx`, `PhoneSimulator.tsx`, `WelcomeScreen.tsx`, `LoginScreen.tsx`):**
   - `A1` («Soy comercio» / «Quiero comprar» / «Ya tengo cuenta»), `A2` Login unificado, `A3` Selector Mi comercio / Mis compras.
   - Nueva barra inferior Comercio (`Inicio · Ventas · Cobrar · Agente · Cuenta`) y barra Comprador (`Inicio · Preferencias · Cuenta`).
   - Botón central `Cobrar`: Informal → `F1`; Formal sin plan POS → `M2/M3`; Formal con plan POS → `K2–K5`.
3. **Flujos y pantallas nuevas / refactorizadas:**
   - `CommerceOnboardingFlow.tsx` (`R1–R6` + `A4`).
   - `FormalizationFlow.tsx` (`F1–F6` con `F3b` rechazo).
   - `HomeScreen.tsx` (`I1` sin crédito).
   - `MyProductsScreen.tsx` (`M1`, `M2`, `M3`).
   - `SalesScreen.tsx` (`V1`, `V2`, `V5 Mi catálogo`, `V6`, `V7 Boletas`, `L1 Liquidaciones`, sin venta manual ni Score).
   - `AgentScreen.tsx` (`G1–G6`, `G8–G9`).
   - `PaymentLinkScreen.tsx` (`K2–K5` con etiqueta `Simulado · sandbox`, sonido `K5` y confirmación de boleta automática).
   - `ProfileScreen.tsx` + `NotificationsSheet.tsx` (`P1–P11`, cero datos demo hardcodeados, datos de facturación en `P3`, eliminación de cuenta ARCO).
   - `BuyerOnboardingFlow.tsx` + `BuyerApp.tsx` (`U1–U8`).

---

## Fase 5 — Verificación, Release y Bloqueos Externos [P0/P2]

1. **Tests automatizados:**
   - Actualizar `backend/test/platform.test.ts` (lista de migraciones `0032`).
   - Agregar `backend/test/v2.test.ts` cubriendo: OTP, ingesta idempotente + dedupe + auto-conciliación con Agente, boleta automática en `PAYMENT_PAID` (formal vs. informal), formalización `F1–F6`, Mis productos + intereses + suscripciones POS/Agente, Agente WhatsApp (`G1–G9`), Comprador lista de espera (`U1–U8`) + login dual `A3`, inbox `P11`, eliminación ARCO `APK-062`.
   - Ejecutar todas las suites backend (`--test-concurrency=1`), `typecheck:backend`, `typecheck:frontend`, `lint:frontend` y `build`.
2. **Pendientes externos fuera de código (requieren credenciales/gestión operativa):**
   - `APK-008`: Declaración de `NotificationListenerService` y video demostrativo en Google Play Console.
   - `APK-016` / `APK-026`: Afiliación bancaria productiva 360pay (pay-in/payout real) y cobro real de suscripciones.
   - `APK-027` (producción): Credenciales de OSE/PSE productivo (Nubefact/Bsale) para timbrado SUNAT real (en v2 queda el motor de boletas + adaptador listo).
   - `APK-071` / `APK-073`: Keystore de firma AAB release y separación de entornos staging/prod en Railway.
   - Legal SBS: Validación jurídica del saldo prepago tipo videojuego antes de abrir la lista de espera del comprador.
