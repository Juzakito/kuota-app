# Kuota v5.8.0 · Terminal de Ventas, Kuota Studio y Agentic Commerce (Perú)

**Kuota** es la plataforma operativa y de cobros para comercios y mypes en Perú. Combina una **app móvil Android ligera** (terminal de ventas y cobros + validador automático de Yape/Plin en segundo plano), **Kuota Studio** en PC (gestión avanzada de tienda, catálogo, boletas, agentes WhatsApp y analítica) y **Agentic Commerce** (protocolos **UCP**, **MCP** y **AP2** para que clientes y agentes IA compren en cada tienda con Yape/Plin o tarjeta **360 Pay**).

> **Versión actual:** **Kuota v5.15.0** · Backend en producción sobre **Vercel Fluid Compute** (`https://kuota-studio.vercel.app`) + PostgreSQL Dual-Pool (Supabase).
> **Entorno de pagos y crédito:** los cobros con tarjeta 360 Pay operan en sandbox (`KUOTA_SANDBOX=1`) y **no mueven dinero real** hasta constituir la S.A.C. y activar el contrato productivo 360 Pay. El módulo **`aKuotas!`** permanece en **pre-lanzamiento / Fase 2** (no presta dinero real hasta Registro UIF Res. SBS 650-2024, SPLAFT y Hoja Resumen TCEA). Ver [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md#antes-de-mover-dinero-real) y [docs/CUMPLIMIENTO-REGULATORIO.md](docs/CUMPLIMIENTO-REGULATORIO.md).

- **APK Android firmado (`v5.8.0`):** [GitHub Releases](https://github.com/Kuota-inc/kuota-app/releases) · [releases/README.md](releases/README.md)
- **Kuota Studio (PC):** `https://kuota-studio.vercel.app/studio` (incluye modo simplificado para nuevos comercios)
- **Sandbox interactivo embebible (`<iframe>`):** `https://kuota-studio.vercel.app/agentic/sandbox`
- **Arquitectura Agentic Commerce (UCP/MCP/AP2):** [docs/ARQUITECTURA_AGENTIC_COMMERCE.md](docs/ARQUITECTURA_AGENTIC_COMMERCE.md)
- **Feature Tracker (fuente única JSON para Sales CRM):** [features-tracker.json](features-tracker.json) · `https://kuota-contenido.vercel.app/#features`
- **Portal Técnico & Seguridad Archify (protegido con PIN):** `https://auditoria-archify.vercel.app/`

---

## Planes KuotaPay (v5.8.0)

> **Promo Early Adopter (Diciembre 2026):** suscripción mensual **S/ 0** durante diciembre 2026 (`KUOTA_EARLY_ADOPTER_PROMO`), manteniendo tarifas transparentes por transacción con tarjeta.

| Plan | Suscripción mensual | Tope / alcance | Usuarios y cajas | Comisiones por transacción |
|---|---|---|---|---|
| **Freemium** | **S/ 0** (gratis) | Hasta **3 ventas/día** (`422 PLAN_DAILY_LIMIT` en servidor), boleta electrónica automática SUNAT | 1 usuario | Yape / Plin: **0 %** · Tarjeta 360 Pay: **1 % + IGV** (mín. S/ 4.50 + IGV) |
| **Basic** | **S/ 80 + IGV** *(S/ 0 en dic. 2026)* | Hasta **S/ 5,000** por cobro, Yape/Plin unificado, abono en **48 h** | Hasta 2 usuarios | Yape / Plin: **0 %** · Tarjeta 360 Pay: **1 % + IGV** (mín. S/ 4.50 + IGV) |
| **Pro** | **S/ 120 + IGV** *(S/ 0 en dic. 2026)* | **Sin tope** por transacción, cobros masivos, **QRs únicos Multi-POS** por sucursal/caja (`pos_label`), abono en **48 h** | Hasta 5 usuarios | Yape / Plin: **0 %** · Tarjeta 360 Pay: **1 % + IGV** (mín. S/ 4.50 + IGV) |

---

## Capacidades principales

| Superficie | Qué incluye en v5.8.0 |
|---|---|
| **App Móvil Android (Terminal ligera)** | Validador nativo **Yape / Plin / Bancos** en segundo plano con audio v3 y widget en pantalla de inicio; Mostrador por voz, Venta rápida POS, cobro con tarjeta 360 Pay (link/QR/código), Boletas SUNAT, Abonos 48 h, Cierre de caja, Fiado, Gastos, Agente WhatsApp y Formalización RUC. |
| **Kuota Studio (Web PC)** | Panel completo de gestión con **Modo Simplificado** por defecto (toggle a vista avanzada), catálogo e inventario, pedidos omnicanal, conciliación, reportes Multi-POS (`GET /api/v1/payment-links/pos-points`), configuración de agentes IA de WhatsApp y acceso directo al Sandbox. |
| **Agentic Commerce (UCP · MCP · AP2)** | Storefront público (`/u/:slug`), manifiesto **UCP** (`/.well-known/ucp`), servidor **MCP** por comercio (`/api/v1/mcp/u/:slug`), landing `/agentic` y **Sandbox interactivo embebible** `/agentic/sandbox` (`frame-ancestors *`) para `kuota.pro`. |
| **Agentes IA WhatsApp (OpenWA + Gemini)** | Asistente 24/7 personalizado por comercio con contexto real del catálogo, stock, horarios y links de cobro, detección de comprobantes Yape/Plin y derivación a humano. |
| **Seguridad Bancaria** | PIN de 6 dígitos (`scrypt` + pepper + `timingSafeEqual`), sesión mono-dispositivo, biometría Android Keystore, refresh token rotativo, bloqueo tras 5 intentos, SSL pinning, webhooks HMAC-SHA256 anti-replay y bitácora **WORM** de doble partida con hash chaining. |

---

## Mapa del repositorio

```text
backend/                 API REST (Express 5 + TypeScript), 119+ endpoints, 57 migraciones SQL, Kuota Studio, UCP/MCP/Sandbox
frontend/                App Android (React + Vite + Capacitor) + plugins nativos Kotlin (Validador Yape/Plin, Keystore, Audio v3, Widget)
docs/                    Arquitectura general, Agentic Commerce (UCP/MCP/AP2), despliegue, seguridad y portal Archify (con middleware PIN)
features-tracker.json    Fuente única de verdad de funcionalidades y pricing para Sales CRM y equipo comercial
security-tests/          Batería de pruebas de ataque al backend y auditoría del APK
releases/                Referencia y política de distribución de APKs firmados vía GitHub Releases
.github/                 CI (PGlite + Postgres 16 + npm audit), plantillas de issues/PR y Dependabot
```

---

## Desarrollo local

Requisitos: **Node 22+** (CI en Node 24). Para compilar el APK: **JDK 21** y **Android SDK**.

```bash
git clone --recurse-submodules https://github.com/Kuota-inc/kuota-app.git
cd kuota-app
npm run install:all
```

### Backend (`http://localhost:3001/api/v1`)
Sin configuración externa levanta PostgreSQL embebido (**PGlite**), aplica las 57 migraciones SQL, genera secretos locales en `backend/.dev-secrets.json` (no versionado) y siembra la cuenta demo:

```bash
npm run dev:backend
```

### Frontend (`http://localhost:5173`)

```bash
npm run dev:frontend
```

### Pruebas y verificación

```bash
npm run check                                   # tipos + pruebas backend + tipos y lint frontend
npm --prefix backend run build                  # compilación TypeScript del backend
npx --prefix backend tsx --test test/v3.test.ts # suite E2E v3–v5.8 (planes, Multi-POS, Sandbox, Studio, UCP/MCP)
npm --prefix frontend test                      # pruebas unitarias frontend
```

### Compilar APK Android firmado

```bash
cd frontend
npm run apk:release     # requiere frontend/android/keystore.properties y frontend/.env.android
```

Para publicar en producción, configura `VITE_API_BASE=https://kuota-studio.vercel.app/api/v1` en `frontend/.env.android` (no versionado). Guía completa en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md#apk-de-android).

---

## Convenciones clave

- **Dinero:** siempre en céntimos enteros (`amount_cents`), moneda `PEN`, comisiones con `Math.ceil`. Fechas en ISO 8601 UTC mostradas en `America/Lima`.
- **Cero datos inventados en producción:** las vistas reales nunca muestran cifras o identidades ficticias; las simulaciones viven explícitamente en `/agentic/sandbox`.
- **Contratos de error en español:** `{ error: { code, message } }`.
- **Secretos:** nunca en el repositorio. Variables de referencia en `backend/.env.example` y `frontend/.env.example`.

## Documentación

- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) — Arquitectura general del monorepo y riel de pagos
- [docs/ARQUITECTURA_AGENTIC_COMMERCE.md](docs/ARQUITECTURA_AGENTIC_COMMERCE.md) — Protocolos UCP, MCP y AP2 + sandbox
- [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md) — Despliegue en Vercel, Postgres y firma del APK
- [docs/CUMPLIMIENTO-REGULATORIO.md](docs/CUMPLIMIENTO-REGULATORIO.md) — Marco regulatorio Perú v5.9.0 (BCRP 0026-2026, SBS, UIF, Ley 29733)
- [docs/README.md](docs/README.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md)

## Licencia

Todos los derechos reservados (ver [LICENSE](LICENSE)). El código y la marca corresponden al proyecto **Kuota** (sociedad S.A.C. en proceso de constitución en Perú; cesión formal de IP en curso). `scrapers/scrap-sunat` es un submódulo de terceros bajo licencia MIT.
