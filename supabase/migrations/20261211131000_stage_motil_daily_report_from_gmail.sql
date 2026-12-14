-- Service-role-only atomic intake into the existing review tables.
-- Same advisory lock as the historical importer and identity review.
create or replace function public.stage_motil_daily_report_from_gmail(
  p_organization_id uuid, p_manifest_id uuid, p_source_sha text, p_mine text,
  p_reported_date date, p_sheet text, p_rows jsonb, p_revision timestamptz
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  m public.motil_email_source_manifest%rowtype;
  existing public.maintenance_reported_availability_sources%rowtype;
  v_source_id uuid;
  n integer;
  matched integer;
  expected integer;
  receipt_state text;
begin
  if p_mine is null or p_mine not in ('Don Jaime','Peumo','Raíz del Cobre','San Pedro')
     or p_reported_date is null or p_reported_date > (now() at time zone 'America/Santiago')::date
     or p_source_sha is null or p_source_sha !~ '^[0-9a-f]{64}$' or nullif(p_sheet,'') is null
     or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'invalid_daily_report';
  end if;
  expected := jsonb_array_length(p_rows);
  if expected < 1 or expected > 300 then raise exception 'invalid_daily_rows'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('motil:reported-availability:' || p_organization_id::text, 0));
  select * into m from public.motil_email_source_manifest
    where id=p_manifest_id and organization_id=p_organization_id for update;
  if not found or m.updated_at is distinct from p_revision or m.source_sha256 is distinct from p_source_sha
    or m.attachment_index < 0 or m.download_state is distinct from 'downloaded'
    or m.domain not in ('maintenance_daily_report','unclassified')
    or m.source_profile->>'pipeline' is distinct from 'patagua_gmail_v2'
    or m.source_profile->>'sender_verified' is distinct from 'true'
    or m.source_profile->>'original_gmail_attachment_hash_verified' is distinct from 'true'
    or m.source_profile->>'storage_path' is distinct from ('gmail-patagua/'||p_organization_id::text||'/attachment/'||p_source_sha||'.bin')
    or coalesce(m.source_profile->>'maintenance_stage_state','retry') <> 'retry'
    or (m.source_cutoff_date is not null and m.source_cutoff_date <> p_reported_date)
    or m.email_sent_at is null or p_reported_date > (m.email_sent_at at time zone 'America/Santiago')::date
    or lower(coalesce(m.email_sender,'')) !~ '@lapatagua[.]cl$'
    then raise exception 'manifest_provenance_or_revision_conflict';
  end if;

  -- Never update an existing report, especially a manual identity decision,
  -- and never mark a conflicting report as the official current version.
  select * into existing from public.maintenance_reported_availability_sources
    where organization_id=p_organization_id and source_sha256=p_source_sha and source_sheet=p_sheet;
  if found then
    v_source_id := existing.id;
    select count(*),count(*) filter(where r.reconciliation_status='matched' and r.evidence_role='reported')
      into n,matched from public.maintenance_reported_availability_rows r
      where r.organization_id=p_organization_id and r.source_id=existing.id;
    receipt_state := case when existing.mine=p_mine and existing.reported_date=p_reported_date and n=expected
      and existing.source_manifest_id is not null then 'duplicate' else 'review_required' end;
  else
    -- All candidate asset IDs must belong to the scoped canonical master.
    if exists(select 1 from jsonb_to_recordset(p_rows) as x(canonical_asset_id uuid,reconciliation_status text)
      where (x.reconciliation_status='matched' and x.canonical_asset_id is null)
         or (x.canonical_asset_id is not null and not exists(
           select 1 from public.maintenance_canonical_assets_v1 a where a.organization_id=p_organization_id and a.id=x.canonical_asset_id)))
      then raise exception 'asset_identity_outside_scope'; end if;
    if exists(select 1 from jsonb_to_recordset(p_rows) as x(source_sheet text,source_row integer)
      group by x.source_sheet,x.source_row having count(*)>1)
      then raise exception 'duplicate_source_row'; end if;
    insert into public.maintenance_reported_availability_sources
      (organization_id,mine,reported_date,source_manifest_id,source_file,source_sha256,source_sheet,gmail_message_id,source_url,received_at,source_owner,status,is_current)
    values(p_organization_id,p_mine,p_reported_date,m.id,m.filename,p_source_sha,p_sheet,m.gmail_message_id,m.gmail_url,m.email_sent_at,m.email_sender,'review_required',false)
      returning id into v_source_id;
    insert into public.maintenance_reported_availability_rows
      (organization_id,source_id,source_sheet,source_row,evidence_role,raw_asset_name,canonical_asset_id,raw_status,normalized_state,
       availability_classification,downtime_kind,meter_unit,meter_value,detail,work_performed,part_required,responsible,planning_observation,
       cost_center_raw,source_payload,row_hash,reconciliation_status,reconciliation_method,review_reason,validation_status)
    select p_organization_id,v_source_id,x.source_sheet,x.source_row,x.evidence_role,x.raw_asset_name,x.canonical_asset_id,x.raw_status,x.normalized_state,
      x.availability_classification,x.downtime_kind,x.meter_unit,x.meter_value,x.detail,x.work_performed,x.part_required,x.responsible,x.planning_observation,
      x.cost_center_raw,x.source_payload,x.row_hash,x.reconciliation_status,x.reconciliation_method,x.review_reason,'review'
    from jsonb_to_recordset(p_rows) as x(
      source_sheet text,source_row integer,evidence_role text,raw_asset_name text,canonical_asset_id uuid,raw_status text,normalized_state text,
      availability_classification text,downtime_kind text,meter_unit text,meter_value numeric,detail text,work_performed text,part_required text,
      responsible text,planning_observation text,cost_center_raw text,source_payload jsonb,row_hash text,reconciliation_status text,
      reconciliation_method text,review_reason text);
    get diagnostics n = row_count;
    if n<>expected then raise exception 'incomplete_report_insert'; end if;
    select count(*) into matched from public.maintenance_reported_availability_rows r
      where r.organization_id=p_organization_id and r.source_id=v_source_id and r.reconciliation_status='matched' and r.evidence_role='reported';
    receipt_state := 'staged';
  end if;
  update public.motil_email_source_manifest set
    domain='maintenance_daily_report',
    source_cutoff_date=coalesce(source_cutoff_date,p_reported_date),
    ingest_state=case when receipt_state in ('staged','duplicate') and ingest_state in ('source_only','needs_review') then 'staged' else ingest_state end,
    source_profile=coalesce(source_profile,'{}'::jsonb)||jsonb_build_object(
      'maintenance_stage_state',receipt_state,'maintenance_stage_source_id',v_source_id,
      'maintenance_stage_rows',n,'maintenance_stage_matched',matched,'maintenance_stage_checked_at',now(),
      'maintenance_stage_reason',case when receipt_state='review_required' then 'existing_source_coverage_or_identity_conflict' else null end),
    updated_at=now()
    where id=m.id and organization_id=p_organization_id;
  return jsonb_build_object('state',receipt_state,'sourceId',v_source_id,'rows',n,'matched',matched);
end;
$$;
revoke all on function public.stage_motil_daily_report_from_gmail(uuid,uuid,text,text,date,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.stage_motil_daily_report_from_gmail(uuid,uuid,text,text,date,text,jsonb,timestamptz) to service_role;
