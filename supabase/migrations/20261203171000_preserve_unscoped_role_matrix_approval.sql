-- Unscoped cargos retain the existing two-stage approval. Cross-tenant guards remain intact.
create or replace function public.guard_single_role_matrix_request()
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
      where p.organization_id=new.organization_id and p.enabled and new.module_key=any(p.allowed_modules)
        and exists(select 1 from public.role_matrix_single_approval_cargos s
          where s.cargo_id=new.cargo_id and s.organization_id=new.organization_id)
      for share;
    if found then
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
