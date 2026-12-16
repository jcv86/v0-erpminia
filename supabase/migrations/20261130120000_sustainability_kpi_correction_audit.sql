create table if not exists public.sostenibilidad_kpi_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  kpi_id text not null,
  corrected_by uuid not null,
  reason text not null check (char_length(trim(reason)) >= 10),
  previous_values jsonb not null,
  corrected_values jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sostenibilidad_kpi_corrections_org_kpi
  on public.sostenibilidad_kpi_corrections (organization_id, kpi_id, created_at desc);

alter table public.sostenibilidad_kpi_corrections enable row level security;
revoke all on table public.sostenibilidad_kpi_corrections from anon, authenticated;
grant select, insert on table public.sostenibilidad_kpi_corrections to service_role;

create or replace function public.correct_sostenibilidad_kpi(
  p_organization_id uuid,
  p_kpi_id text,
  p_corrected_by uuid,
  p_reason text,
  p_values jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  current_row public.sostenibilidad_kpis%rowtype;
  corrected_row public.sostenibilidad_kpis%rowtype;
  old_values jsonb;
begin
  if char_length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'La justificación debe tener al menos 10 caracteres.' using errcode = '22023';
  end if;

  select * into current_row
  from public.sostenibilidad_kpis
  where id::text = p_kpi_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'KPI no encontrado para la organización.' using errcode = 'P0002';
  end if;

  old_values := jsonb_build_object(
    'mes_ano', current_row.mes_ano,
    'tasa_accidentabilidad', current_row.tasa_accidentabilidad,
    'tasa_frecuencia', current_row.tasa_frecuencia,
    'tasa_gravedad', current_row.tasa_gravedad,
    'dias_sin_accidentes', current_row.dias_sin_accidentes
  );

  update public.sostenibilidad_kpis
  set tasa_accidentabilidad = (p_values->>'tasa_accidentabilidad')::numeric,
      tasa_frecuencia = (p_values->>'tasa_frecuencia')::numeric,
      tasa_gravedad = (p_values->>'tasa_gravedad')::numeric,
      dias_sin_accidentes = (p_values->>'dias_sin_accidentes')::integer,
      updated_at = now()
  where id::text = p_kpi_id and organization_id = p_organization_id
  returning * into corrected_row;

  insert into public.sostenibilidad_kpi_corrections (
    organization_id, kpi_id, corrected_by, reason, previous_values, corrected_values
  ) values (
    p_organization_id,
    p_kpi_id,
    p_corrected_by,
    trim(p_reason),
    old_values,
    jsonb_build_object(
      'mes_ano', corrected_row.mes_ano,
      'tasa_accidentabilidad', corrected_row.tasa_accidentabilidad,
      'tasa_frecuencia', corrected_row.tasa_frecuencia,
      'tasa_gravedad', corrected_row.tasa_gravedad,
      'dias_sin_accidentes', corrected_row.dias_sin_accidentes
    )
  );

  return to_jsonb(corrected_row);
end;
$$;

revoke all on function public.correct_sostenibilidad_kpi(uuid, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.correct_sostenibilidad_kpi(uuid, text, uuid, text, jsonb) to service_role;

comment on table public.sostenibilidad_kpi_corrections is
  'Append-only correction history for monthly sustainability KPIs. Accessed only through authenticated, organization-scoped APIs.';

