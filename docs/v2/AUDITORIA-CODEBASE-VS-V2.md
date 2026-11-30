# Auditoría de Codebase vs. Kuota App v2

**Fecha:** 2026-11-30  
**Alcance:** `Kuota Android` (frontend React/Capacitor, backend Express/Postgres, plugins nativos Android Kotlin), `360pay-sandbox` (riel Go, liquidación/cripto Rust, scorecard/wallet Python) y `Kuota` (carpeta auxiliar).  
**Base de referencia:** `Corregido_Kuota App v2 — Estructura de pantallas propuesta (Comercio y Usuario final).md` + matriz de pendientes APK vs. v2 (`APK-001`–`APK-084` y `V2-001`–`V2-018`).

---

## 1. Resumen ejecutivo de repositorios

| Workspace | Estado real verificado en código | Relación con Kuota App v2 |
| --- | --- | --- |
| `Kuota Android` | **Monorepo principal activo** (rama `fix/proveedor-inicio-conciliacion`). Frontend React 19 + Vite 8 + Capacitor 8 (`frontend/src`), Backend Express 5 + Postgres/PGlite con 31 migraciones (`backend/src`, `backend/migrations/0001..0031`), 8 clases nativas Kotlin (`frontend/android/.../pe/kuota/app`), 11 suites de tests backend. | **Objetivo principal de la migración a v2.** |
| `360pay-sandbox` | **Sandbox independiente de procesador de pagos** (`rail-go`, `settlement-rs`, `crypto-rs`, `scoring`, `wallet_mock`, 39/39 checks E2E). Implementa intents, ledger append-only, mTLS/CRL, liquidación batch cifrada y scorecard crediticio v2. | Referencia y entorno de integración para riel de pagos/liquidación; no requiere cambios de UI v2. |
| `Kuota` | Solo contiene estructura vacía `backend/db/init`. | Legado/placeholder sin código activo. |

---

## 2. Hallazgos clave de la auditoría de código (vs. análisis estático del APK)

La inspección directa del código fuente confirma los pendientes del APK y revela detalles concretos que el análisis estático no podía verificar:

### 2.1 Listener nativo y ventas (`APK-001` a `APK-008`, `V2-010`, `V2-011`)
- **Confirmado (`APK-001`):** `frontend/src/services/paymentListener.ts` envía los eventos capturados a `api.simulateOcr()` (`POST /merchants/me/sales/ocr`) con `operation_ref: NTF-<timestamp>`. En `backend/src/routes/merchant.routes.ts` (`/sales/ocr`), el servidor **siempre graba `verified = 0`** (venta declarada), por lo que hoy ninguna notificación del validador queda como validada.
- **Confirmado (`APK-002`, `APK-003`):** Solo existe deduplicación en `localStorage` (`kuota.listener.seen`, últimas 100 claves por `paquete|monto|40 chars|minuto`) y **no existe cola offline** con reintentos.
- **Confirmado (`APK-004`, `APK-005`):** `KuotaNotificationService.kt` tiene 6 paquetes en `PAYMENT_APPS` (incluye `pe.bhp.interbank.homebanking`, pero falta el paquete actual de Interbank `pe.com.interbank.mobilebanking` y otras billeteras/cajas) y **solo extrae `amount_cents`**, sin pagador ni número de operación; `paymentListener.ts` etiqueta como `PLIN` cualquier paquete que no contenga `yape`.
- **Confirmado (`V2-010`):** `SalesScreen.tsx` aún muestra el botón **«Venta Rápida»**, modal de registro manual, tarjeta visible de **Score Kuota** y filtros `Comprobadas / Declaradas`.

### 2.2 Navegación, Inicio y perfiles duales (`V2-001` a `V2-009`, `V2-018`)
- **Perfiles duales activos:** `WelcomeScreen.tsx` todavía ofrece *«Soy emprendedor (Línea S/ 1,400)»* y *«Soy proveedor»*; `App.tsx`, `ProfileSwitcher.tsx`, `ProfileChooser.tsx` y `ProviderHomeScreen.tsx` siguen operando el modelo dual.
- **Barra inferior v1:** `PhoneSimulator.tsx` muestra `Home · Mis ventas · Comprar / Vender (modal Kuotear) · Crédito · Mi cuenta`. Falta migrar a `Inicio · Ventas · Cobrar · Agente · Cuenta`.
- **Inicio centrado en crédito:** `HomeScreen.tsx` gira en torno a la tarjeta de crédito disponible, próxima cuota, progreso de nivel, Score Kuota y beneficios. No existe la tarjeta *Ventas de hoy*, el banner rojo del validador ni *Mis productos* (`M1–M3`).
- **Crédito en backend:** `credit.routes.ts` y tablas `credit_lines`, `credit_levels`, `credit_purchases`, `installments`, `credit_scores`, `score_events` existen y tienen tests completos. En v2 **se mantienen congelados en código y activos solo para pre-scoring silencioso**, sin exposición en UI.

### 2.3 Kuota Payments, planes y boletas automáticas (`APK-016`–`APK-029`, `V2-009`, `V2-014`)
- **Riel y seguridad sólidos en backend:** `paymentLink.routes.ts`, `security/webhook.ts`, `security/pricing.ts`, `security/limits.ts`, `security/risk.ts` y `0002_payments.sql` + `0003_roles.sql` ya implementan doble partida, HMAC en links y webhooks 360pay, idempotencia, step-up PIN, antifraude y aislamiento por roles Postgres (`kuota_core_rw` vs `kuota_payments_rw`).
- **Inconsistencia de comisión mínima detectada en código:** `backend/src/security/pricing.ts` y `frontend/src/config/fee.ts` fijan `MIN_FEE_CENTS = 450` (S/ 4.50 + 18% IGV = **S/ 5.31** por cobro; cubre costo fijo 360pay de S/ 3.82), mientras la doc v2 resume *«mín. S/ 5»*. Debe documentarse explícitamente como **S/ 4.50 + IGV (S/ 5.31 final)** o ajustarse en acuerdo con finanzas.
- **Planes en backend vs. UI (`APK-025`, `V2-009`):** `pricing.ts` y `PlanPanel.tsx` ya tienen `BASIC` (S/ 80 + IGV, tope S/ 5,000) y `PRO` (S/ 120 + IGV, sin tope, 5 usuarios), pero `PaywallSheet.tsx` solo permite activar `BASIC`. Faltan los planes del Agente (`Agente QR` S/ 17/mes y `Agente + Tienda` S/ 337/mes) y la modalidad anual con implementación presencial.
- **Boletas automáticas (`APK-027`, `V2-014`):** `security/webhook.ts` registra la venta (`PAYMENT_LINK`) y el asiento contable al confirmar `PAYMENT_PAID`, pero **no genera todavía la boleta electrónica** ni existe tabla/API de boletas (`V7`) ni datos de facturación en `P3`.

### 2.4 Agente de WhatsApp y Comprador en lista de espera (`APK-082`, `APK-083`, `V2-012`–`V2-017`)
- **Inexistentes en `Kuota Android`:** No hay tablas, rutas ni pantallas para el **Agente de venta por WhatsApp** (`G1–G6, G8–G9`) ni para el flujo **«Quiero comprar»** (`U1–U8`).

### 2.5 Perfil, seguridad, onboarding y build (`APK-052`–`APK-072`)
- **Datos demo incrustados confirmados (`APK-061`):** `ProfileScreen.tsx` tiene literales fijos: `lucho.confecciones@gmail.com` (L588), `10428791024 · Don Lucho` (L684), `Catálogo y lista de precios (48 items)` (L396), `Cuota 1/3 - Hilados del Sur` / `S/ 400 este trimestre` (L858–883), `S/ 8,420.50` / `142 transacciones` (L910–917), `Boleta B001-00248` (L987–997). Además, los modales de RUC y Rubro/Zona muestran toast sin persistir al backend.
- **OTP faltante (`APK-052`):** No existen endpoints de envío/verificación OTP por SMS/WhatsApp (`A4`).
- **Consentimiento/device_id (`APK-055`):** `frontend/src/api/client.ts` envía `device_id: 'web_simulator_01'` fijo en `createSession()`.
- **Eliminación de cuenta ARCO (`APK-062`):** No existe flujo de solicitud de cierre/eliminación de cuenta en app ni backend (requisito Google Play y Ley 29733).
- **Demo en bundle release (`APK-072`):** `frontend/vite.config.ts` incluye incondicionalmente `demo: 'demo.html'` en `rollupOptions.input`, colando el simulador y mocks en builds Android.
- **Tests backend en Windows (`APK-074`):** Las 11 suites existen (`backend/test/*.test.ts`), pero al correr en paralelo con PGlite WASM agotan memoria WebAssembly; con `--test-concurrency=1` corren de forma determinista y estable.

---

## 3. Verificación cruzada del backlog (`APK-*` y `V2-*`)

| Categoría | Total | Estado real verificado en código | Acción en esta migración v2 |
| --- | :---: | --- | --- |
| `V2-001` a `V2-018` (nuevos v2) | 18 | 0 implementados (solo piezas parciales reutilizables en POS/RUC/PIN) | **Implementación completa P0/P1** en backend + frontend + tests |
| `APK-*` activos P0 (`Queda` / `Cambia`) | 16 | 4 parciales (`APK-008, 017, 048, 063`), 5 mock (`APK-001, 016, 026, 055, 061, 072`), 6 pendientes (`APK-002, 027, 062, 071, 073, 082`) | Resolver todos los de software/código (`APK-001, 002, 004, 005, 017, 025, 027, 028, 048, 049, 050, 052, 053, 055, 058, 059, 061, 062, 064, 065, 069, 072, 082`); documentar bloqueos externos (360pay prod, OSE/PSE prod, Google Play signing/declaración, legal SBS) |
| `APK-*` congelados/eliminados (`Se va`) | 30 | Código de crédito/proveedor existe en repo | Congelar en navegación sin borrar código ni backend de crédito/pre-scoring |

---

## 4. Desfases corregidos entre documentos fuente

1. **Emisión de boletas:** Se adopta la versión corregida (`Corregido_Kuota App v2`): **Kuota Payments** genera automáticamente la boleta al confirmar el pago (solo comercios formales); el Agente no emite boletas. `G7` pasa a **`V7` (Boletas)** dentro de Ventas y los datos de facturación pasan a **`P3` (Formalidad)**.
2. **Referencia residual en CSV (`V2-004`):** Corregida de `I1, M1, G7, botón central` → `I1, M1, V7, botón central`.
3. **PDF adjunto (19 págs.):** Correspondía a la versión anterior (aún mostraba `G7` en el mapa de navegación y «Emite boletas» en Fase 2). Queda reemplazado por `PRD-KUOTA-APP-V2.md` con diagramas Mermaid actualizados.
4. **Confirmación manual en `G6`:** Eliminada; los cobros pendientes del agente se validan automáticamente vía Validador Yape/Plin o Kuota Payments (solo se permite anular a mano).
5. **Unificación terminológica:** **Kuota Payments** es la pasarela/motor de cobros y facturación automática; **Kuota POS** es el producto de cobro con tarjeta/QR/código dentro de la app del comercio que opera sobre Kuota Payments.


---

## Actualización de cierre (v2.1 · Brechas de código y UI resueltas)

Se cerraron adicionalmente en código (`backend/migrations/0033_v2_1_pos_pro_ops.sql`, rutas v2.1 y pantallas frontend) todas las brechas de código/UI detectadas tras la primera entrega:

- **Kuota POS completo (`K1–K6`, `APK-018`, `APK-020`, `APK-021`, `APK-025`):** `K1` Mis cobros POS, `K2` Elegir cliente (`CobrosHubScreen`), `K3` con selector de **Mi catálogo (`V5`)**, step-up PIN + Play Integrity (`APK-067`) al entrar a cobrar, `K4/K5` con recordatorios WhatsApp (1 h antes y al vencer), `K6` con ficha/puntualidad del cliente, reembolsos totales/parciales, disputas con evidencia y cobranza masiva CSV (Plan Pro).
- **Ventas y Plan Pro (`V6 → V2`, `APK-015`, `APK-025`, `APK-066`):** toque en el banner `V6` abre directo el detalle `V2`; exportación de ventas en CSV y resumen por WhatsApp; gestión de equipo Plan Pro hasta 5 usuarios con roles (`ADMIN`/`CASHIER`/`VIEWER`); FAQ remota (`GET /api/v1/faq`).
- **Registro, Agente, Comprador y Login (`APK-056`, `APK-057`, `APK-006`, `APK-075`, `APK-076`, `APK-078`):** autoguardado local + selfie con cámara + mapa GPS embebido en `R1–R6`; selector de catálogo `V5` y clientes frecuentes en `G8`; Cambiar PIN y Dispositivos vinculados en `U8`; recuperación de PIN por OTP en `LoginScreen`; telemetría de tasa de parseo del Validador + `/ops/health`; embudos v2 en PostHog; y aviso global sin conexión.
- **Pendientes estrictamente externos al código:** credenciales/pasarelas productivas (`360pay` prod, cobro recurrente de suscripciones, OSE/PSE SUNAT, WhatsApp Business API / SMS OTP), firma de release AAB (`APK-071`), publicación en Google Play Console (`APK-008`, `APK-062/063`), versión iOS (`APK-077`) y decisiones de negocio de la Sección 11.
