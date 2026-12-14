-- Optional, reviewed policy for ordinary production module grants.
-- No production approver, cargo, grant or policy is provisioned by this migration.
-- Existing requests and other modules retain their previous approval requirements.
create table public.role_matrix_single_approval_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations(id),
  approver_profile_id uuid not null references public.profiles(id),
  allowed_modules text[] not null check (
    cardinality(allowed_modules)>0 and allowed_modules <@ array[
      'prod_operaciones','prod_geologia','prod_topografia','prod_quimica',
      'prod_sondaje_exploracion','prod_sondaje_produccion','prod_telemetria']::text[]
  ),
  approval_reference text not null check (length(btrim(approval_reference))>0),
  enabled boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.role_matrix_single_approval_cargos (
  cargo_id uuid primary key references public.cargos(id),
  organization_id uuid not null references public.role_matrix_single_approval_policies(organization_id)
);
alter table public.role_matrix_single_approval_policies enable row level security;
alter table public.role_matrix_single_approval_cargos enable row level security;
revoke all on public.role_matrix_single_approval_policies,public.role_matrix_single_approval_cargos from public,anon,authenticated,service_role;
grant select on public.role_matrix_single_approval_policies,public.role_matrix_single_approval_cargos to service_role;
alter table public.role_matrix_change_requests
  add column single_approval_policy_id uuid references public.role_matrix_single_approval_policies(id),
  add column single_approver_id uuid,
  add column single_decided_by uuid,
  add column single_decided_at timestamptz;

-- Role matrix cargos are global: a shared or administrative cargo cannot enter this policy.
create function public.assert_single_role_matrix_cargo(p_cargo_id uuid,p_org uuid,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles p where p.cargo_id=p_cargo_id and p.organization_id=p_org and p.status='active')
    or exists(
      select 1 from public.profiles p where p.cargo_id=p_cargo_id and (
        p.organization_id is distinct from p_org or p.id=p_actor
        or lower(coalesce(p.role,'')) in ('admin','superadmin','super_admin')
        or exists(select 1 from public.user_roles ur where ur.user_id=p.id
          and (ur.organization_id is distinct from p_org or lower(coalesce(ur.role,'')) in ('admin','superadmin','super_admin')))
        or not exists(select 1 from public.user_roles ur where ur.user_id=p.id and ur.organization_id=p_org)
      )
    ) then raise exception 'cargo is not an exclusive non-admin tenant cargo'; end if;
end $$;
revoke all on function public.assert_single_role_matrix_cargo(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.guard_single_role_matrix_cargo_scope()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_actor uuid;
begin
  if tg_op='UPDATE' then raise exception 'cargo scope is immutable; review a new policy'; end if;
  if tg_op='DELETE' then raise exception 'cargo scope remains bound to preserve tenant isolation'; end if;
  lock table public.profiles,public.user_roles in share row exclusive mode;
  select approver_profile_id into v_actor from public.role_matrix_single_approval_policies where organization_id=new.organization_id;
  if not found then raise exception 'policy missing'; end if;
  perform public.assert_single_role_matrix_cargo(new.cargo_id,new.organization_id,v_actor);
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_cargo_scope() from public,anon,authenticated,service_role;
create trigger guard_single_role_matrix_cargo_scope before insert or update or delete on public.role_matrix_single_approval_cargos
for each row execute function public.guard_single_role_matrix_cargo_scope();

-- Keep an explicitly scoped cargo exclusive even if a user is moved after approval.
create function public.guard_single_role_matrix_profile_scope()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_org uuid;
begin
  select organization_id into v_org from public.role_matrix_single_approval_cargos where cargo_id=new.cargo_id;
  if found and (new.organization_id is distinct from v_org
    or lower(coalesce(new.role,'')) in ('admin','superadmin','super_admin')
    or exists(select 1 from public.user_roles ur where ur.user_id=new.id and
      (ur.organization_id is distinct from v_org or lower(coalesce(ur.role,'')) in ('admin','superadmin','super_admin'))))
    then raise exception 'scoped cargo cannot be assigned outside its non-admin tenant'; end if;
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_profile_scope() from public,anon,authenticated,service_role;
create trigger guard_single_role_matrix_profile_scope before insert or update of cargo_id,organization_id,role on public.profiles
for each row execute function public.guard_single_role_matrix_profile_scope();

create function public.guard_single_role_matrix_membership_scope()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_cargo uuid; v_org uuid;
begin
  select cargo_id into v_cargo from public.profiles where id=new.user_id for share;
  select organization_id into v_org from public.role_matrix_single_approval_cargos where cargo_id=v_cargo;
  if found and (new.organization_id is distinct from v_org or lower(coalesce(new.role,'')) in ('admin','superadmin','super_admin'))
    then raise exception 'scoped cargo cannot receive outside or administrative membership'; end if;
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_membership_scope() from public,anon,authenticated,service_role;
create trigger guard_single_role_matrix_membership_scope before insert or update of user_id,organization_id,role on public.user_roles
for each row execute function public.guard_single_role_matrix_membership_scope();

-- The tenant owner reviews the policy itself separately. Only the enabled policy's
-- exact, active superadmin and administrator membership can perform a decision.
create function public.assert_single_role_matrix_approver(p_org uuid,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles p join public.user_roles ur on ur.user_id=p.id
      where p.id=p_actor and p.organization_id=p_org and p.status='active'
      and lower(p.role) in ('superadmin','super_admin')
      and ur.organization_id=p_org and lower(ur.role) in ('admin','superadmin','super_admin'))
    then raise exception 'active designated superadmin required'; end if;
end $$;
revoke all on function public.assert_single_role_matrix_approver(uuid,uuid) from public,anon,authenticated,service_role;

create function public.guard_single_role_matrix_policy()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.id,new.organization_id,new.approver_profile_id,new.allowed_modules,new.approval_reference,new.created_at)
    is distinct from (old.id,old.organization_id,old.approver_profile_id,old.allowed_modules,old.approval_reference,old.created_at)
    then raise exception 'approval policy is immutable except activation state'; end if;
  if new.enabled then perform public.assert_single_role_matrix_approver(new.organization_id,new.approver_profile_id); end if;
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_policy() from public,anon,authenticated,service_role;
create trigger guard_single_role_matrix_policy before insert or update on public.role_matrix_single_approval_policies
for each row execute function public.guard_single_role_matrix_policy();

-- Only new, explicitly scoped requests are stamped. Legacy dual-stage approval
-- functions cannot decide stamped requests, nor convert historic ones to single approval.
create function public.guard_single_role_matrix_request()
returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare v_policy public.role_matrix_single_approval_policies%rowtype;
begin
  if tg_op='DELETE' then
    if old.single_approval_policy_id is not null then raise exception 'approval history is immutable'; end if;
    return old;
  end if;
  if exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=new.cargo_id and s.organization_id is distinct from new.organization_id)
    then raise exception 'scoped cargo is owned by another organization'; end if;
  if tg_op='UPDATE' and exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=old.cargo_id and s.organization_id is distinct from old.organization_id)
    then raise exception 'historic cross-tenant request cannot modify a scoped cargo'; end if;
  if tg_op='INSERT' then
    if new.single_approval_policy_id is not null or new.single_approver_id is not null
      or new.single_decided_by is not null or new.single_decided_at is not null
      then raise exception 'approval policy is assigned by the server'; end if;
    select * into v_policy from public.role_matrix_single_approval_policies p
      where p.organization_id=new.organization_id and p.enabled and new.module_key=any(p.allowed_modules) for share;
    if found then
      if not exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=new.cargo_id and s.organization_id=new.organization_id)
        then raise exception 'cargo not reviewed for this single approval policy'; end if;
      if new.status<>'pending_area_manager' or new.area_manager_approved_by is not null or new.management_approved_by is not null
        then raise exception 'new request must await explicit approval'; end if;
      new.single_approval_policy_id:=v_policy.id;
      new.single_approver_id:=v_policy.approver_profile_id;
    end if;
    return new;
  end if;
  if (new.single_approval_policy_id,new.single_approver_id) is distinct from (old.single_approval_policy_id,old.single_approver_id)
    then raise exception 'approval policy is immutable'; end if;
  if old.single_approval_policy_id is null then
    if new.single_decided_by is not null or new.single_decided_at is not null then raise exception 'legacy request retains dual approval'; end if;
    return new;
  end if;
  if current_user<>pg_get_userbyid((select relowner from pg_class where oid='public.role_matrix_change_requests'::regclass))
    then raise exception 'single approval must use the decision RPC'; end if;
  if (new.organization_id,new.cargo_id,new.module_key,new.requested_access_level,new.operation,new.reason,new.requested_by,new.requested_at)
    is distinct from (old.organization_id,old.cargo_id,old.module_key,old.requested_access_level,old.operation,old.reason,old.requested_by,old.requested_at)
    or old.status<>'pending_area_manager' or new.status not in ('applied','rejected')
    or new.single_decided_by is distinct from old.single_approver_id or new.single_decided_at is null
    or new.area_manager_approved_by is not null or new.management_approved_by is not null
    or new.management_approval_bypassed_by is not null
    then raise exception 'single approval requires the designated approver and immutable request'; end if;
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_request() from public,anon,authenticated,service_role;
create trigger guard_single_role_matrix_request before insert or update or delete on public.role_matrix_change_requests
for each row execute function public.guard_single_role_matrix_request();

create function public.decide_single_role_matrix_change_as(
  p_actor_id uuid,p_organization_id uuid,p_request_id uuid,p_approve boolean,p_reason text default null
) returns text language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  v_req public.role_matrix_change_requests%rowtype;
  v_policy public.role_matrix_single_approval_policies%rowtype;
  v_now timestamptz:=clock_timestamp();
  v_previous text;
begin
  if p_approve is null then raise exception 'explicit decision required'; end if;
  -- Serialize scope checks with changes to profile/membership assignments.
  lock table public.profiles,public.user_roles in share row exclusive mode;
  select * into v_req from public.role_matrix_change_requests
    where id=p_request_id and organization_id=p_organization_id for update;
  if not found or v_req.single_approval_policy_id is null or v_req.status<>'pending_area_manager'
    then raise exception 'request not available for single approval'; end if;
  select * into v_policy from public.role_matrix_single_approval_policies
    where id=v_req.single_approval_policy_id and organization_id=p_organization_id and enabled for share;
  if not found or p_actor_id is distinct from v_policy.approver_profile_id
    or p_actor_id is distinct from v_req.single_approver_id or not(v_req.module_key=any(v_policy.allowed_modules))
    then raise exception 'designated approval required'; end if;
  perform public.assert_single_role_matrix_approver(p_organization_id,p_actor_id);
  if not p_approve then
    if nullif(btrim(p_reason),'') is null then raise exception 'rejection reason required'; end if;
    update public.role_matrix_change_requests set status='rejected',rejected_by=p_actor_id,rejected_at=v_now,
      rejection_reason=btrim(p_reason),single_decided_by=p_actor_id,single_decided_at=v_now,updated_at=v_now where id=v_req.id;
    return 'rejected';
  end if;
  if not exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=v_req.cargo_id and s.organization_id=p_organization_id)
    then raise exception 'cargo scope revoked'; end if;
  perform public.assert_single_role_matrix_cargo(v_req.cargo_id,p_organization_id,p_actor_id);
  v_previous:=coalesce(current_setting('app.role_matrix_approved_change',true),'0');
  perform set_config('app.role_matrix_approved_change','1',true);
  if v_req.operation='delete' then
    delete from public.role_matrix where cargo_id=v_req.cargo_id and module_key=v_req.module_key;
  elsif v_req.operation='upsert' and v_req.requested_access_level in ('ED','LEC','SR') then
    insert into public.role_matrix(cargo_id,module_key,access_level)
    values(v_req.cargo_id,v_req.module_key,v_req.requested_access_level)
    on conflict(cargo_id,module_key) do update set access_level=excluded.access_level,updated_at=v_now;
  else raise exception 'invalid permission change'; end if;
  perform set_config('app.role_matrix_approved_change',v_previous,true);
  update public.role_matrix_change_requests set status='applied',single_decided_by=p_actor_id,single_decided_at=v_now,
    applied_at=v_now,updated_at=v_now where id=v_req.id;
  return 'applied';
end $$;
revoke all on function public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text) to service_role;
