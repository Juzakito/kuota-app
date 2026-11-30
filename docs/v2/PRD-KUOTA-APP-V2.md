# Kuota App v2 — PRD Consolidado y Estructura de Pantallas (Comercio y Comprador)

**Versión:** 2.0 (Consolidada y corregida)  
**Fecha:** 2026-11-30  
**Autoría base:** @Jean · **Consolidación técnica y consistencia:** Auditoría Kuota v2

> Este documento unifica y corrige las versiones previas (MD original, PDF de 19 páginas, MD corregido y matriz de pendientes APK v2), resolviendo desfases de boletas, terminología, numeración y reglas operativas.

---

## 1. Resumen ejecutivo y decisiones cerradas

La app pasa de dos perfiles de negocio separados (*Emprendedor* y *Proveedor*) a **un solo perfil comercial: Comercio**, más un segundo camino para el usuario final: **Comprador («Quiero comprar»)**.

1. **Perfil único Comercio:** Proveedor y Emprendedor se unifican. La formalidad no es otro perfil sino un **estado** del mismo comercio: entra como **Informal** (DNI/CE, celular, ubicación) y sube a **Formal** registrando su **RUC 10 o 20** desde cualquier candado *«Requiere RUC»*.
2. **Bienvenida bimodal (`A1`):** «Soy comercio» (primario) → `R1`, «Quiero comprar» (secundario) → `U1`, «Ya tengo cuenta» → `A2`.
3. **Crédito congelado (no borrado):** Línea, niveles, cuotas, compra al crédito, Score visible y marketplace de proveedores salen de la navegación activa y aparecen como *«Próximamente»* en **Mis productos (`M1`)**. El código y backend se conservan congelados para la Fase 4 y el **pre-scoring continúa registrando señales en segundo plano**.
4. **Sin ventas manuales ni OCR:** Se eliminan «Venta rápida» y carga OCR. Toda venta en `V1` proviene de un pago verificado real (Validador Yape/Plin, Kuota Payments / POS o Agente).
5. **Agente de venta por WhatsApp (Fase 2 activa):** Atiende pedidos, envía cobros (QR Yape/Plin del comercio o Kuota Payments si es formal), confirma depósitos automáticamente mediante el validador y concilia ventas físicas y online en `V1`.
6. **Boletas automáticas en Kuota Payments (decisión corregida):** El Agente **no emite boletas**. Cada pago confirmado con **Kuota Payments** (sea desde el botón central *Cobrar* o desde el Agente) genera automáticamente su boleta electrónica vía OSE/PSE (solo comercios formales), la envía al cliente por WhatsApp y la registra en **`V2`** y **`V7` (Boletas)** dentro de Ventas. Los datos de facturación se gestionan en **Cuenta → Formalidad (`P3`)**.
7. **Comprador en lista de espera (`U1–U8`):** Se registra con celular, OTP, datos, preferencias de compra, WhatsApp y PIN; accede a su app en modo lista de espera con saldo y agente bloqueados (*Próximamente*) y preferencias editables.

---

## 2. Catálogo de productos y Roadmap

> **Convención de nombres:** **Kuota Payments** es la pasarela de cobros con tarjeta/QR/código y emisión automática de boletas; **Kuota POS** es el producto comercial dentro de la app del comercio impulsado por Kuota Payments.

| Producto | Qué hace | Quién lo usa | Ingreso | Fase | Estado v2 |
| --- | --- | --- | --- | :---: | --- |
| **Validador Yape y Plin** | Detecta cada Yape o Plin recibido en segundo plano y lo valida con notificación y sonido | Informal y formal | Gratis | 1 | **Activo** |
| **Kuota POS** *(Kuota Payments)* | Acepta tarjetas/QR/código de pago al 1 % + IGV (mín. S/ 4.50 + IGV = S/ 5.31), liquidación en 48 h hábiles y **boleta electrónica automática** al confirmarse cada pago | Solo formal (RUC) | Revenue 2 | 1 | **Activo** |
| **Agente de venta WhatsApp** | Atiende clientes por WhatsApp, confirma pagos con QR Yape/Plin del comercio o con Kuota Payments (si es formal) y concilia ventas físicas y online | Informal (QR Yape/Plin) y formal (completo) | Revenue 1 | 2 | **Activo (nuevo)** |
| **Tienda Agentic Commerce** | Tienda web en un clic con Kuota Payments, catálogo compartible por WhatsApp y venta a agentes de IA | Solo formal (RUC) | Revenue 1 plus | 3 | Próximamente |
| **BNPL diario** | Pago diferido del mismo día a costo 0; si no se paga pasa a préstamo; el periodo de gracia crece con buen comportamiento | Informal y formal | Interés | 4 | Próximamente |
| **Crédito por niveles** | Línea rotativa creciente por nivel basada en ventas validadas y pre-scoring | Informal y formal (montos mayores) | Interés | 4 | Próximamente |

```mermaid
flowchart LR
    F1["Fase 1 · Pasarela (Activo)\nKuota POS 1% · Boleta automática\nValidador Yape/Plin · Formalización RUC"]
    F2["Fase 2 · Agente de venta (Activo nuevo)\nAgente WhatsApp · Confirma pagos\nCobra QR / Kuota Payments · Concilia ventas"]
    F3["Fase 3 · Agentic Commerce (Próximamente)\nTienda en un clic · Catálogo WhatsApp\nVende a agentes de IA"]
    F4["Fase 4 · Crédito (Próximamente)\nBNPL diario costo 0\nCrédito por niveles (pre-scoring)"]
    F1 --> F2 --> F3 --> F4
```

---

## 3. Mapa de navegación v2 (corregido)

```mermaid
flowchart TD
    A1["A1 Bienvenida\n«Soy comercio» | «Quiero comprar» | «Ya tengo cuenta»"]
    A2["A2 Login (Celular + PIN)"]
    A3["A3 Elige cómo entrar\n«Mi comercio» o «Mis compras»"]

    R["Registro Comercio Informal\nR1 Celular → A4 OTP → R2 DNI/selfie\nR3 Negocio → R4 GPS → R5 Validador → A5-A6 PIN → R6 Listo"]
    U["Registro Comprador\nU1 Celular → A4 OTP → U2 Datos\nU3 Preferencias → U4 WhatsApp → A5-A6 PIN → U5 En lista"]

    APP_C["App del Comercio\nBarra: Inicio I1 · Ventas V1 · Cobrar K2-K5 · Agente G3 · Cuenta P1\nI1 → Mis productos M1 → M2 → M3\nV1 → V2 Detalle · V5 Catálogo · V6 Aviso · V7 Boletas · L1 Liquidaciones\nG3 → G4-G5 Chats · G6 Por confirmar · G8 Enviar cobro · G9 Ajustes"]
    APP_U["App del Comprador (Lista de espera)\nU6 Inicio (Saldo y Agente con candado)\nU7 Mis preferencias (editable) · U8 Cuenta"]
    FORM["Formalización F1–F6 (RUC 10/20 + SUNAT + Cuenta de abono)\nDesbloquea Kuota POS, Boletas automáticas y Tienda"]

    A1 -->|"Soy comercio"| R --> APP_C
    A1 -->|"Quiero comprar"| U --> APP_U
    A1 -->|"Ya tengo cuenta"| A2 --> A3
    A3 --> APP_C
    A3 --> APP_U
    APP_C -->|"Candado «Requiere RUC» / Banner / P3 / R6"| FORM
    FORM -->|"Vuelve como Formal"| APP_C
```

---

## 4. Inventario de pantallas activas v2

> **Nota sobre numeración preservada:** Se conservan los códigos de referencia del documento corregido (`V1, V2, V5, V6, V7` y `G1–G6, G8–G9`). `V3`/`V4` correspondían a flujos descartados (venta manual/OCR) y `G7` se reubicó a `V7` al pasar la emisión de boletas a Kuota Payments.

### 4.1 Acceso (`A1–A7`)
- **`A1` Bienvenida:** Propuesta en una línea, «Soy comercio» (primario → `R1`), «Quiero comprar» (secundario → `U1`), «Ya tengo cuenta» → `A2`, enlaces reales a Términos y Privacidad.
- **`A2` Login:** Celular + PIN (6 dígitos). 5 errores → bloqueo unificado de **5 minutos** (`APK-069`). Cierre total limpia tokens y estado (`BUG-03`).
- **`A3` Elige cómo entrar:** «Mi comercio» / «Mis compras» (solo si el celular tiene cuenta de comercio y comprador).
- **`A4` Verificar celular:** Código OTP de 6 dígitos por SMS o WhatsApp (TTL 10 min, máx. 5 intentos).
- **`A5–A6` Crear / Confirmar PIN:** Teclado numérico 6 dígitos con validación de PIN débil.
- **`A7` Ingresar PIN:** Step-up para cobrar con POS, cambiar cuenta de abono, subir límites y reabrir tras inactividad.

### 4.2 Registro Comercio Informal (`R1–R6`) y Matriz de Formalidad
- **`R1` Tu celular** (+51) → `A4` OTP → **`R2` Tus datos** (DNI/CE, nombre completo, selfie/KYC) → **`R3` Tu negocio** (nombre, rubro, antigüedad) → **`R4` Tu ubicación** (GPS + zona + dirección/puesto + distrito) → **`R5` Activa el validador** (consentimiento explícito Google Play + acceso a notificaciones Android + guía batería) → `A5–A6` PIN → **`R6` Tu comercio está listo** (chip «Informal», resumen de funciones activas, «Ir a mi inicio» → `I1` y «Formalizar mi negocio» → `F1`).
- **Regla de UI:** Todo producto/función exclusivo de formales es **visible con candado y chip «Requiere RUC»**; tocarlo abre `F1`.

### 4.3 Inicio y Barra Inferior (`I1`)
- **Barra inferior:** `Inicio` · `Ventas` · **`Cobrar`** (botón central directo a cobro POS con tarjeta; sin menú intermedio) · `Agente` · `Cuenta`.
- **Bloques de `I1`:**
  1. Encabezado (avatar, saludo según hora Lima, nombre del negocio, chip «Informal» o «Formal · RUC …», campana → `P11`).
  2. Alerta roja fija si el Validador Yape/Plin está apagado o sin permiso (con «Activar» y guía de batería).
  3. Tarjeta principal **Ventas de hoy** (total, desglose Yape/Plin validados, Kuota Payments, Agente; si es formal, «Te llega en 48 h: S/ X»; toque → `V1`).
  4. Accesos rápidos (4): Cobrar con tarjeta → `K2`/`F1`/`M2`, Mi agente → `G3`, Mis ventas → `V1`, Mis productos → `M1`.
  5. Tarjeta **Mis productos** («3 activos · 3 próximamente» → `M1`).
  6. **Últimas ventas** (5 recientes con canal, monto, hora y chip Validada/Pendiente; «Ver todas» → `V1`).
  7. Banner **«Formalízate»** (solo informales → `F1`).
  8. Banner del **próximo taller** de mentorías y formalización.

### 4.4 Mis productos (`M1–M3`)
- **`M1` Vitrina:** 3 secciones (*En uso*, *Disponibles para ti*, *Próximamente*) con chips `Activo`, `Disponible`, `Requiere RUC`, `Próximamente`.
- **`M2` Ficha de producto:** Plantilla única (3 viñetas, para quién es, precio/comisión, requisitos, reglas BNPL/Crédito en fichas futuras) y botón contextual («Configurar», «Activar» → `M3`, «Formalizar mi negocio» → `F1`, «Avísame cuando llegue» que persiste demanda).
- **`M3` Planes y activación:** Chips horizontales de planes + selector Mensual/Anual (beneficio **implementación presencial** solo en plan anual):
  - **Kuota POS Basic:** S/ 80.00 + IGV/mes + 1 % + IGV por cobro (mín. S/ 4.50 + IGV = S/ 5.31), hasta S/ 5,000/tx.
  - **Kuota POS Pro:** S/ 120.00 + IGV/mes + 1 % + IGV por cobro (mín. S/ 4.50 + IGV = S/ 5.31), > S/ 5,000/tx, cobranza masiva, 5 usuarios.
  - **Agente QR:** S/ 17/mes (US$ 5 · TC S/ 3.40), hasta 150 conversaciones/mes.
  - **Agente + Tienda:** S/ 337/mes (US$ 99 · TC S/ 3.40), tienda web (al abrir Fase 3) y > 1,500 conversaciones/mes.

### 4.5 Ventas, Conciliación y Boletas (`V1, V2, V5, V6, V7, L1`)
- **`V1` Ventas:** Selector Hoy / Semana / Mes, desglose por canal (Yape, Plin, Kuota Payments, Agente WhatsApp) y estado (Validada / Pendiente), búsqueda y filtros (canal, estado, físico/online). Sin venta manual ni Score.
- **`V2` Detalle de venta:** Monto, canal, fecha/hora, cliente/pagador, producto de catálogo, operación y, si fue con Kuota Payments (formal), **boleta electrónica automática** con descarga y reenvío.
- **`V5` Mi catálogo:** Tabla editable de dos columnas (producto y precio, máx. 50 ítems). Alimenta al Agente y a la futura Tienda.
- **`V6` Aviso de pago validado:** Notificación/banner con sonido («Te yapearon S/ 25.00 · Validado») con navegación a `V2`.
- **`V7` Boletas:** Solo formal (informales ven candado «Requiere RUC» → `F1`). Lista de boletas generadas automáticamente por Kuota Payments con número de serie/correlativo, cliente, monto, fecha, descarga y reenvío.
- **`L1` Liquidaciones:** Abonos a 48 h hábiles por fecha con bruto, comisión, IGV, neto, cuenta destino y estado (`Programado` / `Abonado`).

### 4.6 Agente de Venta por WhatsApp (`G1–G6, G8–G9`)
- **`G1` Conecta tu WhatsApp:** Número de WhatsApp Business y vinculación con código o QR.
- **`G2` Configura tu agente:** Nombre, tono, horario de atención, catálogo (`V5`) y medios de pago (QR Yape/Plin del comercio; Kuota Payments si es formal). *Sin configuración de boletas.*
- **`G3` Mi agente (pestaña):** Interruptor En línea / Pausado, contador mensual de conversaciones vs. tope del plan, conversaciones hoy, ventas cerradas, pagos confirmados y pendientes, accesos a `G4`, `G6`, `G8`, `G9`.
- **`G4` Conversaciones / `G5` Detalle:** Lista con estados (`Pidiendo`, `Esperando pago`, `Pagado`, `Necesita ayuda`), chat completo, resumen del pedido y botón «Tomar la conversación» / «Devolver al agente».
- **`G6` Pagos por confirmar:** Cobros emitidos pendientes de abono. Se concilian **automáticamente** al detectarse el pago (Validador o Kuota Payments); solo admite «Anular» manualmente.
- **`G8` Enviar cobro por WhatsApp:** Cliente, monto o ítems del catálogo; informal envía QR Yape/Plin; formal elige entre QR Yape/Plin o Kuota Payments.
- **`G9` Ajustes del agente:** Edición de `G2`, pausa y desconexión de WhatsApp.

### 4.7 Formalización (`F1–F6`) y Kuota POS (`K1–K6`)
- **`F1`–`F6`:** Beneficios/requisitos → `F2` RUC 11 dígitos + consulta SUNAT (+ DNI rep. legal si RUC 20) → `F3` Validando («No cierres esta pantalla») / `F3b` Rechazo con motivo claro (sigue informal) → `F4` Dirección fiscal vs. ubicación `R4` → `F5` Cuenta de abono (banco, tipo, CCI + PIN `A7`) → `F6` ¡Ya eres formal! (chip Formal, ahorro estimado vs. 3.45 % POS tradicional, «Activar Kuota POS» → `M3` / «Ir al inicio» → `I1`).
- **`K1`–`K6`:** Flujo de cobro POS (solo formal con plan activo + PIN). En `K5` (Pago recibido): aviso con sonido y confirmación de **boleta automática generada y enviada por WhatsApp** (`V2`/`V7`). Toda simulación muestra etiqueta explícita **«Simulado · sandbox»**.

### 4.8 Cuenta y Ajustes (`P1–P11`)
- **`P1`** Encabezado con nombre del negocio y chip de formalidad.
- **`P2`** Negocio · Datos y ubicación (editable contra API).
- **`P3`** Negocio · Formalidad (Informal → `F1`; Formal → RUC, razón social, estado SUNAT y **datos de facturación para boletas automáticas**).
- **`V5`** Negocio · Mi catálogo.
- **`P4`** Productos · Mis productos y suscripciones (`M1` + gestión de planes activos).
- **`P5`** Productos · Facturas de Kuota (comprobantes de comisiones y suscripciones).
- **`P6`** Cobros · Cuenta de abono (solo formal; cambiar pide PIN).
- **`P7`** Permisos · Validador Yape y Plin (estado, guía de batería Android y activación).
- **`P8`** Seguridad · Cambiar PIN.
- **`P9`** Seguridad · Dispositivos, cerrar sesión total y **solicitud de eliminación de cuenta (Ley 29733 / Google Play)**.
- **`P10`** Notificaciones (5 interruptores: pagos validados, cobros POS, agente, liquidaciones, novedades).
- **`P11`** Centro de notificaciones (bandeja con leído/no leído desde la campana).
- **Legal y soporte:** Términos, Privacidad (Ley 29733), Libro de Reclamaciones Virtual y Soporte WhatsApp.

### 4.9 Comprador · «Quiero comprar» (`U1–U8`)
- **`U1`** Celular (+51) → `A4` OTP → **`U2`** Datos (nombre y correo opcional) → **`U3`** Preferencias de compra (categorías, marcas/gustos, presupuesto/restricciones, frecuencia) → **`U4`** Autorizar WhatsApp → `A5–A6` PIN → **`U5`** Ya estás en la lista → **`U6`** Inicio del comprador (chip «En lista de espera», tarjetas `Mi saldo` y `Mi agente de compras` con candado «Próximamente», y `Mis preferencias` activa) · **`U7`** Preferencias editables · **`U8`** Cuenta (datos, WhatsApp, PIN, cerrar sesión, eliminar cuenta, legal).

---

## 5. Decisiones recomendadas para preguntas abiertas e inconsistencias

| # | Tema | Decisión / Valor adoptado en v2 | Pendiente de ratificación de negocio / legal |
| :---: | --- | --- | --- |
| 1 | Comisión Kuota Payments (`APK-017`) | **1 % + IGV**, comisión mínima **S/ 4.50 + IGV (S/ 5.31)** — cubre costo 360pay (S/ 3.82) | Confirmar si el copy comercial dirá «mín. S/ 4.50 + IGV» o «mín. S/ 5.31 inc. IGV» |
| 2 | Plan anual del Agente y tope de 150 convs | Plan anual con **2 meses gratis** (10× mensual: S/ 170/año Agente QR; S/ 3,370/año Agente + Tienda) + implementación presencial. Al superar 150 convs: pausa amable con aviso y opción de upgrade. | Ratificar tarifa anual exacta, si precios del agente incluyen IGV, y comportamiento comercial de *Agente + Tienda* antes de Fase 3 |
| 3 | Bloqueo de PIN (`APK-069`) | Unificado en **5 intentos / 5 minutos** en login, step-up y recuperación | Cerrado en código |
| 4 | Emisión de boletas (`V2-014`) | **Decidido:** Kuota Payments emite automáticamente al confirmar pago (solo formales); proveedor OSE/PSE vía adaptador | Elegir proveedor productivo (Nubefact / Bsale / Facturalo), costo por comprobante y si emitirá facturas además de boletas |
| 5 | Agente del comercio informal | Toma pedidos con `V5 Mi catálogo`, envía su QR Yape/Plin y confirma pagos automáticamente vía Validador | Confirmar si se restringe catálogo en plan gratis/informal |
| 6 | Selfie en registro informal (`R2`) | Se mantiene en `R2` para trazabilidad y pre-scoring limpio | Evaluar mover KYC biométrico al momento de formalizar (`F3`) si se requiere menor fricción |
| 7 | Un celular con dos cuentas (`A3`) | **Soportado:** un mismo número puede tener cuenta Comercio y cuenta Comprador; elige en `A3` | Ratificado en implementación |
| 8 | Saldo del comprador (Fase futura) | Compra de saldo tipo videojuego (sin retiro ni transferencia P2P) | Opinión legal formal ante normativa SBS de dinero electrónico antes de abrir la lista |
| 9 | iOS (`APK-077`) | Comercio requiere Android para Validador Yape/Plin; iOS priorizado para la app del Comprador | Planificar compilación Capacitor iOS al abrir lista de espera |
| 10 | Productos de crédito visibles | Visibles como «Próximamente» en `M1` con botón «Avísame cuando llegue» | Puede ocultarse vía feature flag si se decide antes de lanzamiento |
