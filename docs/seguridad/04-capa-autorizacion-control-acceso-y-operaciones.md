# Capa 4 · Autorización, Aislamiento Multi-Tenant, Caja en Vivo y Doble Control

**Versión documentada:** Kuota `v4.7.0`
**Propósito:** Evitar escalamiento de privilegios horizontal (IDOR entre comercios, proveedores o compradores) y vertical (operadores de solo lectura modificando reglas críticas o cajeros viendo saldos), además de garantizar idempotencia estricta ante reintentos concurrentes.

---

## 1. Matriz de roles y fronteras de acceso

| Actor | Credencial exigida | Alcance permitido | Restricción clave |
| --- | --- | --- | --- |
| **Comercio (`MERCHANT`)** | `X-Merchant-Id` + `X-Merchant-Token` + `X-Device-Id` (núcleo) y `Bearer ks1.*` (pagos) | Solo recursos con `merchant_id = req.auth.merchantId` | Cuentas en `DELETION_REQUESTED`/`CLOSED` bloqueadas de inmediato ([merchantContext.ts](../../backend/src/security/merchantContext.ts)) |
| **Proveedor (`PROVIDER`)** | Token propio de proveedor + sesión/PIN para Kuota Payments | Solo pedidos, sucursales y abonos de su `provider_id` | Verificado en `AUTH-05` y `AUTH-06` |
| **Comprador (`BUYER`)** | Sesión propia de comprador (`/api/v1/buyer`) | Solo su perfil, presupuesto, propuestas y pedidos propios | Sin acceso a rutas de comercio ni operaciones |
| **Cajero (`CASHIER`)** | Token revocable `/caja/:token` (`public.cashier_access_tokens`) | Solo stream SSE en vivo de pagos entrantes | `Cache-Control: no-store`, **cero saldos totales ni ajustes**, revocable al instante (`CAJA-01`) |
| **Admin `READ`** | `KUOTA_ADMIN_READ_TOKEN` | Solo `GET /api/v1/internal/*` y `POST /reconciliation/scheduled` | Cualquier otra mutación responde `403 ADMIN_ROLE_FORBIDDEN` (`P1-9`) |
| **Admin `OPS`** | `KUOTA_ADMIN_OPS_TOKEN` | Revisiones de riesgo, reclamos, conciliación, monitoreo | Actor registrado vía `X-Admin-Actor` (no suplantable por body) |
| **Admin `SUPER`** | `KUOTA_ADMIN_TOKEN` | Todas las rutas `/api/v1/internal/*` | Acciones críticas sujetas a **Doble Control** (`requireDualControl`) |

---

## 2. Doble Control (Cuatro Ojos · `P1-9`)

Definido en `requireDualControl` ([guards.ts](../../backend/src/security/guards.ts#L205-L221)):
- Protege operaciones administrativas de alto impacto (modificación de reglas antifraude `PUT /internal/risk/rules/:id`, interruptores de funciones `feature_flags`, revocación masiva de sesiones).
- Cuando está configurado `KUOTA_ADMIN_SECOND_TOKEN` o `KUOTA_REQUIRE_DUAL_CONTROL=1`, exige:
  1. Segundo token válido en `X-Admin-Second-Token` (comparado en tiempo constante con `SHA-256` + `timingSafeEqual`).
  2. Cabecera `X-Admin-Approver` estrictamente **distinta** del `actorId` principal (`403 DUAL_CONTROL_REQUIRED` si falta o coincide).

---

## 3. Idempotencia concurrente y bloqueos serializados (`P1-10`)

Implementada en `resolveIdempotent` ([guards.ts](../../backend/src/security/guards.ts#L43-L126)) sobre `payments.idempotency_keys`:
1. Exige cabecera `Idempotency-Key` (16–80 caracteres alfanuméricos/`_`/`-`) en operaciones de dinero.
2. Calcula `request_hash = SHA-256(METHOD + URL + canonicalJson(body))`.
3. Reserva atómicamente `(merchant_id, idem_key)` con `ON CONFLICT DO NOTHING`.
4. **Si llega un reintento simultáneo mientras el primero aún corre:** espera con promesa en memoria (`inFlightIdem`) y polling breve, luego devuelve la respuesta exacta con `Idempotent-Replayed: true`.
5. **Si alguien reutiliza la misma clave con otro monto o payload:** rechaza inmediatamente con `409 IDEMPOTENCY_KEY_REUSED`.
6. **Serialización de secciones críticas:** `db.lock(key)` usa `pg_advisory_xact_lock(hashtextextended(key, 0))` en PostgreSQL para compras concurrentes, vinculación de dispositivos y encadenado de `audit_log`.

---

## 4. Flujo lógico de autorización e idempotencia

```mermaid
flowchart TD
    A["Petición autenticada"] --> B{"¿Ruta /internal?"}
    B -- Sí --> R["requireAdmin(): SUPER / OPS / READ"]
    R --> RM{"¿READ en método != GET?"}
    RM -- Sí --> E403A["403 ADMIN_ROLE_FORBIDDEN"]
    RM -- No --> DC{"¿Acción crítica (requireDualControl)?"}
    DC -- "Sin 2.º aprobador distinto" --> E403B["403 DUAL_CONTROL_REQUIRED"]
    DC -- OK --> EXEC["Ejecuta y audita con actorId verificado"]
    B -- No --> T["Scoping estricto por merchant_id / provider_id / buyer_id"]
    T --> IDEM{"¿Requiere Idempotency-Key?"}
    IDEM -- No --> EXEC2["Capa 5 · Motor Antifraude y Pagos"]
    IDEM -- Sí --> RES["Reserva en payments.idempotency_keys"]
    RES -- "Mismo hash ya listo" --> REP["Replay cacheado (Idempotent-Replayed: true)"]
    RES -- "Otro payload" --> E409["409 IDEMPOTENCY_KEY_REUSED"]
    RES -- "Nuevo" --> EXEC2
```

---

## 5. Verificación automatizada

- **Estado en producción:** **ACTIVO** (`KUOTA_REQUIRE_DUAL_CONTROL=1`, `KUOTA_ADMIN_SECOND_TOKEN`, `KUOTA_ADMIN_READ_TOKEN` y `KUOTA_ADMIN_OPS_TOKEN` configurados y verificados en Railway).
- **Purga automática TTL (`pruneSecurityTables`):** cada hora elimina registros expirados de `payments.rate_limit_buckets` (>1 h) y `payments.idempotency_keys` (>7 días completados o >15 min atascados) para evitar crecimiento ilimitado de disco.
- **Pentest:** `AUTH-04`, `AUTH-05`, `AUTH-06`, `AUTH-07`, `AUTH-08`, `AUTH-09`, `AUTH-10`, `AUTH-11`, `CAJA-01`. Todos **OK en producción**.
