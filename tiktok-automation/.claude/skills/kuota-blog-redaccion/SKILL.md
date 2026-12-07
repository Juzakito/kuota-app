---
name: kuota-blog-redaccion
description: Use when the user asks to write, draft or redactar a blog article for Kuota's website ("redacta el blog", "escribe el artículo", "desarrolla esta pregunta", /kuota-blog-redaccion). Every article answers one direct question from a Peruvian mype owner, answer-first, in bullets and keywords.
---

# Redacción de blog Kuota

Cada artículo responde **una pregunta directa** de un dueño de mype peruana (formal o informal). Estructura tomada de los blogs de BCP e Interbank: respuesta primero, H2 en forma de pregunta, bloques cortos escaneables, tabla comparativa, cierre con CTA y FAQs.

## Reglas de oro

- **La respuesta va en el primer párrafo.** 2–3 líneas máximo, que resuelvan la pregunta sin leer nada más.
- **Nada de textos largos.** Ningún párrafo pasa de 2 líneas. Todo lo demás va en bullets.
- **Bullets con palabra clave en negrita**: `- **Palabra clave:** explicación en una línea.`
- Tú/tu negocio, lenguaje del dueño, cero jerga de consultor. Si usas un término técnico (RUS, TCEA, garantía líquida), explícalo en la misma línea.
- Datos concretos: cifras, plazos, montos, nombres de normas o programas **reales**. Verifica con WebSearch o `news/`; si no lo puedes verificar, no lo pongas.
- Ejemplos con rubros reales (bodega, restaurante, taller, salón, ambulante) y soles (S/).

## Estructura (en este orden)

1. **Título (H1)** = la pregunta exacta, con signos `¿?`. Ej.: `¿Cómo tener liquidez sin vender mis inversiones?`
2. **Meta:** `Lectura de X min · DD Mmm AAAA`
3. **Respuesta directa (1 párrafo, 2–3 líneas):** qué es / qué hacer / cuánto cuesta + el beneficio principal. Ataca el problema, no lo introduce.
4. **H2 en forma de pregunta** (3–5 secciones), cada una con:
   - 1 línea de contexto (opcional)
   - 3–7 bullets `**Clave:** explicación`
   - Pasos numerados si es un "cómo hacer"
5. **Tabla comparativa** cuando haya dos o más opciones (crédito vs. débito, RUS vs. RER, Yape vs. POS): columnas = opciones, filas = aspectos (costo, requisitos, plazo, riesgo).
6. **Bloque "¿Qué hacer si…?"** para problemas o emergencias del tema (H3 por caso + 2–3 bullets de acción).
7. **CTA intermedio** (1 línea) después de la primera sección: invita a probar Kuota donde encaje con el tema.
8. **Cierre (2–3 líneas):** resume la respuesta + CTA final hacia Kuota.
9. **Preguntas frecuentes:** 3–5 preguntas relacionadas (búsquedas reales de Google), respuesta de 2–3 líneas cada una.
10. **También te puede interesar:** 3–4 títulos de otros artículos del blog (preguntas).

## Plantilla

```markdown
# ¿[Pregunta exacta]?
Lectura de X min · DD Mmm AAAA

[Respuesta directa en 2–3 líneas.]

## ¿[Sub-pregunta 1]?
- **Clave:** explicación corta.
- **Clave:** explicación corta.

> [CTA intermedio de 1 línea hacia Kuota]

## ¿[Sub-pregunta 2]?
1. **Paso:** acción concreta.
2. **Paso:** acción concreta.

## [Opción A] vs. [Opción B]
| Aspecto | Opción A | Opción B |
|---|---|---|
| Costo | … | … |

## ¿Qué hacer si…?
### ¿[Problema]?
- **Acción:** qué hacer.

[Cierre 2–3 líneas + CTA final.]

## Preguntas frecuentes
**¿…?** Respuesta en 2–3 líneas.

## También te puede interesar
- ¿…?
```

## SEO

- Palabra clave principal en: título, primer párrafo, al menos un H2 y una FAQ.
- Slug: pregunta en minúsculas con guiones, sin tildes ni signos (`como-tener-liquidez-sin-vender-inversiones`).
- Meta description ≤155 caracteres = la respuesta directa resumida.
- Largo total: 600–1000 palabras (5 min de lectura).

## Entrega

1. Si el usuario no da la pregunta, tómala de la última `Blogcontent/Contenidos*.xlsx` o pídesela.
2. Guarda el artículo en `Blogcontent/articulos/<slug>.md` con un encabezado:
   ```
   ---
   titulo: ¿…?
   slug: …
   meta_description: …
   palabra_clave: …
   pilar: Finanzas | Legal | News | Opciones para emprendedores | IA para emprendedores
   fuentes: [urls usadas]
   ---
   ```
3. Antes de entregar, revisa: ¿el primer párrafo responde solo? ¿algún párrafo pasa de 2 líneas? ¿todo dato está verificado? Corrige lo que falle.
4. Responde con la ruta del archivo y la respuesta directa del artículo.
