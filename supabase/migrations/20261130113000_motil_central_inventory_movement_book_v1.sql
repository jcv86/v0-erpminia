-- Central (002) MOTIL movement book. This migration creates no opening balances
-- and does not enable voucher traffic; openings are posted only from a reviewed
-- MOTIL physical count through the authenticated server RPC below.

DO $movement_book_decimal_precondition$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND data_type='numeric' AND numeric_scale=6
        AND ((table_name='warehouse_stock' AND column_name IN ('quantity_on_hand','quantity_reserved','quantity_available'))
          OR (table_name='stock_movements' AND column_name='quantity'))) <> 4 THEN
    RAISE EXCEPTION 'movement book requires the verified numeric(20,6) stock and movement contract';
  END IF;
END
$movement_book_decimal_precondition$;

alter table public.stock_movements
  add column if not exists request_id uuid,
  add column if not exists request_payload jsonb;

create unique index if not exists stock_movements_org_request_idempotency_v1
  on public.stock_movements (organization_id, request_id)
  where request_id is not null;

create table if not exists public.bodega_motil_movement_book_v1 (
  id uuid primary key default gen_random_uuid(),
  book_sequence bigint generated always as identity unique not null,
  organization_id uuid not null references public.organizations(id),
  warehouse_id uuid not null references public.warehouses(id),
  stock_id uuid references public.warehouse_stock(id) on delete restrict,
  canonical_product_id uuid not null references canonical.products(id),
  product_code text not null,
  product_name text not null,
  unit_of_measure text not null,
  movement_kind text not null check (movement_kind in ('opening','receipt','delivery','adjustment','other')),
  posting_state text not null default 'posted' check (posting_state in ('posted','pending_stock_reconciliation')),
  physical_quantity numeric(20,6) not null,
  quantity_delta numeric(20,6) not null,
  balance_after numeric(20,6),
  count_id uuid references public.bodega_motil_stock_counts_v1(id),
  stock_movement_id uuid references public.stock_movements(id) on delete restrict,
  pending_delivery_id uuid references public.warehouse_voucher_stock_reconciliation_queue(id) on delete restrict,
  reference_doc text,
  reference_id uuid,
  reason text,
  actor_profile_id uuid references public.profiles(id),
  actor_auth_user_id uuid references auth.users(id),
  request_id uuid,
  request_payload jsonb,
  created_at timestamptz not null default now(),
  constraint bodega_motil_book_actor_required check (actor_profile_id is not null or actor_auth_user_id is not null),
  constraint bodega_motil_book_request_payload_size check (octet_length(coalesce(request_payload::text,'')) <= 32768)
);

create unique index if not exists bodega_motil_book_source_movement_v1
  on public.bodega_motil_movement_book_v1(stock_movement_id)
  where stock_movement_id is not null;
create unique index if not exists bodega_motil_book_pending_delivery_v1
  on public.bodega_motil_movement_book_v1(pending_delivery_id)
  where pending_delivery_id is not null;
create unique index if not exists bodega_motil_book_request_v1
  on public.bodega_motil_movement_book_v1(organization_id,request_id)
  where request_id is not null;
create unique index if not exists bodega_motil_book_opening_count_v1
  on public.bodega_motil_movement_book_v1(organization_id,count_id)
  where movement_kind='opening' and count_id is not null;
create index if not exists bodega_motil_book_product_history_v1
  on public.bodega_motil_movement_book_v1(organization_id,warehouse_id,canonical_product_id,created_at desc,id desc);

alter table public.bodega_motil_movement_book_v1 enable row level security;
revoke all on public.bodega_motil_movement_book_v1 from public,anon,authenticated,service_role;
grant select on public.bodega_motil_movement_book_v1 to service_role;

create or replace function public.prevent_bodega_motil_movement_book_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  raise exception 'El libro de movimientos MOTIL es inmutable; registra un nuevo movimiento';
end;
$$;
drop trigger if exists bodega_motil_book_immutable_v1 on public.bodega_motil_movement_book_v1;
create trigger bodega_motil_book_immutable_v1
before update or delete on public.bodega_motil_movement_book_v1
for each row execute function public.prevent_bodega_motil_movement_book_mutation_v1();

create or replace function public.capture_bodega_motil_stock_movement_v1()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,canonical,auth as $$
declare
  v_stock public.warehouse_stock%rowtype;
  v_product canonical.products%rowtype;
  v_warehouse_code text;
  v_kind text;
  v_delta numeric(20,6);
  v_profile_id uuid;
begin
  select * into v_stock from public.warehouse_stock where id=new.stock_id and organization_id=new.organization_id;
  if not found or v_stock.warehouse_id is null then return new; end if;
  select code into v_warehouse_code from public.warehouses
    where id=v_stock.warehouse_id and organization_id=new.organization_id;
  if v_warehouse_code is distinct from '002' then return new; end if;
  if v_stock.quantity_on_hand is null then raise exception 'Saldo Central no verificado; movimiento rechazado'; end if;
  if new.canonical_product_id is null or new.canonical_product_id is distinct from v_stock.canonical_product_id then
    raise exception 'Movimiento MOTIL sin identidad de producto canónica para Bodega Central';
  end if;
  select * into v_product from canonical.products
    where id=new.canonical_product_id and organization_id=new.organization_id
      and is_active is true and validation_status='valid' and nullif(btrim(unit),'') is not null;
  if not found then raise exception 'Producto MOTIL no validado para el libro de movimientos'; end if;

  case lower(btrim(new.movement_type))
    when 'opening' then v_kind:='opening'; v_delta:=new.quantity;
    when 'receipt' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'in' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'purchase' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'issue' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'out' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'consumption' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'adjustment_in' then v_kind:='adjustment'; v_delta:=new.quantity;
    when 'adjustment_out' then v_kind:='adjustment'; v_delta:=-new.quantity;
    else raise exception 'unsupported_movement_type_for_central';
  end case;
  if new.performed_by is not null then
    select profile_id into v_profile_id from public.auth_profile_identity_links
      where auth_user_id=new.performed_by order by created_at desc limit 1;
    if v_profile_id is null and exists(select 1 from public.profiles where id=new.performed_by and organization_id=new.organization_id) then
      v_profile_id:=new.performed_by;
    end if;
  end if;
  insert into public.bodega_motil_movement_book_v1 (
    organization_id,warehouse_id,stock_id,canonical_product_id,product_code,product_name,unit_of_measure,
    movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,count_id,stock_movement_id,reference_doc,reference_id,reason,
    actor_profile_id,actor_auth_user_id,request_id,request_payload,created_at
  ) values (
    new.organization_id,v_stock.warehouse_id,v_stock.id,v_product.id,v_product.product_code,v_product.name,v_product.unit,
    v_kind,'posted',abs(new.quantity),v_delta,v_stock.quantity_on_hand,
    case when (lower(btrim(new.movement_type))='opening' and new.reference_doc='motil_opening_count')
           or (lower(btrim(new.movement_type)) in ('adjustment_in','adjustment_out') and new.reference_doc='motil_count_adjustment')
         then new.reference_id else null end,
    new.id,new.reference_doc,new.reference_id,new.reason,v_profile_id,new.performed_by,new.request_id,new.request_payload,new.created_at
  ) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.capture_bodega_motil_stock_movement_v1() from public,anon,authenticated;
drop trigger if exists stock_movement_capture_bodega_motil_book_v1 on public.stock_movements;
create trigger stock_movement_capture_bodega_motil_book_v1
after insert on public.stock_movements
for each row execute function public.capture_bodega_motil_stock_movement_v1();

create or replace function public.capture_bodega_motil_pending_delivery_v1()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,canonical,auth as $$
declare
  v_warehouse_code text;
  v_stock public.warehouse_stock%rowtype;
  v_product canonical.products%rowtype;
  v_auth_actor uuid;
begin
  select code into v_warehouse_code from public.warehouses
    where id=new.warehouse_id and organization_id=new.organization_id;
  if v_warehouse_code is distinct from '002' then return new; end if;
  select * into v_stock from public.warehouse_stock
    where id=new.stock_id and organization_id=new.organization_id and warehouse_id=new.warehouse_id
      and canonical_product_id=new.canonical_product_id;
  if not found then v_stock.id:=null; end if;
  select * into v_product from canonical.products
    where id=new.canonical_product_id and organization_id=new.organization_id
      and is_active and validation_status='valid' and unit=new.unit;
  if not found then raise exception 'Pending Central delivery has an unvalidated product identity'; end if;
  select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l
    where l.profile_id=new.created_by order by l.created_at desc limit 1;
  if v_auth_actor is null and exists(select 1 from auth.users where id=new.created_by) then v_auth_actor:=new.created_by; end if;
  insert into public.bodega_motil_movement_book_v1(
    organization_id,warehouse_id,stock_id,canonical_product_id,product_code,product_name,unit_of_measure,
    movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,pending_delivery_id,
    reference_doc,reference_id,reason,actor_profile_id,actor_auth_user_id,request_id
  ) values (
    new.organization_id,new.warehouse_id,v_stock.id,v_product.id,v_product.product_code,v_product.name,v_product.unit,
    'delivery','pending_stock_reconciliation',new.quantity,0,v_stock.quantity_on_hand,new.id,
    'warehouse_voucher_unreconciled_delivery',new.voucher_id,new.reconciliation_reason,new.created_by,v_auth_actor,new.request_id
  ) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.capture_bodega_motil_pending_delivery_v1() from public,anon,authenticated;
drop trigger if exists warehouse_voucher_capture_bodega_motil_pending_delivery_v1 on public.warehouse_voucher_stock_reconciliation_queue;
create trigger warehouse_voucher_capture_bodega_motil_pending_delivery_v1
after insert on public.warehouse_voucher_stock_reconciliation_queue
for each row execute function public.capture_bodega_motil_pending_delivery_v1();

create or replace function public.motil_bodega_movement_command_v1(
  p_organization_id uuid,p_actor_profile_id uuid,p_action text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,canonical,auth as $$
declare
  v_warehouse public.warehouses%rowtype;
  v_product canonical.products%rowtype;
  v_count public.bodega_motil_stock_counts_v1%rowtype;
  v_review public.bodega_motil_stock_count_reviews_v1%rowtype;
  v_stock public.warehouse_stock%rowtype;
  v_stock_id uuid;
  v_auth_actor uuid;
  v_request uuid;
  v_payload jsonb;
  v_quantity numeric(20,6);
  v_delta numeric(20,6);
  v_movement_id uuid;
  v_result public.bodega_motil_movement_book_v1%rowtype;
  v_count_rows integer;
begin
  if p_action not in ('opening','receipt','adjustment') then raise exception 'invalid_action'; end if;
  if p_organization_id is null or p_actor_profile_id is null then raise exception 'not_authorized'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'invalid_payload'; end if;
  v_request := (p_payload->>'requestId')::uuid;
  if v_request is null then raise exception 'request_id_required'; end if;
  v_payload := p_payload;
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||p_actor_profile_id::text||v_request::text,0));
  select * into v_result from public.bodega_motil_movement_book_v1
    where organization_id=p_organization_id and request_id=v_request;
  if found then
    if v_result.actor_profile_id is distinct from p_actor_profile_id then raise exception 'not_authorized'; end if;
    if v_result.request_payload is distinct from v_payload then raise exception 'idempotency_conflict'; end if;
    return to_jsonb(v_result);
  end if;
  if not exists(select 1 from public.profiles where id=p_actor_profile_id and organization_id=p_organization_id and status='active') then
    raise exception 'not_authorized';
  end if;
  select * into v_warehouse from public.warehouses
    where organization_id=p_organization_id and code='002' for update;
  if not found then raise exception 'central_warehouse_not_configured'; end if;
  if not exists(select 1 from public.bodega_stock_verifier_assignments a
    where a.organization_id=p_organization_id and a.warehouse_id=v_warehouse.id
      and a.profile_id=p_actor_profile_id and a.is_active and (a.expires_at is null or a.expires_at>now())) then
    raise exception 'not_authorized';
  end if;

  if p_action='opening' or p_action='adjustment' then
    select * into v_count from public.bodega_motil_stock_counts_v1
      where organization_id=p_organization_id and id=(p_payload->>'countId')::uuid
        and warehouse_id=v_warehouse.id for update;
    if not found then raise exception 'count_not_found'; end if;
    select * into v_review from public.bodega_motil_stock_count_reviews_v1
      where organization_id=p_organization_id and count_id=v_count.id;
    if not found or v_review.decision<>'approved_for_opening'
      or v_count.counted_by=v_review.reviewed_by then
      raise exception 'count_not_approved_by_independent_people';
    end if;
    if p_action='adjustment' and exists(select 1 from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id
        and s.canonical_product_id=v_count.canonical_product_id and a.count_id=v_count.id) then
      raise exception 'adjustment_requires_new_count';
    end if;
    select * into v_product from canonical.products
      where id=v_count.canonical_product_id and organization_id=p_organization_id
        and is_active and validation_status='valid' and product_code=v_count.product_code and unit=v_count.unit_of_measure;
  else
    select * into v_product from canonical.products
      where id=(p_payload->>'canonicalProductId')::uuid and organization_id=p_organization_id
        and is_active and validation_status='valid';
  end if;
  if not found or v_product.id is null then raise exception 'invalid_product'; end if;

  if p_action='opening' then
    if exists(select 1 from public.bodega_motil_movement_book_v1 where organization_id=p_organization_id and count_id=v_count.id and movement_kind='opening') then
      raise exception 'opening_already_posted';
    end if;
    select count(*),(array_agg(id order by id))[1] into v_count_rows,v_stock_id from public.warehouse_stock
      where organization_id=p_organization_id and warehouse_id=v_warehouse.id and canonical_product_id=v_product.id;
    if v_count_rows>1 then raise exception 'ambiguous_stock'; end if;
    if not exists(select 1 from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id and s.canonical_product_id=v_product.id)
      and (select count(distinct s.canonical_product_id)
      from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id) >= 15 then
      raise exception 'pilot_material_limit_reached';
    end if;
  end if;

  if p_action<>'opening' then
    if coalesce(p_payload->>'quantity','') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$' then raise exception 'invalid_quantity'; end if;
    v_quantity := (p_payload->>'quantity')::numeric;
    if v_quantity<=0 then raise exception 'invalid_quantity'; end if;
  end if;

  if p_action in ('receipt','adjustment') then
    if length(btrim(coalesce(p_payload->>'reason',''))) not between 8 and 500 then raise exception 'reason_required'; end if;
    if p_action='receipt' and length(btrim(coalesce(p_payload->>'reference',''))) not between 3 and 120 then raise exception 'reference_required'; end if;
  end if;

  if p_action='opening' then
    if v_stock_id is null then
      insert into public.warehouse_stock(organization_id,part_code,part_name,quantity_on_hand,quantity_reserved,reorder_level,reorder_quantity,unit_cost,canonical_product_id,warehouse_id,created_at,updated_at)
      values(p_organization_id,v_product.product_code,v_product.name,0,0,coalesce(v_product.minimum_stock,0),0,null,v_product.id,v_warehouse.id,now(),now())
      returning id into v_stock_id;
    end if;
    select * into v_stock from public.warehouse_stock where id=v_stock_id and organization_id=p_organization_id for update;
    if v_stock.quantity_on_hand is distinct from 0 or coalesce(v_stock.quantity_reserved,0)<>0
      or exists(select 1 from public.stock_movements where stock_id=v_stock.id)
      or exists(select 1 from public.bodega_motil_movement_book_v1 where stock_id=v_stock.id) then
      raise exception 'opening_requires_new_zero_position';
    end if;
    update public.warehouse_stock set quantity_on_hand=v_count.counted_quantity,updated_at=now() where id=v_stock.id;
    insert into public.warehouse_voucher_stock_activation(stock_id,count_id,activated_by)
      values(v_stock.id,v_count.id,p_actor_profile_id);
    select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l
      where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
    if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
    if v_count.counted_quantity>0 then
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,'opening',v_count.counted_quantity,'motil_opening_count',v_count.id,v_auth_actor,'Apertura MOTIL desde conteo aprobado',v_product.id,v_request,v_payload)
      returning id into v_movement_id;
      select * into v_result from public.bodega_motil_movement_book_v1 where stock_movement_id=v_movement_id;
    else
      insert into public.bodega_motil_movement_book_v1(organization_id,warehouse_id,stock_id,canonical_product_id,product_code,product_name,unit_of_measure,movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,count_id,reference_doc,reference_id,reason,actor_profile_id,actor_auth_user_id,request_id,request_payload)
      values(p_organization_id,v_warehouse.id,v_stock.id,v_product.id,v_product.product_code,v_product.name,v_product.unit,'opening','posted',0,0,0,v_count.id,'motil_opening_count',v_count.id,'Apertura MOTIL desde conteo aprobado',p_actor_profile_id,v_auth_actor,v_request,v_payload)
      returning * into v_result;
    end if;
  else
    select count(*),(array_agg(id order by id))[1] into v_count_rows,v_stock_id from public.warehouse_stock
      where organization_id=p_organization_id and warehouse_id=v_warehouse.id and canonical_product_id=v_product.id;
    if v_count_rows<>1 then raise exception 'stock_not_found_or_ambiguous'; end if;
    select * into v_stock from public.warehouse_stock where id=v_stock_id and organization_id=p_organization_id for update;
    if not exists(select 1 from public.warehouse_voucher_stock_activation a where a.stock_id=v_stock.id) then raise exception 'material_not_in_pilot'; end if;
    if v_stock.quantity_on_hand is null or v_stock.quantity_reserved is null then raise exception 'stock_balance_unverified'; end if;
    if p_action='adjustment' then
      if not exists(select 1 from public.warehouse_voucher_stock_activation a
        join public.bodega_motil_stock_counts_v1 opening_count on opening_count.id=a.count_id
        where a.stock_id=v_stock.id and v_count.canonical_product_id=v_stock.canonical_product_id
          and v_count.counted_at>opening_count.counted_at) then raise exception 'adjustment_requires_new_count'; end if;
      v_delta:=v_count.counted_quantity-v_stock.quantity_on_hand;
      if v_delta=0 then raise exception 'no_adjustment_required'; end if;
      if v_stock.quantity_on_hand+v_delta<coalesce(v_stock.quantity_reserved,0) then raise exception 'adjustment_below_reserved_stock'; end if;
      update public.warehouse_stock set quantity_on_hand=quantity_on_hand+v_delta,updated_at=now() where id=v_stock.id;
      select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
      if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,case when v_delta>0 then 'adjustment_in' else 'adjustment_out' end,abs(v_delta),'motil_count_adjustment',v_count.id,v_auth_actor,btrim(p_payload->>'reason'),v_product.id,v_request,v_payload)
      returning id into v_movement_id;
    else
      update public.warehouse_stock set quantity_on_hand=quantity_on_hand+v_quantity,updated_at=now() where id=v_stock.id;
      select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
      if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,'receipt',v_quantity,'motil_manual_receipt',null,v_auth_actor,btrim(p_payload->>'reason')||' · '||btrim(p_payload->>'reference'),v_product.id,v_request,v_payload)
      returning id into v_movement_id;
    end if;
    select * into v_result from public.bodega_motil_movement_book_v1 where stock_movement_id=v_movement_id;
  end if;
  if v_result.id is null then raise exception 'movement_book_write_failed'; end if;
  return to_jsonb(v_result);
end;
$$;

revoke all on function public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb) to service_role;

create or replace view public.bodega_motil_movement_book_queue_v1
with (security_invoker=true) as
select b.*, sum(b.quantity_delta) over (
  partition by b.organization_id,b.warehouse_id,b.canonical_product_id
  order by b.book_sequence rows between unbounded preceding and current row
) as ledger_balance
from public.bodega_motil_movement_book_v1 b;
revoke all on public.bodega_motil_movement_book_queue_v1 from public,anon,authenticated;
grant select on public.bodega_motil_movement_book_queue_v1 to service_role;

create or replace view public.bodega_motil_pilot_stock_v1
with (security_invoker=true) as
select s.organization_id,s.warehouse_id,s.id as stock_id,s.canonical_product_id,
  p.product_code,p.name as product_name,p.unit as unit_of_measure,
  s.quantity_on_hand,s.quantity_reserved,s.quantity_available,
  a.count_id,a.activated_at as opened_at
from public.warehouse_voucher_stock_activation a
join public.warehouse_stock s on s.id=a.stock_id
join public.warehouses w on w.id=s.warehouse_id and w.organization_id=s.organization_id and w.code='002'
join public.bodega_motil_stock_counts_v1 c on c.id=a.count_id and c.organization_id=s.organization_id
  and c.warehouse_id=s.warehouse_id and c.canonical_product_id=s.canonical_product_id
join public.bodega_motil_stock_count_reviews_v1 r on r.organization_id=c.organization_id
  and r.count_id=c.id and r.decision='approved_for_opening'
join canonical.products p on p.id=s.canonical_product_id and p.organization_id=s.organization_id;
revoke all on public.bodega_motil_pilot_stock_v1 from public,anon,authenticated;
grant select on public.bodega_motil_pilot_stock_v1 to service_role;

comment on table public.bodega_motil_movement_book_v1 is
  'Append-only Central (002) MOTIL quantity ledger. Each opening requires a separately reviewed physical count; receipt and delivery are sourced from atomic stock movements.';
