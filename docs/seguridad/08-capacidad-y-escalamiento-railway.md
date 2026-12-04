# Capacidad Operativa, Cuellos de Botella y Escalamiento — Kuota (`v4.7.0`)

**Infraestructura evaluada (Railway · `production`):**

| Servicio | Réplicas | CPU | RAM (uso actual / límite) | Almacenamiento / Conexiones |
| --- | --- | --- | --- | --- |
| **`kuota-app`** (Node.js / Express 5) | `1` (`iad`) | `2.0 vCPU` (~0.01 % uso) | `57 MB / 1.0 GB` | Pools Postgres: `10` núcleo (`kuota_core`) + `10` pagos (`kuota_payments`) = `20` máx. |
| **`Postgres`** (`postgres-ssl:18`) | `1` (`iad`) | `2.0 vCPU` (~0.15 % uso) | `93 MB / 1.0 GB` | Volumen **`500 MB`** (`123.8 MB` = 25 % usado) · `100` conexiones máx. · sin PgBouncer |
| **`openwa-gateway`** (Baileys WhatsApp) | `1` (`iad`) | `2.0 vCPU` (~0.7 % uso) | **`402 MB / 1.0 GB`** | Volumen `openwa-data` |

---

## 1. Capacidad estimada (con `scrypt` asíncrono + purga TTL activos)

| Escenario | Capacidad sostenida | Pico antes de degradación | Factor limitante principal |
| --- | --- | --- | --- |
| **Operación normal POS / cobros / tienda** | **150 – 300 usuarios concurrentes** (~2,000 – 5,000 comercios activos/día) | **500 – 800 concurrentes** (100–150 req/s) | Pools Postgres (`20` conexiones totales) y `payments.rate_limit_buckets` |
| **Logins simultáneos con PIN** | **~80 – 120 logins / segundo** *(tras migrar a `crypto.scrypt` asíncrono en threadpool `libuv`)* | Saturación de 2 vCPU | CPU de `scrypt(N=16384, r=8, p=1)` sin bloquear el event loop |
| **Caja en Vivo (`/caja/:token` SSE)** | **Cientos de cajeros simultáneos** | >500 conexiones SSE | ~30–50 KB RAM por stream abierto |
| **Agente WhatsApp (`openwa-gateway`)** | **15 – 30 comercios con sesión Baileys simultánea** | OOM al acercarse a 1 GB | Cada socket Baileys consume ~15–40 MB RAM (base actual: 402 MB) |

---

## 2. Mejoras ya aplicadas vs. pendientes para escalar 10×

- **Ya aplicado en código:**
  1. `crypto.scrypt` **asíncrono** en [crypto.ts](../../backend/src/security/crypto.ts) (elimina el bloqueo de ~30 ms por login en el event loop).
  2. **Purga horaria automática (`pruneSecurityTables`)** en [guards.ts](../../backend/src/security/guards.ts) y [server.ts](../../backend/src/server.ts) para limpiar `payments.rate_limit_buckets` (>1 h) e `idempotency_keys` (>7 d / atascados >15 m), frenando el crecimiento de disco.
- **Para escalar a 1,500 – 3,000 concurrentes (25,000+ DAU):**
  1. Pasar workspace de Railway a **Pro** para ampliar el volumen Postgres (>500 MB → 5–10 GB) y habilitar respaldos nativos de volumen / PITR adicionales.
  2. Activar **PgBouncer** (`railway postgres pgbouncer add`) y subir `kuota-app` a **2–3 réplicas**.
  3. Usar **Meta Cloud API oficial** (ya soportada en Kuota) para WhatsApp masivo sin techo de RAM por sesión.
