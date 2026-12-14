-- Candidate migration: DO NOT apply until the live schema, grants and writer inventory are certified.
-- Identity reconciliation does not approve the source, location or reported operating state.
begin;
create table public.maintenance_availability_identity_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  request_id uuid not null,
  row_id uuid not null references public.maintenance_reported_availability_rows(id) on delete restrict,
  source_id uuid not null references public.maintenance_reported_availability_sources(id) on delete restrict,
  row_hash text not null,
  previous_revision timestamptz not null,
  asset_id uuid not null,
  actor_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 10 and 500),
  matched_fields jsonb not null check (jsonb_typeof(matched_fields) = 'array'),
  reported_asset_name text not null,
  source_reference jsonb not null check (jsonb_typeof(source_reference) = 'object'),
  previous_values jsonb not null,
  decided_at timestamptz not null default clock_timestamp(),
  unique (organization_id, request_id),
  unique (organization_id, row_id)
);
alter table public.maintenance_availability_identity_decisions enable row level security;
revoke all on table public.maintenance_availability_identity_decisions from public, anon, authenticated, service_role;
grant select, insert on table public.maintenance_availability_identity_decisions to service_role;

create function public.reconcile_reported_availability_identity_v1(
  p_organization_id uuid, p_actor_id uuid, p_request_id uuid, p_row_id uuid,
  p_source_id uuid, p_row_hash text, p_revision timestamptz, p_asset_id uuid, p_reason text,
  p_matched_fields jsonb
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  src public.maintenance_reported_availability_sources%rowtype;
  obs public.maintenance_reported_availability_rows%rowtype;
  receipt public.maintenance_availability_identity_decisions%rowtype;
  today date := (now() at time zone 'America/Santiago')::date;
  match_item jsonb;
  match_term jsonb;
begin
  if p_organization_id is null or p_actor_id is null or p_request_id is null or p_row_id is null
    or p_source_id is null or p_row_hash is null or p_revision is null or p_asset_id is null
    or p_matched_fields is null
    or char_length(btrim(coalesce(p_reason,''))) not between 10 and 500 then
    raise exception 'invalid_reconciliation' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(p_matched_fields) is distinct from 'array' then
    raise exception 'invalid_reconciliation' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_matched_fields) = 0 then
    raise exception 'invalid_reconciliation' using errcode = '22023';
  end if;
  for match_item in select element from pg_catalog.jsonb_array_elements(p_matched_fields) as entries(element) loop
    if pg_catalog.jsonb_typeof(match_item) is distinct from 'object' then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    if (select count(*) from pg_catalog.jsonb_object_keys(match_item)) <> 3
      or pg_catalog.jsonb_typeof(match_item->'field') is distinct from 'string'
      or match_item->>'field' not in ('Código', 'Nombre', 'Patente') then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    if pg_catalog.jsonb_typeof(match_item->'value') is distinct from 'string' then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    if char_length(btrim(match_item->>'value')) = 0 then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    if pg_catalog.jsonb_typeof(match_item->'terms') is distinct from 'array' then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    if pg_catalog.jsonb_array_length(match_item->'terms') = 0 then
      raise exception 'invalid_reconciliation' using errcode = '22023';
    end if;
    for match_term in select element from pg_catalog.jsonb_array_elements(match_item->'terms') as entries(element) loop
      if pg_catalog.jsonb_typeof(match_term) is distinct from 'string'
        or char_length(btrim(match_term #>> '{}')) = 0 then
        raise exception 'invalid_reconciliation' using errcode = '22023';
      end if;
    end loop;
  end loop;
  -- Same organization-wide transaction lock as the daily importer. Acquire before touching source/rows.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('motil:reported-availability:' || p_organization_id::text, 0));

  select * into receipt from public.maintenance_availability_identity_decisions
    where organization_id = p_organization_id and request_id = p_request_id;
  if found then
    if receipt.actor_id is distinct from p_actor_id or receipt.row_id is distinct from p_row_id
      or receipt.source_id is distinct from p_source_id or receipt.row_hash is distinct from p_row_hash
      or receipt.previous_revision is distinct from p_revision or receipt.asset_id is distinct from p_asset_id
      or receipt.reason is distinct from btrim(p_reason)
      or receipt.matched_fields is distinct from p_matched_fields then
      raise exception 'idempotency_conflict' using errcode = '40001';
    end if;
    return jsonb_build_object('decisionId', receipt.id, 'rowId', receipt.row_id, 'sourceId', receipt.source_id,
      'assetId', receipt.asset_id, 'matchedFields', receipt.matched_fields,
      'decidedAt', receipt.decided_at, 'replayed', true);
  end if;

  select * into src from public.maintenance_reported_availability_sources
    where id = p_source_id and organization_id = p_organization_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if src.mine not in ('Don Jaime','Peumo','Raíz del Cobre','San Pedro')
    or src.reported_date > today or src.reported_date < today - 29
    or not (src.status = 'review_required' or (src.status = 'official_source' and src.is_current)) then
    raise exception 'source_no_longer_eligible' using errcode = '40001';
  end if;
  if exists (
    select 1 from public.maintenance_reported_availability_sources other
    where other.organization_id = p_organization_id and lower(other.mine) = lower(src.mine)
      and other.id <> src.id and other.reported_date between src.reported_date and today
      and (other.status = 'review_required' or (other.status = 'official_source' and other.is_current))
  ) then raise exception 'source_conflict_or_newer_report' using errcode = '40001'; end if;

  select * into obs from public.maintenance_reported_availability_rows
    where id = p_row_id and source_id = p_source_id and organization_id = p_organization_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if obs.updated_at is distinct from p_revision or obs.row_hash is distinct from p_row_hash
    or obs.evidence_role <> 'reported' or obs.validation_status = 'rejected'
    or obs.reconciliation_method = 'manual_identity_v1' then
    raise exception 'row_changed_or_not_reviewable' using errcode = '40001';
  end if;
  -- A matched identity is eligible only if the same asset is repeated in another eligible observation.
  if obs.reconciliation_status = 'matched' and obs.canonical_asset_id is not null
    and not exists (
      select 1 from public.maintenance_reported_availability_rows r
      join public.maintenance_reported_availability_sources s on s.id = r.source_id and s.organization_id = r.organization_id
      where r.organization_id = p_organization_id and r.id <> obs.id
        and r.canonical_asset_id = obs.canonical_asset_id and r.evidence_role = 'reported'
        and r.validation_status <> 'rejected' and r.reconciliation_status = 'matched'
        and s.reported_date = src.reported_date
        and (s.status = 'review_required' or (s.status = 'official_source' and s.is_current))
    ) then raise exception 'identity_already_matched' using errcode = '40001'; end if;

  -- Lock the authoritative asset while checking the same active-master contract as the search API.
  perform a.id from canonical.assets a
    where a.id = p_asset_id and a.organization_id = p_organization_id
      and exists (select 1 from public.canonical_assets_current v
        where v.id = a.id and v.organization_id = p_organization_id and v.is_active = true)
    for share of a;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (
    select 1 from public.maintenance_reported_availability_rows r
    join public.maintenance_reported_availability_sources s on s.id = r.source_id and s.organization_id = r.organization_id
    where r.organization_id = p_organization_id and r.id <> obs.id
      and r.canonical_asset_id = p_asset_id and r.evidence_role = 'reported' and r.validation_status <> 'rejected'
      and s.reported_date = src.reported_date
      and (s.status = 'review_required' or (s.status = 'official_source' and s.is_current))
  ) then raise exception 'duplicate_asset_for_cutoff' using errcode = '40001'; end if;

  insert into public.maintenance_availability_identity_decisions
    (organization_id, request_id, row_id, source_id, row_hash, previous_revision, asset_id, actor_id, reason, matched_fields,
      reported_asset_name, source_reference, previous_values)
    values (p_organization_id, p_request_id, obs.id, src.id, obs.row_hash, obs.updated_at, p_asset_id, p_actor_id, btrim(p_reason), p_matched_fields,
      coalesce(obs.raw_asset_name, ''), jsonb_build_object(
        'mine', src.mine, 'reportedDate', src.reported_date, 'file', src.source_file,
        'sheet', coalesce(obs.source_sheet, src.source_sheet), 'row', obs.source_row,
        'sourceUrl', src.source_url, 'manifestId', src.source_manifest_id),
      jsonb_build_object('assetId', obs.canonical_asset_id, 'status', obs.reconciliation_status,
        'method', obs.reconciliation_method, 'classification', obs.availability_classification,
        'reason', obs.review_reason, 'reviewedBy', obs.reviewed_by, 'reviewedAt', obs.reviewed_at))
    returning * into receipt;

  update public.maintenance_reported_availability_rows
    set canonical_asset_id = p_asset_id, reconciliation_status = 'matched',
      reconciliation_method = 'manual_identity_v1', availability_classification = 'review_required',
      review_reason = 'Identidad confirmada. Estado y ubicación requieren revisión independiente.',
      reviewed_by = p_actor_id, reviewed_at = receipt.decided_at, updated_at = clock_timestamp()
    where id = obs.id and organization_id = p_organization_id and source_id = src.id;
  -- Preserve raw evidence, normalized state, source status and validation status.
  -- No percentage is promoted by confirming identity alone.
  return jsonb_build_object('decisionId', receipt.id, 'rowId', receipt.row_id, 'sourceId', receipt.source_id,
    'assetId', receipt.asset_id, 'matchedFields', receipt.matched_fields,
    'decidedAt', receipt.decided_at, 'replayed', false);
end;
$$;
revoke all on function public.reconcile_reported_availability_identity_v1(uuid,uuid,uuid,uuid,uuid,text,timestamptz,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.reconcile_reported_availability_identity_v1(uuid,uuid,uuid,uuid,uuid,text,timestamptz,uuid,text,jsonb) to service_role;
commit;
