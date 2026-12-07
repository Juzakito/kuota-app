-- Registro global de contenidos de Kuota: evita que dos personas del equipo tomen el mismo tema.
create table public.registro (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('blog', 'video', 'noticia')),
  clave text not null,               -- slug del tema (pregunta, lección o titular)
  titulo text not null,
  pilar text,
  estado text not null default 'Pendiente',
  con_imagen boolean not null default false,
  fuente text,
  responsable text,
  url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tipo, clave)
);

-- Solo la clave secreta (service_role) accede; RLS sin políticas bloquea anon y authenticated.
alter table public.registro enable row level security;

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger registro_updated before update on public.registro
  for each row execute function public.touch_updated_at();
