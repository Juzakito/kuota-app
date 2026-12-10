# Arquitectura de Kuota Agentic Commerce (v5.8)

> Documento técnico-ejecutivo listo para compartir con socios, inversionistas y equipos de integración (Google Drive / Portal Técnico).

![Arquitectura de Kuota Agentic Commerce v5.8](auditoria-archify/assets/arquitectura-agentic-commerce.jpg)

---

## 1. Tesis arquitectónica: Comercio con Agentes de IA sin Custodia de Fondos

Kuota Agentic Commerce convierte cualquier catálogo de un comercio peruano (MYPE formal o informal) en una tienda operable simultáneamente por **personas** (Web `/t/:slug`, WhatsApp) y **agentes de IA externos** (Claude, ChatGPT, Gemini, Cursor) sobre **una única fuente de verdad transaccional** en PostgreSQL.

- **Cero custodia (Modo A):** Kuota nunca retiene dinero en cuentas propias; la pasarela (360 Pay) recauda y liquida directamente a la cuenta bancaria (CCI) del comercio en 48 h hábiles.
- **Un solo núcleo (`Vercel Fluid Compute` · Node.js 22 + Express 5 + TypeScript):** elimina desincronizaciones entre la App Android, Kuota Studio, la tienda web y los agentes IA.

---

## 2. Los 5 Pilares del Núcleo Agéntico

### Pilar 1 · Descubrimiento Estándar (`UCP`)
- **Endpoint público:** `GET /.well-known/ucp` y `GET /t/:slug/agent-manifest.json`.
- **Propósito:** permite que cualquier agente o directorio descubra de forma determinista el catálogo, monedas (`PEN`), métodos de entrega, capacidades MCP y política de cobro sin custodia del comercio.

### Pilar 2 · Servidor MCP Streamable HTTP (`25 herramientas`) + OAuth 2.1 (`PKCE`)
- **Protocolo:** MCP `2025-06-18` sobre Streamable HTTP.
- **Endpoints:**
  - `/mcp` y `/api/v1/mcp`: herramientas públicas de descubrimiento, búsqueda semántica, cotización de carrito y checkout.
  - `/mcp/store` y `/mcp/merchant`: gestión completa de la tienda por el dueño desde cualquier LLM (crear/editar/borrar productos, carga masiva, subida de fotos, gestionar pedidos) protegida con **OAuth 2.1 + PKCE (`S256`)**, registro dinámico (`RFC 7591`) y metadatos (`RFC 9728` / `RFC 8414`).
- **Seguridad:** tokens con prefijos segregados (`kmc_` comercio, `kbm_` comprador BYO-Agent, `kmr_` refresh con revocación en cascada) e `idempotency_key` persistente en operaciones de escritura.

### Pilar 3 · Búsqueda Semántica Vectorial Híbrida + Reserva Atómica de Stock
- **Motor de catálogo:** combina similitud vectorial en PostgreSQL + búsqueda léxica/sinónimos (`Hybrid Vector + FTS`) para responder consultas naturales (*"regalo para invierno bajo S/ 90"*).
- **Anti-sobreventa:** cada checkout reserva unidades en `reserved_stock` dentro de una transacción con lock (`db.tx()` + `db.lock()`). Un **Reaper programado (`Vercel Schedules` cada 15 min)** con `pg_try_advisory_xact_lock` libera automáticamente el stock de pedidos expirados o abandonados.

### Pilar 4 · Mandatos Criptográficos AP2 (Comercio Autónomo Seguro)
- **Flujo comprador:** el comprador define límites de presupuesto y reglas con su PIN; al delegar compras a un agente, Kuota emite un **mandato AP2 firmado** verificable por monto, comercio y expiración.
- **Trazabilidad:** cada decisión y transición queda registrada en la bitácora encadenada con **HMAC-SHA256**.

### Pilar 5 · Naked Commerce WhatsApp (`Agente IA v5.6`) + Visión OCR Anti-Fraude
- **Cerebro conversacional:** personalización automática por comercio (rubro, lema, promociones vigentes, política de cambios y zonas de entrega), memoria multi-turno de **12 mensajes**, preservación de variantes (talla/color), cotizador `cantidad × precio + delivery` y seguimiento real de pedidos.
- **Resiliencia LLM:** cascada automática `Gemini → OpenAI → SMART_LOCAL v5.6` para operar 24/7 sin caídas.
- **Conciliación y Visión OCR:** cruza pagos en vivo desde el **Validador Kotlin Android (Yape/Plin)** y analiza capturas de vouchers por WhatsApp con Visión IA + huella binaria **`image_sha256`** para rechazar comprobantes duplicados o alterados.

---

## 3. Flujo Completo de una Venta Agéntica (End-to-End)

1. **Descubrimiento:** El agente (o cliente en WhatsApp / Web) descubre la tienda en `/.well-known/ucp` o `/t/:slug`.
2. **Búsqueda y cotización:** Consulta productos con stock real vía MCP (`catalog_search` / `cart_quote`) o lenguaje natural en WhatsApp.
3. **Reserva atómica:** Al confirmar, Kuota bloquea el inventario (`reserved_stock`) y crea el `store_order` con vencimiento controlado.
4. **Cobro sin custodia:** Genera instrucción 360 Pay (código/QR) o ejecuta mandato AP2; en pagos Yape/Plin, el validador Android concilia al instante.
5. **Cumplimiento y tiempo real:** Emite automáticamente la **boleta electrónica SUNAT**, dispara `PG LISTEN/NOTIFY` (`kuota_realtime_events`) y notifica en `<100 ms` por **SSE** a la App Android, el Widget y la Caja en Vivo (`/caja/:token`).

---

## 4. Planes y Monetización Asociados (v5.8)

- **KuotaPay (comercios formales con RUC):**
  - **Freemium (`S/ 0`):** hasta 3 ventas/día, facturación automática, 1 usuario.
  - **Basic (`S/ 80 + IGV/mes` · `S/ 0` en dic. Early Adopter):** 1 usuario, hasta S/ 5,000/tx, liquidación 48 h hábiles, validación Yape/Plin unificada.
  - **Pro (`S/ 120 + IGV/mes` · `S/ 0` en dic. Early Adopter):** sin tope por transacción, cobranza masiva con recordatorios automáticos, hasta 5 usuarios y múltiples QRs por sede.
  - *Comisión transaccional:* `1 % + IGV` (mín. `S/ 4.50 + IGV`) frente al `3.45 %` de POS tradicionales.
- **Agentes WhatsApp:** **Agente QR** desde `US$ 5/mes` (`S/ 17`, funciona incluso sin riel bancario validando Yape/Plin) y **Agente + Tienda** (`US$ 99/mes`, `+1,500` conversaciones + tienda agéntica completa).
