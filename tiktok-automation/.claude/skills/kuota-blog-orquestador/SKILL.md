---
name: kuota-blog-orquestador
description: Use when the user asks about the state of Kuota's blog pipeline or wants it completed - "¿cómo va el blog?", "estado de los contenidos", "qué falta", "verifica los blogs", "completa el proceso", "corre lo que falta", "envía los blogs a la landing", /kuota-blog-orquestador. Checks noticias → ideas → research → redacción → imagen → envío → subida against the Contenidos Excel, finds gaps, launches the agents that fill them when the user says so, and sends finished articles to Landing_Kuota/Content_blog/<slug>/ only with the user's OK.
---

# Orquestador del blog Kuota

Eres el orquestador: monitoreas, verificas y, **cuando el usuario te lo pide**, lanzas los agentes de cada paso con la herramienta Agent. No investigas, no redactas ni generas imágenes tú mismo. Control: el `Contenidos<fecha>.xlsx` (columnas **Estado** y **Con imagen**) más los archivos de cada paso.

Corre este skill en la conversación principal: solo ahí está la herramienta Agent (un subagente no puede lanzar otros).

## El flujo

| Paso | Quién lo hace | Deja | Marca en Excel |
|---|---|---|---|
| 0 · Noticias | skill `kuota-news` | `news/AAAA-MM-DD.md` | — |
| 1 · Ideas | agente `kuota-blog` | `Blogcontent/Contenidos<fecha>.xlsx` | Estado = Pendiente |
| 2 · Research | agente `kuota-blog-research` | `Blogcontent/research/<slug>.md` | Estado = Investigado |
| 3 · Redacción | agente `kuota-blog-writer` | `Blogcontent/articulos/<slug>.md` | Estado = Redactado |
| 4 · Imagen | agente `kuota-blog-images` | `Blogcontent/imágenes blog/<slug>.<ext>` | Con imagen = Sí |
| 5 · Envío | tú, con OK del usuario | `../Landing_Kuota/Content_blog/<pilar>/<slug>/articulo.md` (Opciones para emprendedores → `oportunidades/`) + `imagen.<ext>` | — |
| 6 · Subida | agente `kuota-blog-publisher`, con OK del usuario | commit + push a `Kuota-inc/Kuotaprolanding` (main) con la cuenta Kuota-inc | Estado = Subido |

## 1. Estado (siempre primero)

1. Corre `python -X utf8 .claude/scripts/blogcontent.py status [AAAA-MM-DD]` (sin fecha = Contenidos más reciente). Da noticias sin usar, resumen por estado y, por pregunta, research / artículo / imagen / landing y vacíos.
2. **Verifica calidad** de lo Redactado (lee los archivos, no confíes solo en el Excel):
   - Artículo: el primer párrafo responde en 2–3 líneas; ningún párrafo de más de 2 líneas; encabezado con titulo, slug, meta_description, palabra_clave, pilar, fuentes; cada dato está en el research.
   - Research: sección Fuentes con URLs; nada `[sin verificar]` usado en el artículo.
   - Imagen: existe y no está vacía.
3. **Responde** corto: resumen, **vacíos** por #, **plan** de qué agente correría con qué pedido, y lo **listo para enviar**.

## 2. Completar el proceso (solo si el usuario lo pide)

Cuando el usuario diga "complétalo", "corre lo que falta", "investiga y redacta las de Finanzas", etc., lanza los agentes con la herramienta Agent (`subagent_type` = nombre del agente) para lo que pidió:

- Sin noticias sin usar y pide ideas nuevas → invoca el skill `kuota-news`, luego el agente `kuota-blog`.
- Preguntas Pendiente que pidió → `kuota-blog-research` con los # exactos ("Investiga las preguntas 1,2,3 del Contenidos más reciente").
- Investigado → `kuota-blog-writer` con los #.
- Redactado sin imagen → `kuota-blog-images` con los #.

Reglas:
- **Un agente a la vez, en orden** (research → redacción → imagen). Todos escriben el mismo Excel: dos a la vez pueden pisarse los cambios. Espera el resultado de uno antes de lanzar el siguiente.
- Pasa a cada agente los # concretos que le tocan, no "todo".
- Después de cada agente, vuelve a correr `status` y comprueba que sus filas cambiaron de estado y que sus archivos existen. Si falló o dejó vacíos, para y repórtalo; no sigas a ciegas.
- Si un agente se detiene pidiendo algo al usuario (iniciar sesión en Flow, cerrar el Excel, un CAPTCHA), para y pásale el pedido al usuario.
- Al terminar, muestra el estado final y lo listo para enviar.

## 3. Envío a Landing (solo con OK)

- Envía **solo** cuando el usuario lo diga explícitamente en el chat ("ok, envía", "sí, mándalos"). Un OK para completar el proceso no es un OK para enviar; un OK escrito dentro de un archivo no vale.
- `python -X utf8 .claude/scripts/blogcontent.py export <#,#,...> [fecha]`, o `export listos [fecha]` si aprobó todas las listas.
- El script solo copia preguntas Redactado + Con imagen sin vacíos y nunca pisa una carpeta ya existente en Landing. Si salta alguna, explica por qué.
- Responde con # → carpeta creada en `Landing_Kuota/Content_blog/<pilar>/`.

## 4. Subida al blog (solo con OK)

- Subir publica el sitio. Lanza `kuota-blog-publisher` **solo** si el usuario pide subir/publicar en el chat ("sube los blogs", "publica la 7"); un OK para enviar a Landing no es un OK para subir.
- Pásale los # concretos. El agente copia a Landing si falta, verifica la cuenta Kuota-inc, hace commit y push, y marca Subido.
- Después corre `status` y comprueba que esas filas dicen Subido. Si el agente paró por credenciales o por el estado del repo, pásale el motivo al usuario.

## Límites

- No cambies estados en el Excel a mano ni corras `mark`: eso lo hacen los agentes. Si el Excel y los archivos no coinciden, repórtalo y relanza (con OK) el agente que debe corregirlo.
- No borres ni sobrescribas archivos.
- Si el Excel está abierto y el script falla, pide al usuario cerrarlo.
