-- Historical folders without a verified organization remain unassigned.
alter table public.carpetas_arranque
  add column if not exists organization_id uuid references public.organizations(id);

create table public.eecc_portal_accounts (
  eecc_id uuid primary key references public.eecc(id) on delete cascade,
  rut text not null unique check (rut ~ '^[0-9]{1,8}[0-9K]$'),
  folder_id uuid not null references public.carpetas_arranque(id) on delete cascade,
  password_hash text not null,
  revision uuid not null default gen_random_uuid(),
  enabled boolean not null default true
);

alter table public.eecc_portal_accounts enable row level security;
revoke all on public.eecc_portal_accounts from public, anon, authenticated;
grant select, insert, update on public.eecc_portal_accounts to service_role;

create function public.eecc_portal_folders(p_organization_id uuid, p_rut text, p_period date)
returns table (id uuid, empresa_nombre text)
language sql
stable
set search_path = ''
as $$
  select f.id, f.empresa_nombre::text
  from public.carpetas_arranque f
  where f.organization_id = p_organization_id
    and f.compliance_period = p_period
    and f.empresa_rut is not null
    and regexp_replace(upper(coalesce(f.empresa_rut, '')), '[^0-9K]', '', 'g') = p_rut
  order by f.id;
$$;

revoke all on function public.eecc_portal_folders(uuid, text, date) from public, anon, authenticated;
grant execute on function public.eecc_portal_folders(uuid, text, date) to service_role;

create function public.eecc_portal_prepare_folder(p_eecc_id uuid, p_organization_id uuid, p_actor uuid, p_documents text[])
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  company public.eecc%rowtype;
  folder_id uuid;
  company_rut text;
  period date := date_trunc('month', timezone('America/Santiago', current_timestamp))::date;
begin
  select * into company from public.eecc
    where id = p_eecc_id and organization_id = p_organization_id and is_active
    for share;
  company_rut := regexp_replace(upper(coalesce(company.rut, '')), '[^0-9K]', '', 'g');
  if not found or company_rut !~ '^[0-9]{1,8}[0-9K]$' or nullif(btrim(company.email), '') is null then
    raise exception 'Active company, RUT and contact email required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || company_rut || ':' || period::text, 0));
  select f.id into folder_id from public.eecc_portal_folders(p_organization_id, company_rut, period) f limit 1;
  if folder_id is null then
    insert into public.carpetas_arranque
      (organization_id, empresa_nombre, empresa_rut, contacto_email, status, compliance_period, created_by)
    values
      (p_organization_id, company.name, company.rut, company.email, 'pendiente', period, p_actor)
    returning id into folder_id;
    insert into public.carpeta_documentos (carpeta_id, slot_index, documento_nombre)
      select folder_id, slot::integer, document_name
      from unnest(p_documents) with ordinality as docs(document_name, slot);
  end if;
  return folder_id;
end;
$$;

revoke all on function public.eecc_portal_prepare_folder(uuid, uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.eecc_portal_prepare_folder(uuid, uuid, uuid, text[]) to service_role;
