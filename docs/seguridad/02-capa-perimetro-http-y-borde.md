# Capa 2 · Perímetro HTTP, Cabeceras, CORS y Rate Limiting Distribuido

**Versión documentada:** Kuota `v4.7.0`
**Propósito:** Filtrar tráfico abusivo, ataques de denegación de servicio por carga útil, clickjacking, XSS en páginas públicas (`/pay`, `/caja`, `/t`, `/ops`) y fuerza bruta distribuida antes de que una petición toque lógica de negocio o identidad.

---

## 1. Controles de borde en `backend/src/app.ts`

Todas las peticiones HTTP que ingresan al backend Express 5 atraviesan esta tubería en orden estricto:

1. **Identificación real de IP detrás de proxy (`trust proxy`):**
   - Activo automáticamente en Railway (`app.set('trust proxy', 1)`), garantizando que `req.ip` sea la IP del cliente y no la del balanceador (evita que los límites de tasa se agoten globalmente y asegura IPs reales en la bitácora).
2. **Trazabilidad y observabilidad sin PII (`requestTracing` + `serverErrorTracker`):**
   - Asigna `X-Request-Id` a cada petición ([observability.ts](../../backend/src/security/observability.ts)) y monitorea errores `5xx` sin guardar encabezados ni cuerpos ([errorMonitor.service.ts](../../backend/src/services/errorMonitor.service.ts)).
3. **Eliminación de fingerprinting y cabeceras de seguridad obligatorias:**
   - `app.disable('x-powered-by')`
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: no-referrer`
   - `X-Frame-Options: DENY`
   - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` *(las vistas HTML `/pay`, `/caja`, `/t`, `/ops` aplican su propia CSP estricta)*
   - `Cache-Control: no-store`
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains` *(en producción)*
4. **CORS estricto por lista blanca (`KUOTA_CORS_ORIGINS`):**
   - Sin comodines (`*`). Acepta únicamente orígenes explícitos de `KUOTA_CORS_ORIGINS` y `https://localhost` (WebView Capacitor). En desarrollo permite IPs privadas RFC1918; en producción solo orígenes explícitos ([config.ts](../../backend/src/security/config.ts)).
   - Expone únicamente las cabeceras `Idempotent-Replayed`, `Retry-After` y `X-Request-Id`.
5. **Límite de tamaño de carga útil (`HDR-05`) y captura de `rawBody`:**
   - Límite global estricto de **`128 KB`** (`413 PAYLOAD_TOO_LARGE` en exceso), ampliado a **`1500 KB`** únicamente en rutas `*/avatar`.
   - Conserva `req.rawBody` intacto en bytes para verificación criptográfica HMAC de webhooks (360pay, Openpay, Didit, Meta/OpenWA).
6. **Rate Limiting Distribuido en PostgreSQL (`P1-7`):**
   - Implementado en [guards.ts](../../backend/src/security/guards.ts) mediante `INSERT ... ON CONFLICT DO UPDATE` atómico sobre `payments.rate_limit_buckets`, compartido entre todas las réplicas de Railway (sin dependencia de memoria local).
   - Límite global `/api/v1`: **`600 req/min` por IP** (`429 RATE_LIMITED` + cabecera `Retry-After`).
   - Límites finos por ruta crítica: login/PIN, recuperación de PIN, consulta de contactos, webhooks (`300–600/min`), creación de links y agentes WhatsApp ([routes/security/limiters.ts](../../backend/src/routes/security/limiters.ts), [routes/agent/limiters.ts](../../backend/src/routes/agent/limiters.ts)).
7. **Versionado mínimo de cliente (`D6`):**
   - Si `KUOTA_MIN_APP_VERSION_CODE > 0`, rechaza versiones antiguas con `426 APP_UPDATE_REQUIRED` (excepto `/health` y `/health/deep`).
8. **Blindaje de rutas internas y divulgación responsable:**
   - `/api/v1/dev` solo se monta si `!config.isProd` (`HDR-06`).
   - `/robots.txt` bloquea `/ops` y `/api/`; `/ops` envía `X-Robots-Tag: noindex` + `X-Frame-Options: DENY` (`SEO-01`).
   - `/.well-known/security.txt` publicado según RFC 9116 (`D13`).

---

## 2. Flujo lógico del perímetro

```mermaid
flowchart LR
    REQ["HTTP Request"] --> TP["trust proxy + X-Request-Id"]
    TP --> HDR["Cabeceras: HSTS, CSP, X-Frame-Options DENY, no-store"]
    HDR --> CORS{"¿Origin permitido?"}
    CORS -- No --> E403["CORS bloqueado"]
    CORS -- Sí --> SIZE{"¿Body <= 128 KB?"}
    SIZE -- No --> E413["413 PAYLOAD_TOO_LARGE"]
    SIZE -- Sí --> RL{"payments.rate_limit_buckets"}
    RL -- Excedido --> E429["429 RATE_LIMITED + Retry-After"]
    RL -- OK --> VER{"¿VersionCode >= Min?"}
    VER -- No --> E426["426 APP_UPDATE_REQUIRED"]
    VER -- Sí --> AUTH["Capa 3 · Autenticación y Sesiones"]
```

---

## 3. Verificación automatizada

- **Pentest (`security-tests/pentest.mjs`):** `HDR-01` (cabeceras), `HDR-02` (CORS), `HDR-03` (CSP `/pay`), `HDR-04` (sin stack traces), `HDR-05` (`413` > 128 KB), `HDR-06` (`/dev` cerrado), `SEO-01` (`robots.txt` + `/ops` `noindex`), `INJ-01`..`INJ-05` (SQLi y tipos malformados). Todos **OK en producción**.
