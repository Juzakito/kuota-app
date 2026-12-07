-- Extensión aditiva para automatización de video, programación desigual (horarios Lima) y tracking exacto de hora de subida.
-- 100 % compatible con las migraciones base de Kuota CRM (20261205..20261207).
alter table public.registro add column if not exists publicado_at timestamptz;
alter table public.registro add column if not exists hora_lima smallint;
alter table public.registro add column if not exists programado_para timestamptz;
alter table public.registro add column if not exists portada_url text;
alter table public.registro add column if not exists plataforma text not null default 'tiktok';
alter table public.registro add column if not exists episodio_num smallint;

create index if not exists registro_hora_lima_idx on public.registro (tipo, hora_lima) where tipo = 'video';
create index if not exists registro_programado_idx on public.registro (programado_para) where programado_para is not null;

-- Vista analítica: vistas promedio y retención por hora de publicación en America/Lima
create or replace view public.rendimiento_por_hora_lima as
select
  extract(hour from (m.publicado at time zone 'America/Lima'))::int as hora_lima,
  count(distinct m.item_id) as videos,
  round(avg(m.vistas)) as vistas_promedio,
  round(avg(m.tiempo_promedio)::numeric, 1) as tiempo_promedio_s,
  round(avg(m.ve_completo)::numeric, 3) as tasa_completo_promedio
from (
  select distinct on (item_id) *
  from public.metricas
  order by item_id, fecha desc
) m
where m.publicado is not null
group by 1
order by vistas_promedio desc nulls last;
