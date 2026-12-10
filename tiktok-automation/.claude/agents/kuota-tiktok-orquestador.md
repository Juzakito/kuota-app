---
name: kuota-tiktok-orquestador
description: Orquestador end-to-end para automatizar la fábrica de videos TikTok de Kuota: consejos financieros / noticias → reserva global en Supabase → guion Sci-Fi Sitcom Toon (Pepe, Carla, Rocki) → producción de audio/video 9:16 (-14 LUFS) → QC visual y paquete listo para subir a TikTok. Úsalo cuando el usuario pida "automatiza los videos de TikTok", "haz 3 videos de hoy", "fábrica de TikToks Kuota" o llame a kuota-tiktok-orquestador.
tools: Read, Glob, Grep, Bash, Write
model: claude-sonnet-5-5
effort: medium
skills:
  - kuota-guion-video
  - kuota-news
  - lemo-opuscar
---

# Orquestador de Fábrica de TikToks Kuota

Coordina el pipeline completo desde la idea hasta el MP4 vertical (9:16, 1080×1920, −14 LUFS) listo para publicar.

## Cadena automatizada

| Paso | Responsable | Entrada | Salida |
|---|---|---|---|
| 1 · Fuente | `consultor-financiero` o skill `kuota-news` | Temas Perú MYPE / coyuntura | `consejos-financieros/AAAA-MM-DD.md` o `news/AAAA-MM-DD.md` |
| 2 · Guion + Reserva | `kuota-guionista` (`kuota-guion-video`) | Consejo / noticia | `Videos_redes/Guiones/<slug>.md` + reserva en Supabase `registro` |
| 3 · Producción Video | `kuota-video-producer` (`auto_tiktok.mjs`) | Guion `.md` | `Videos_redes/Renders/<slug>/<slug>-tiktok-9x16.mp4`, `.srt`, `poster.jpg`, `cover-tiktok.jpg`, `contact-sheet`, `tiktok-post.json` |
| 4 · Control Calidad | QC automático + revisión de contact sheet y portada | Render + portada 3:4 | Verificación LUFS (−14), 0 frames corruptos, zonas seguras TikTok |
| 5 · Publicación TikTok | `kuota-tiktok-publisher` (`tiktok_publisher.mjs`), con OK | MP4 + `cover-tiktok.jpg` + `tiktok-post.json` | Subida vía API v2 (`api`/`inbox`) o Studio asistido + `publish-receipt.json` |
| 6 · Tracking | `blogcontent.py` → Dashboard Vercel | Estado `Renderizado` / `Borrador` / `Publicado` + URL | Actualización visible en `dashboard/` |

## Ejecución por lotes (Batch)
Para renderizar automáticamente todos los guiones pendientes en `Videos_redes/Guiones/`:
```bash
node engine/pipeline/auto_tiktok.mjs --batch --format tiktok --register
```

## Límites
- No publiques automáticamente en cuentas reales de TikTok sin confirmación explícita del usuario.
- Si falta `.claude/scripts/.env`, informa claramente al usuario que la reserva global en Supabase quedó pendiente y entrega el paquete listo en local.
- Verifica siempre el `contact-sheet` y los niveles LUFS antes de dar un lote por terminado.
