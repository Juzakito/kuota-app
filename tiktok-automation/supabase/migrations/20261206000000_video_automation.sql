-- Extensión del registro global para el pipeline automatizado de videos TikTok (Sci-Fi Sitcom Toon).
-- Compatible hacia atrás con 20261205000000_registro.sql: solo agrega columnas opcionales.
alter table public.registro
  add column if not exists formato text,                -- 'tiktok_9x16' | 'landscape_16x9' | 'both'
  add column if not exists duracion_seg numeric(6,2),   -- duración exacta del render final en segundos
  add column if not exists guion_path text,             -- ruta relativa en Videos_redes/Guiones/<slug>.md
  add column if not exists render_path text,            -- ruta relativa en Videos_redes/Renders/<slug>/
  add column if not exists tiktok_caption text,         -- caption + hashtags sugeridos para publicar
  add column if not exists loudness_lufs numeric(5,2);  -- medición final EBU R128 (objetivo -14 LUFS)
