# Kuota Growth: agentes de contenido

Agentes de Claude Code para el blog y los videos de Kuota, con un registro global en Supabase (proyecto `kuota-contenidos`, tabla `registro`) para que nadie del equipo repita un tema.

## Configuración (una vez)

1. Clona este repo y ábrelo con Claude Code. Los agentes están en `.claude/agents/` y las skills en `.claude/skills/`.
2. Pide al equipo el archivo `.claude/scripts/.env` (por gestor de contraseñas, nunca por chat ni git) y ponlo en esa ruta. Contiene `SUPABASE_URL` y `SUPABASE_SECRET_KEY`. Sin él los agentes se detienen.
3. `pip install openpyxl`

## Registro global

```
python -X utf8 .claude/scripts/blogcontent.py registro [blog|video|noticia]       # temas ya tomados
python -X utf8 .claude/scripts/blogcontent.py reservar video "<tema>" [fuente]    # reservar un tema
python -X utf8 .claude/scripts/blogcontent.py estado video "<tema>" Publicado <url>
python -X utf8 .claude/scripts/blogcontent.py seed                                # subir lo que tengas en local
```

Los agentes del blog reservan y actualizan solos vía `blogcontent.py` (`prev`, `write`, `mark`). El guionista reserva cada tema antes de escribir.

El esquema de la base está en `supabase/migrations/`.

## Dashboard

`dashboard/` es el tracking de blog y redes en Vercel (proyecto `kuota-tracking`, equipo inventa-ia): https://kuota-tracking.vercel.app
Entra con la contraseña del equipo (`DASHBOARD_PASSWORD`, en el mismo `.env`); la sesión dura 30 días y "Salir" la cierra. Lee Supabase en el servidor; la clave secreta nunca llega al navegador.
