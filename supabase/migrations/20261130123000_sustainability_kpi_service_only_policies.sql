-- KPI access is mediated by authenticated MOTIL API routes. Those routes
-- enforce the HSE_KPLS module role and organization scope, then use the
-- server-only service_role client. End-user JWTs must never access these
-- tables directly.

alter table public.sostenibilidad_kpis enable row level security;
alter table public.sostenibilidad_kpi_corrections enable row level security;

revoke all on table public.sostenibilidad_kpis from public, anon, authenticated;
revoke all on table public.sostenibilidad_kpi_corrections from public, anon, authenticated;
grant select, insert, update on table public.sostenibilidad_kpis to service_role;
grant select, insert on table public.sostenibilidad_kpi_corrections to service_role;

drop policy if exists sustainability_kpis_deny_end_user_direct_access on public.sostenibilidad_kpis;
create policy sustainability_kpis_deny_end_user_direct_access
  on public.sostenibilidad_kpis for all to anon, authenticated
  using (false) with check (false);

drop policy if exists sustainability_kpi_corrections_deny_end_user_direct_access on public.sostenibilidad_kpi_corrections;
create policy sustainability_kpi_corrections_deny_end_user_direct_access
  on public.sostenibilidad_kpi_corrections for all to anon, authenticated
  using (false) with check (false);

revoke all on function public.correct_sostenibilidad_kpi(uuid, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.correct_sostenibilidad_kpi(uuid, text, uuid, text, jsonb) to service_role;

