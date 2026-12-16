create or replace function public.convert_supply_need_to_intake_request(p_supply_need_id uuid, p_requested_by uuid default null, p_requested_by_name text default null)
returns uuid
language plpgsql
security definer
set search_path to 'public','canonical','pg_temp'
as $function$
declare
  v_need public.work_order_supply_needs%rowtype;
  v_work_order public.maintenance_work_orders%rowtype;
  v_request_id uuid;
  v_request_number text;
  v_count bigint;
  v_org uuid;
  v_order uuid;
  v_actor uuid;
  v_line_count bigint;
begin
  -- Use the same lock order as close_work_order_safely: OT, then supply need.
  v_actor := public.current_application_user_id();
  select organization_id,work_order_id into v_org,v_order from public.work_order_supply_needs where id=p_supply_need_id;
  if not found or v_actor is null or (p_requested_by is not null and p_requested_by<>v_actor) or not exists (
    select 1 from public.user_roles ur where ur.user_id=v_actor and ur.organization_id=v_org
  ) then raise exception 'Necesidad no autorizada' using errcode='42501'; end if;
  select * into v_work_order from public.maintenance_work_orders where organization_id=v_org and id=v_order for update;
  if not found then raise exception 'Orden de trabajo no encontrada' using errcode='55000'; end if;
  select * into v_need from public.work_order_supply_needs where id=p_supply_need_id and organization_id=v_org and work_order_id=v_order for update;
  if not found then raise exception 'Necesidad cambió' using errcode='55000'; end if;

  select id into v_request_id
  from public.procurement_intake_requests
  where organization_id=v_need.organization_id
    and source_supply_need_id=v_need.id;

  if v_request_id is not null then
    -- Idempotent retry; never reopen a historical or already covered need.
    return v_request_id;
  end if;

  if v_work_order.closed_at is not null or coalesce(v_work_order.status,'') not in ('open','in_progress')
     or v_need.status<>'open' or v_need.procurement_request_id is not null
     or v_need.canonical_asset_id is distinct from v_work_order.canonical_asset_id
  then raise exception 'OT o necesidad requiere conciliación; no crear compra' using errcode='55000'; end if;

  -- Lock the original lines before counting and copying them.
  perform 1 from public.work_order_material_requirements r
    where r.organization_id=v_org and r.work_order_id=v_order order by r.id for update;
  select count(*) into v_line_count from public.work_order_material_requirements r
    where r.organization_id=v_org and r.work_order_id=v_order and r.quantity_shortage>0 and r.status<>'cancelled';
  if v_line_count=0 then raise exception 'La necesidad no tiene faltantes pendientes' using errcode='55000'; end if;
  if exists (select 1 from public.work_order_material_requirements r
    left join canonical.products p on p.organization_id=r.organization_id and p.id=r.canonical_product_id
    where r.organization_id=v_org and r.work_order_id=v_order and r.quantity_shortage>0 and r.status<>'cancelled'
      and (p.id is null or nullif(trim(p.unit),'') is null))
  then raise exception 'Producto o unidad sin conciliar' using errcode='55000'; end if;

  -- Serialize numbering across different OTs in this organization. The
  -- legacy count+1 alone can allocate the same number in concurrent calls
  -- (or reuse a number after deletion). Keep the established SCI format.
  perform pg_advisory_xact_lock(hashtextextended('motil:procurement-intake-number:'||v_org::text,0));
  select count(*)+1 into v_count
  from public.procurement_intake_requests
  where organization_id=v_org;
  loop
    v_request_number := 'SCI-'||to_char(current_date,'YYYY')||'-'||lpad(v_count::text,greatest(5,length(v_count::text)),'0');
    exit when not exists (
      select 1 from public.procurement_intake_requests
      where organization_id=v_org and request_number=v_request_number
    );
    v_count:=v_count+1;
  end loop;

  insert into public.procurement_intake_requests(
    organization_id,request_number,source_supply_need_id,work_order_id,canonical_asset_id,
    requested_by,requested_by_name,priority,required_date,status,justification
  ) values (
    v_need.organization_id,v_request_number,v_need.id,v_need.work_order_id,v_need.canonical_asset_id,
    coalesce(p_requested_by,public.current_application_user_id()),p_requested_by_name,
    coalesce(v_need.priority,'medium'),v_need.required_date,'draft',
    'Faltante de materiales para '||v_work_order.work_order_number
  ) returning id into v_request_id;

  insert into public.procurement_intake_request_lines(
    organization_id,intake_request_id,material_requirement_id,canonical_product_id,
    product_code,description,quantity,unit,estimated_unit_cost
  )
  select r.organization_id,v_request_id,r.id,r.canonical_product_id,
         p.product_code,p.name,r.quantity_shortage,p.unit,p.standard_cost
  from public.work_order_material_requirements r
  join canonical.products p on p.id=r.canonical_product_id and p.organization_id=r.organization_id
  where r.organization_id=v_org and r.work_order_id=v_need.work_order_id
    and r.quantity_shortage>0
    and r.status<>'cancelled';

  get diagnostics v_count=row_count;
  if v_count<>v_line_count then raise exception 'Cobertura de materiales cambió' using errcode='55000'; end if;
  update public.work_order_supply_needs
  set status='sent_to_procurement',
      procurement_request_id=v_request_id,
      updated_at=now()
  where id=v_need.id and organization_id=v_org;

  insert into public.work_order_events(
    organization_id,work_order_id,canonical_asset_id,event_type,actor_id,actor_name,
    source_table,source_record_id,summary,payload
  ) values (
    v_need.organization_id,v_need.work_order_id,v_need.canonical_asset_id,
    'procurement_intake_created',public.current_application_user_id(),p_requested_by_name,
    'procurement_intake_requests',v_request_id::text,
    'Solicitud de compra creada desde faltante de materiales',
    jsonb_build_object('intake_request_id',v_request_id,'request_number',v_request_number)
  );

  return v_request_id;
end;
$function$;

-- Preserve the live hardened grant. Never expose this SECURITY DEFINER RPC to clients.
revoke all on function public.convert_supply_need_to_intake_request(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.convert_supply_need_to_intake_request(uuid,uuid,text) to service_role;
