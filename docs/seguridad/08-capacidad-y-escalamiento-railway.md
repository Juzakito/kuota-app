# Capacidad Operativa, Infraestructura y Escalamiento — Kuota (`v5.15.0` · Vercel Fluid Compute + Supabase)

*Actualizado el 14 de diciembre de 2026 (`JUZ-117`) para reflejar el 100 % de la migración de producción a **Vercel Fluid Compute + PostgreSQL Dual-Pool (Supabase)** y el retiro de `openwa-gateway` en favor del motor nativo de WhatsApp en backend.*

---

## 1. Arquitectura de Producción Vigente

| Componente | Plataforma Actual | Características Clave |
| --- | --- | --- |
| **API Core, Studio & Agentic Commerce (`kuota-studio.vercel.app`)** | **Vercel Fluid Compute** (Node.js 22 / Express 5 + TypeScript) | Escalamiento horizontal automático sin servidor fijo, concurrencia por instancia Fluid Compute, 119+ endpoints REST/UCP/MCP/AP2, latencia BD ~2 ms. |
| **Base de Datos (`coreDb` + `paymentsDb`)** | **PostgreSQL en Supabase (Dual-Pool)** | Esquemas segregados (`public` + `payments`), 60+ migraciones SQL, connection pooling administrado (Supavisor/PgBouncer) y ledger contable inmutable **WORM**. |
| **Agentes WhatsApp (`v5.15.0`)** | **Backend nativo Kuota + Meta Cloud API / Webhook** | Sin dependencia obligatoria del contenedor legado `openwa-gateway` (elimina el techo de 15–30 sesiones Baileys por GB de RAM). |
| **Pasarela de Pagos & KYC** | **360 Pay** (`KUOTA_SANDBOX=1`) + **Didit** | Webhooks HMAC-SHA256 anti-replay ≤ 5 min; sin dinero real hasta completar S.A.C. + contrato 360 Pay (`JUZ-128`). |
| **Landing & Portales Satélite** | **Vercel** (`kuota.pro`, `auditoria-archify.vercel.app`, `kuota-growth-office.vercel.app`, `kuota-contenido.vercel.app`) | Despliegue continuo por Git, redirecciones 308 legales en `kuota.pro`, PIN server-side HMAC-SHA256 en Archify. |

*(Referencia histórica: el servicio legado `kuota-app` en Railway v4.7.0 — 1 réplica, 2 vCPU, 1 GB RAM, volumen Postgres 500 MB — se conserva solo como Dockerfile portable de contingencia, no como infraestructura principal.)*

---

## 2. Capacidad Sostenida y Controles de Escalamiento

| Escenario | Capacidad Actual (Vercel Fluid Compute + Supabase) | Mecanismo de Protección |
| --- | --- | --- |
| **POS / Links 360 Pay / Tienda Web / MCP** | Escalamiento elástico a **miles de solicitudes/minuto** con pools administrados | Idempotencia persistente (`idempotency_keys`), locks transaccionales (`db.tx()`), reaper de stock en cron y rate-limiting distribuido. |
| **Logins con PIN (`scrypt` + pepper)** | Sin bloqueo del event loop (`crypto.scrypt` asíncrono) | Bloqueo temporal tras 5 intentos fallidos (`CTL-A02`), cooldown 24 h en dispositivos nuevos y revocación de familia de refresh tokens. |
| **Caja en Vivo (`/caja/:token` SSE)** | Eventos en tiempo real `< 100 ms` | `PG LISTEN/NOTIFY` (`kuota_realtime_events`) + reconexión automática con token revocable. |
| **Planes KuotaPay vigentes (`v5.9.0+`)** | **Freemium S/ 0** (3 ventas/día, `422 PLAN_DAILY_LIMIT`), **Basic S/ 80 + IGV** (hasta S/ 5,000/tx, 2 usuarios), **Pro S/ 120 + IGV** (sin tope, Multi-POS, 5 usuarios) | Comisión tarjeta **1 % + IGV (mín. S/ 4.50 + IGV)** sobre costo fijo 360 Pay S/ 3.82. |

---

## 3. Hitos para Escala 10M (Ver `01-Auditoria-Integral-Kuota-10M.md`)

1. **Habilitar PITR + réplicas de lectura en Supabase Pro/Enterprise** y pruebas periódicas de restauración antes de tráfico real masivo.
2. **Apagar `KUOTA_SANDBOX=1` y activar Didit producción** tras cerrar `JUZ-127`, `JUZ-128` y `JUZ-47`.
3. **Cifrado a nivel de columna PII (R12), SIEM externo y pentest independiente anual** alineados a Res. SBS 504-2021 y DS 016-2024-JUS (notificación de incidentes 48 h).
