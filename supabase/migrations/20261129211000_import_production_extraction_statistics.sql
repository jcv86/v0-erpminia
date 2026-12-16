create or replace function public.import_production_extraction_statistics(
  p_org uuid, p_actor uuid, p_file text, p_sha256 text, p_cutoff date, p_sheet text,
  p_original_name text, p_reference text, p_rows jsonb
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_existing public.production_source_documents%rowtype;
  v_latest date;
  v_start date := date_trunc('month', p_cutoff)::date;
  v_count integer;
  v_required_metrics integer;
  v_corrected integer;
begin
  if p_org is null or p_actor is null or p_cutoff is null or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
     or p_file is null or p_file !~ '^ESTADISTICAS DE PRODUCCION .+\.xlsx$'
     or nullif(btrim(p_sheet), '') is null or nullif(btrim(p_original_name), '') is null
     or p_reference is null or char_length(btrim(p_reference)) not between 5 and 500
     or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Estadística de extracción incompleta' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 6 and 300 then
    raise exception 'Cantidad de registros de extracción fuera de rango' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':production-extraction', 0));
  select * into v_existing from public.production_source_documents
    where organization_id = p_org and source_file_sha256 = p_sha256;
  if found then
    if v_existing.canonical_role <> 'canonical' or v_existing.period_end is distinct from p_cutoff
       or v_existing.source_file is distinct from p_file then
      return jsonb_build_object('status', 'conflict');
    end if;
    select count(*), count(distinct record_type) filter (where record_type in (
      'extraction_actual_peumo', 'extraction_actual_don_jaime',
      'extraction_plan_peumo', 'extraction_plan_don_jaime',
      'extraction_month_plan_peumo', 'extraction_month_plan_don_jaime'
    )) into v_count, v_required_metrics from public.production_source_normalized_records
      where organization_id = p_org and source_file_sha256 = p_sha256 and semantic_status = 'source_reported';
    if v_required_metrics <> 6 then
      return jsonb_build_object('status', 'conflict', 'recordCount', v_count);
    end if;

    -- An exact original can repair the legacy interpretation that copied H into the F metric.
    update public.production_source_normalized_records as existing
    set source_values = existing.source_values || candidate.source_values || jsonb_build_object(
          'previous_reported_value', existing.normalized_values -> 'value',
          'correction_actor_id', p_actor, 'correction_reference', btrim(p_reference),
          'correction_reason', 'Teórico al corte reconciliado con el XLSX original.'),
        normalized_values = existing.normalized_values || candidate.normalized_values,
        updated_at = now()
    from jsonb_to_recordset(p_rows) as candidate(source_row integer, record_type text, source_values jsonb, normalized_values jsonb)
    join public.production_source_normalized_records monthly on monthly.organization_id = p_org
      and monthly.source_file_sha256 = p_sha256 and monthly.source_sheet = p_sheet
      and monthly.source_row = candidate.source_row and monthly.semantic_status = 'source_reported'
      and monthly.record_type = replace(candidate.record_type, 'extraction_plan_', 'extraction_month_plan_')
    where candidate.record_type in ('extraction_plan_peumo', 'extraction_plan_don_jaime')
      and existing.organization_id = p_org and existing.source_file_sha256 = p_sha256 and existing.source_sheet = p_sheet
      and existing.source_row = candidate.source_row and existing.record_type = candidate.record_type
      and existing.domain = 'production' and existing.semantic_status = 'source_reported'
      and existing.normalized_values ->> 'cutoff' = p_cutoff::text
      and existing.normalized_values -> 'value' = monthly.normalized_values -> 'value'
      and existing.normalized_values -> 'value' is distinct from candidate.normalized_values -> 'value';
    get diagnostics v_corrected = row_count;
    return jsonb_build_object('status', case when v_corrected > 0 then 'reconciled' else 'already_imported' end,
      'recordCount', v_count, 'correctedCount', v_corrected);
  end if;

  select max(period_end) into v_latest from public.production_source_documents
    where organization_id = p_org and canonical_role = 'canonical'
      and source_file ilike 'ESTADISTICAS DE PRODUCCION %.xlsx';
  if p_cutoff <= v_latest then
    return jsonb_build_object('status', 'conflict', 'latestCutoff', v_latest);
  end if;

  insert into public.production_source_documents (
    organization_id, source_file, source_file_sha256, source_kind, period_start, period_end, canonical_role, row_count, notes
  ) values (p_org, p_file, p_sha256, 'actual', v_start, p_cutoff, 'canonical', jsonb_array_length(p_rows),
    jsonb_build_object('workflow', 'production_extraction_statistics', 'actor_id', p_actor,
      'original_filename', p_original_name, 'source_reference', btrim(p_reference))::text);

  insert into public.production_source_sheet_registry (
    organization_id, source_file, source_file_sha256, source_sheet, handling, domain, row_level_materialized
  ) values (p_org, p_file, p_sha256, p_sheet, 'operational_snapshot', 'production', true);

  insert into public.production_source_normalized_records (
    organization_id, source_file, source_file_sha256, source_sheet, source_row, domain,
    record_type, period_start, entity_label, semantic_status, source_values, normalized_values
  ) select p_org, p_file, p_sha256, p_sheet, r.source_row, 'production',
    r.record_type, v_start, r.entity_label, 'source_reported', r.source_values, r.normalized_values
  from jsonb_to_recordset(p_rows) as r(
    source_row integer, record_type text, entity_label text, source_values jsonb, normalized_values jsonb
  );

  get diagnostics v_count = row_count;
  return jsonb_build_object('status', 'imported', 'recordCount', v_count);
end;
$$;

revoke all on function public.import_production_extraction_statistics(uuid, uuid, text, text, date, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_production_extraction_statistics(uuid, uuid, text, text, date, text, text, text, jsonb)
  to service_role;
