-- KG-06: Harden views (SECURITY INVOKER) and enforce RLS on all Growth CRM tables.
-- Prevents anon/authenticated PostgREST access bypassing row-level security.

alter view if exists public.rendimiento_por_hora_lima set (security_invoker = true);

revoke all on table public.rendimiento_por_hora_lima from public, anon, authenticated;
grant select on table public.rendimiento_por_hora_lima to service_role;

alter table if exists public.registro enable row level security;
alter table if exists public.metricas enable row level security;
alter table if exists public.metricas_cuenta enable row level security;

revoke all on table public.registro from anon, authenticated;
revoke all on table public.metricas from anon, authenticated;
revoke all on table public.metricas_cuenta from anon, authenticated;
