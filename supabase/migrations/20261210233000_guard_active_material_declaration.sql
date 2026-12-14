-- Narrow guard for the already existing declaration RPC. No stock or OT state changes.
create or replace function public.declare_active_work_order_materials_v2(
  p_organization_id uuid,
  p_work_order_id uuid,
  p_requires_materials boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.current_application_user_id();
  v_wo public.maintenance_work_orders%rowtype;
begin
  if v_actor is null or not exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_actor and ur.organization_id = p_organization_id
  ) then
    raise exception using errcode = '42501', message = 'No autorizado';
  end if;
  select * into v_wo
  from public.maintenance_work_orders
  where id = p_work_order_id and organization_id = p_organization_id
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'OT no disponible';
  end if;
  if v_wo.created_by is null
    or v_wo.status is null
    or v_wo.status::text not in ('open','assigned','pending','planned','in_progress','paused')
    or p_requires_materials is null
    or exists (
      select 1 from public.work_order_supervisor_reviews sr
      where sr.organization_id = p_organization_id and sr.work_order_id = p_work_order_id and sr.status = 'approved'
    )
    or (p_requires_materials is false and exists (
      select 1 from public.work_order_material_requirements r
      where r.organization_id = p_organization_id and r.work_order_id = p_work_order_id and r.status <> 'cancelled'
    ))
  then
    raise exception using errcode = '55000', message = 'Declaración no disponible para esta OT';
  end if;
  if v_wo.materials_required is not distinct from p_requires_materials and v_wo.materials_reviewed_at is not null then
    return jsonb_build_object('work_order_id', v_wo.id, 'materials_required', v_wo.materials_required,
      'materials_reviewed_at', v_wo.materials_reviewed_at, 'idempotent', true);
  end if;
  return public.declare_work_order_materials_v1(p_organization_id, p_work_order_id, p_requires_materials);
end;
$$;
revoke all on function public.declare_active_work_order_materials_v2(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.declare_active_work_order_materials_v2(uuid, uuid, boolean) to service_role;
