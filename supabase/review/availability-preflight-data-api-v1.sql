begin;
-- MOTIL source-owned metadata transport. REVIEW ONLY; requires independent administrator approval before installation.
-- No new database login, no operational table reads, no production credentials in source.
create schema motil_preflight_private;

revoke all on schema motil_preflight_private from public,anon,authenticated,service_role;

create table motil_preflight_private.authorization (
 singleton boolean primary key default true check(singleton),
 vault_secret_id uuid not null,
 authorized_sha text not null check(authorized_sha ~ '^[0-9a-f]{40}$'),
 allowed_stage text not null check(allowed_stage in ('preflight','postcheck')),
 allowed_version text not null,
 authorized_at timestamptz not null default now(),
 expires_at timestamptz not null,
 enabled boolean not null default false,
 check(expires_at>authorized_at and expires_at<=authorized_at+interval '24 hours'),
 check((allowed_stage='preflight' and allowed_version='') or (allowed_stage='postcheck' and allowed_version ~ '^[0-9]{14}$'))
);

alter table motil_preflight_private.authorization enable row level security;

revoke all on table motil_preflight_private.authorization from public,anon,authenticated,service_role;

create function motil_preflight_private.catalog_receipt(
 p_sha text,p_stage text,p_version text,p_run_id text,p_epoch bigint,p_proof text
) returns jsonb
language plpgsql stable security definer set search_path='' as $audit$
declare
 binding motil_preflight_private.authorization%rowtype;
 signing_key text;
 message text;
begin
 -- PostgREST sets the transaction role and request method. No Auth user or elevated JWT is accepted.
 if not coalesce(current_setting('role',true)='anon' and auth.uid() is null
   and current_setting('request.method',true)='POST'
   and current_setting('transaction_read_only')='on'
   and p_sha ~ '^[0-9a-f]{40}$'
   and p_run_id ~ '^[1-9][0-9]{0,19}$'
   and p_proof ~ '^[0-9a-f]{64}$'
   and p_epoch between floor(extract(epoch from now()))::bigint-120 and floor(extract(epoch from now()))::bigint+15
   and ((p_stage='preflight' and p_version='') or (p_stage='postcheck' and p_version ~ '^[0-9]{14}$')),false)
 then raise exception 'audit authorization denied' using errcode='42501'; end if;
 select * into binding from motil_preflight_private.authorization
 where singleton and enabled and authorized_sha=p_sha and allowed_stage=p_stage
 and allowed_version=p_version and authorized_at<=now() and expires_at>now();
 if not found then raise exception 'audit authorization denied' using errcode='42501'; end if;
 select v.decrypted_secret into signing_key from vault.decrypted_secrets v where v.id=binding.vault_secret_id;
 if not coalesce(signing_key ~ '^[0-9a-f]{64}$',false) then
   raise exception 'audit authorization denied' using errcode='42501';
 end if;
 message:='motil-preflight/v1|ttlptyheuqeotadtcbaw|'||p_sha||'|'||p_stage||'|'||p_version||'|'||p_run_id||'|'||p_epoch::text;
 if not coalesce(extensions.hmac(convert_to(message,'UTF8'),convert_to(signing_key,'UTF8'),'sha256')=decode(p_proof,'hex'),false) then
   raise exception 'audit authorization denied' using errcode='42501';
 end if;
 -- Static catalog inspection only; no row access to operational relations, no dynamic SQL.
 return (
 with ids as (
   select to_regclass('public.maintenance_reported_availability_sources') s,
     to_regclass('public.maintenance_reported_availability_rows') r,
     to_regclass('public.maintenance_availability_identity_decisions') a,
     to_regclass('canonical.assets') c,to_regclass('public.canonical_assets_current') v,
     to_regprocedure('public.reconcile_reported_availability_identity_v1(uuid,uuid,uuid,uuid,uuid,text,timestamptz,uuid,text,jsonb)') f
 ), checks as (
   select *,
   coalesce((select bool_and(relrowsecurity) from pg_class where oid in (s,r) having count(*)=2),false) source_rls,
   case when s is not null and r is not null and c is not null and v is not null then
     has_schema_privilege('service_role','canonical','USAGE') and
     has_table_privilege('service_role',s,'SELECT') and has_table_privilege('service_role',s,'UPDATE') and
     has_table_privilege('service_role',r,'SELECT') and has_table_privilege('service_role',r,'UPDATE') and
     has_table_privilege('service_role',c,'SELECT') and has_table_privilege('service_role',c,'UPDATE') and
     has_table_privilege('service_role',v,'SELECT')
     else false end service_prerequisites,
   case when a is not null then (select relrowsecurity from pg_class where oid=a) and
     has_table_privilege('service_role',a,'SELECT') and has_table_privilege('service_role',a,'INSERT') and
     not has_table_privilege('service_role',a,'UPDATE') and not has_table_privilege('service_role',a,'DELETE') and
     not has_table_privilege('service_role',a,'TRUNCATE') and
     not has_table_privilege('anon',a,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') and
     not has_table_privilege('authenticated',a,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') else false end audit_acl,
   case when f is not null then (select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=f) and
     has_function_privilege('service_role',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE') and
     not has_function_privilege('authenticated',f,'EXECUTE') else false end function_acl
   from ids
 )
 select jsonb_build_object(
   'protocol','motil-preflight-metadata-v1','project','ttlptyheuqeotadtcbaw',
   'sha',p_sha,'stage',p_stage,'version',p_version,'runId',p_run_id,'epoch',p_epoch,
   'readOnly',true,'metadataOnly',true,'authorizationBound',true,
   'prerequisites',s is not null and r is not null and c is not null and v is not null,
   'sourceRls',source_rls,'servicePrerequisites',service_prerequisites,
   'auditExists',a is not null,'functionExists',f is not null,'auditAcl',audit_acl,'functionAcl',function_acl,
   'functionBodySha256',(select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=f),
   'versionRecorded',case when p_stage='postcheck' then
       (select exists(select 1 from supabase_migrations.schema_migrations where version=p_version))
       else null end)
 from checks);
end
$audit$;

revoke all on function motil_preflight_private.catalog_receipt(text,text,text,text,bigint,text) from public,anon,authenticated,service_role;

grant usage on schema motil_preflight_private to anon;

grant execute on function motil_preflight_private.catalog_receipt(text,text,text,text,bigint,text) to anon;

create function public.motil_preflight_catalog_v1(
 p_sha text,p_stage text,p_version text,p_run_id text,p_epoch bigint,p_proof text
) returns jsonb language sql stable security invoker set search_path='' as $rpc$
 select motil_preflight_private.catalog_receipt(p_sha,p_stage,p_version,p_run_id,p_epoch,p_proof)
$rpc$;

revoke all on function public.motil_preflight_catalog_v1(text,text,text,text,bigint,text) from public,anon,authenticated,service_role;

grant execute on function public.motil_preflight_catalog_v1(text,text,text,text,bigint,text) to anon;

notify pgrst, 'reload schema';
commit;
