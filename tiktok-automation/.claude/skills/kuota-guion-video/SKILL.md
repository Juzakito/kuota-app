---
name: kuota-guion-video
description: Use when the user asks to write a script or guion for a short social media video (TikTok, Reels, Shorts) for Kuota, or says "redacta el guion", "guion para video", "escribe el video de X", "camino del héroe", /kuota-guion-video. Writes a 45–75 s Sci-Fi Sitcom Toon comedy sketch, shot by shot, with the fixed cast (Pepe, Carla and Rocki, the brand mascot) that teaches ONE money or business lesson to a Peruvian mype owner, following the hero's journey with hooks and pattern interrupts.
---

# Guion de video corto Kuota · Camino del héroe

Cada video es un sketch cómico de **45–75 s** que enseña **una sola lección** (presupuesto, flujo de caja, precios, deudas, impuestos…) a un emprendedor peruano. La historia sigue el camino del héroe y se mantiene viva con un estímulo nuevo cada 3–5 s.

Antes de escribir, lee [ejemplo-presupuesto.md](ejemplo-presupuesto.md): es el guion modelo con el nivel de ritmo y humor esperado.

## Elenco fijo

Son los personajes de `personajes/` (`pepe/`, `carla/`, `Rocki/`; lee su `PERSONAJE.md` si necesitas más detalle). Respeta su forma de actuar:

| Personaje | Rol en la historia | Cómo actúa |
|---|---|---|
| **Pepe** | El héroe: emprendedor con un problema real. | Inexpresivo, reacciona tarde y con lo mínimo. El chiste es su cara de "ajá" frente al caos. Su cadena de oro suena al moverse. |
| **Carla** | La emprendedora que ya lo hace bien (el espejo del héroe). | Segura, sarcástica, mira el teléfono en vez de a quien le habla. Frases cortas y secas, remata con silencio. |
| **Rocki** | El mentor y el **personaje de marca de Kuota** (gallito de las rocas). | Intenso, ruidoso, puños en la cintura, celebra y exagera todo. Entra siempre de forma absurda. Su "¡KRAA!" es la firma sonora de la marca. |

Los roles pueden rotar (Carla puede ser la heroína) si el tema lo pide; Rocki siempre es el mentor, aparece en todos los videos y es quien dice el CTA.

### Extras

Cajera, proveedor, cliente, cobrador, etc. Pueden salir de frente y con rostro, pero:

- **Notablemente distintos al elenco fijo:** otra silueta, otra altura, otro peinado y colores fuera de las paletas de Pepe (verde), Carla (rosa) y Rocki (naranja). Nadie debe confundirlos con un principal ni en un plano de 1 s.
- **Rasgos y estilo peruanos reconocibles**, como un tipo de persona que el público ubica al toque. Ejemplos: el pituco manyado, blanco, rubio, con lentes de running; el jovencito con los jeans más sueltos que existen y un polo boxy fit para andar a la moda; la tía del mercado con mandil y canasta; el cobrador de combi con su monedero.
- Se describe en una línea en el **Elenco** del encabezado (rasgos, ropa, un tic), y no tiene más de 2 líneas de diálogo: el foco es del elenco fijo.
- Caricatura cariñosa: el chiste es la actitud, nunca el color de piel, el origen ni el físico de la persona.

## Estructura: 7 fases

| Fase | Tiempo aprox. | Qué pasa | Cierra con |
|---|---|---|---|
| 1. **Juegos iniciales** | 0–10 s | El héroe en su día a día, y algo sale mal de forma visual en el segundo 0 (HOOK). | Una interrupción de patrón. |
| 2. **El héroe confirma su deseo** | 10–14 s | Dice en una línea qué quiere (reponer, crecer, pagar su deuda). | Una meta en pantalla. |
| 3. **Problema** | 14–34 s | Por qué no lo logra. Aparece el espejo (Carla) y el mentor (Rocki). Un *flashback* corto muestra el error. | Un micro hook (pregunta sin responder). |
| 4. **Giro de trama** | 34–40 s | La revelación: el problema no es externo, es lo que él hace. El héroe pone su excusa y el mentor la rompe. | El héroe pide ayuda ("¿y cómo se hace?"). |
| 5. **Advice** | 40–53 s | El consejo en 2 o 3 pasos con números **reales y en soles**. Cada cifra aparece en pantalla con un golpe. | La cifra clave, grande. |
| 6. **El héroe lo alcanza** | 53–56 s | Lo aplica y supera una tentación (gasto, descuento dudoso, préstamo). | Corte de tiempo ("3 MESES DESPUÉS"). |
| 7. **Cómo luce la vida después** | 56–65 s | La misma escena del inicio, pero ahora sale bien. | Remate (*callback*) + CTA opcional. |

## Kit dopamina (obligatorio)

- **Hook en el segundo 0:** imagen o sonido que ya cuenta el problema (pantalla roja, algo que se cae, un grito). Nada de saludos ni presentaciones.
- **Interrupción de patrón cada 3–5 s:** *crash zoom*, entrada absurda, *flashback*, objeto gigante, corte a negro, cambio de plano. Si pasan 5 s sin una, agrega una.
- **Micro hooks:** cada fase termina con algo abierto (una pregunta, un "…¿pre-qué?", una amenaza de cero) que obliga a ver la siguiente.
- **Al menos 2 sucesos graciosos:** físicos (tropiezo, explosión de ropa) o de personaje (Carla ni se inmuta, Pepe responde con una sílaba).
- **Callback final:** algo del inicio vuelve al final, al revés (el POS que rechazaba ahora aprueba).
- **Texto en pantalla:** máximo 5 palabras por cartel, con números y emojis. Los números del consejo siempre en pantalla.
- **SFX en cada golpe:** bips, dings, trombón triste, ¡KRAA!, cadena, caja registradora.

## Estilo visual: Sci-Fi Sitcom Toon (Lemo-Opuscar + Kuota Toon)

Referencia técnica: `engine/lemo-opuscar/styles/scifi-toon/STYLE.md` y motor de producción dual-aspect `engine/kuota-toon/`. Todo guion se escribe para ese estilo y se renderiza automáticamente con `node engine/pipeline/auto_tiktok.mjs --script Videos_redes/Guiones/<slug>.md --format tiktok`:

- **Formato:** **1080×1920 (9:16 TikTok/Reels/Shorts, por defecto)** y **1920×1080 (16:9 horizontal)**, 24 fps, personajes animados a 12 fps con *line boil* constante. Contorno casi negro (`#1b1422`) de grosor constante, colores planos, sombras duras, ojos blancos grandes.
- **Zonas seguras de TikTok (9:16):** etiquetas de mundo arriba (`y >= 156 px`), subtítulos centrados en zona segura sobre la barra inferior de TikTok, nunca texto recortado por los botones derechos.
- **Una paleta por lugar o "mundo":** define en el encabezado la paleta de la locación principal y la de cada mundo, flashback o fantasía. La paleta nueva es la que avisa al espectador que cambió el lugar.
- **Un dispositivo:** un objeto cotidiano del negocio (POS, caja, balanza, celular) es lo único que brilla y abre los mundos o portales.
- **Comedia de diálogo:** un dúo que se contrapone (Pepe inexpresivo frente a Rocki exagerado). Después de cada imagen absurda va un primer plano de reacción.
- **Movimientos propios del estilo:**
  - Regla de tres que pasa a ráfaga: 2 mundos lentos y luego 4–6 mundos de 1 s o menos con la misma respuesta en cada tiempo.
  - Silencio después del giro (2–3 s, solo sonido de ambiente).
  - Un mundo sospechosamente normal.
  - Callback con el mismo encuadre del inicio.
- **Etiquetas de mundo:** `MUNDO 1: …` en una barra tipo terminal arriba a la izquierda. En la ráfaga, el nombre del mundo va en letras grandes arriba al centro.
- **Subtítulos:** Baloo 2 ExtraBold blanco con borde negro, con la píldora del hablante en su color (Carla `#ff6f91`, Pepe `#1f9a52`, Rocki `#f2541b`).
- **Cartel de título al final:** el título del video en letras gruesas mostaza y crema, con el elenco abajo, mantenido 4 s o más.

## Planos (explícitos en cada escena)

Cada fila del guion es **un plano**. Al empezar, la fila dice qué tipo de plano es y cómo se entra en él. Si cambia el encuadre, es una fila nueva.

| Plano | Para qué |
|---|---|
| **Plano general** | Ubicar la locación, entradas y salidas, gags físicos. |
| **Plano a dos** | Diálogo entre dos personajes (el plano base de la sitcom). |
| **Primer plano** | La línea importante de un personaje. |
| **Primer plano de reacción** | La cara de alguien justo después de algo absurdo, sin diálogo o con una sílaba. |
| **Inserto / plano detalle** | Un objeto: el POS, un número, el teléfono, el dispositivo. |
| **Plano con sacudida** | Pánico o gritos. |
| **Empuje lento** | Sobre un plano quieto, durante el silencio. |

| Transición | Cuándo usarla |
|---|---|
| **Corte seco** | La transición por defecto entre planos de la misma locación. |
| **Zoom rápido** | Entrar al dispositivo o portal, o subrayar un susto. |
| **Barrido en espiral** | Entrar o salir de un mundo, un flashback o una fantasía. |
| **Corte en cada tiempo** | Dentro de la ráfaga, al ritmo de la música. |
| **Corte a negro** | Saltos de tiempo ("3 MESES DESPUÉS"). |

Planos de 1.5–4 s. En la ráfaga, de 1 s o menos. El silencio puede durar más.

## Reglas de redacción

- **Una lección por video.** Si hay dos, son dos videos.
- **Diálogos de máximo 12 palabras por línea.** Habla peruana de emprendedor: "pucha", "vaina", "maso", "al toque", "nomás". Nada de jerga de consultor.
- **Números del consejo:** montos creíbles para una mype, en soles (S/), y cada operación escrita en *Cuentas revisadas*.
- El mentor no da clases: pregunta, el héroe responde con sus números y el mentor los convierte en la regla.
- CTA de Kuota solo al final, en una línea y en boca de Rocki, si encaja con el tema.

## Formato de entrega

Un archivo `.md` por guion con:

1. Encabezado: **Objetivo** (la lección en una línea), **Duración** y formato, **Elenco** (quién es quién), **Dispositivo**, **Paletas** (locación principal y cada mundo).
2. Tabla de planos: `# | Tiempo | Plano · transición | Fase | Visual / acción | Diálogo | Texto en pantalla | SFX · música`. Marca en negrita **HOOK**, **Interrupción de patrón**, **Micro hook**, **Suceso gracioso** y **Callback** donde ocurran.
3. **Herramientas que usa:** una línea con los hooks, interrupciones y gags.
4. **Cuentas revisadas:** cada operación del consejo.

## Checklist antes de entregar

- [ ] ¿El segundo 0 ya muestra el problema?
- [ ] ¿Hay un estímulo nuevo cada 3–5 s?
- [ ] ¿Están las 7 fases, en orden?
- [ ] ¿Cada fase cierra con un micro hook?
- [ ] ¿Hay 2 o más gags y un callback?
- [ ] ¿Las cuentas dan?
- [ ] ¿Rocki aparece y los extras se distinguen al toque del elenco fijo?
- [ ] ¿Cada fila es un solo plano, con su tipo y su transición?
- [ ] ¿Hay un primer plano de reacción después de cada imagen absurda?
- [ ] ¿Usa al menos dos movimientos del estilo (regla de tres a ráfaga, silencio, mundo normal, callback)?
- [ ] ¿Cada mundo tiene paleta propia y etiqueta?
- [ ] ¿Cierra con el cartel de título de 4 s o más?
- [ ] ¿Dura entre 45 y 75 s sumando los tiempos?
