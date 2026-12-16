-- One tenant-scoped read, with existing observation formulas and exact product identity precedence.
-- No data, source view, or existing permission changes. Service role only.
create function public.critical_spares_page_v1(
  p_organization_id uuid,
  p_priority text default 'all',
  p_query text default '',
  p_limit integer default 100,
  p_offset integer default 0,
  p_relation_offset integer default 0
) returns jsonb
language sql stable security invoker
set search_path = pg_catalog, public
as $critical_spares$
with inventory as materialized (
  select organization_id, sku,
    sum(quantity)::numeric as quantity_on_hand,
    max(min_stock)::numeric as inventory_min_stock,
    max(snapshot_date) as snapshot_date
  from public.canonical_inventory_current
  where organization_id = p_organization_id
  group by organization_id, sku
),
warehouse as materialized (
  select organization_id, canonical_product_id,
    sum(quantity_reserved)::numeric as quantity_reserved,
    max(reorder_level)::numeric as reorder_level
  from public.warehouse_stock
  where organization_id = p_organization_id and canonical_product_id is not null
  group by organization_id, canonical_product_id
),
wo as materialized (
  select organization_id, canonical_product_id,
    sum(quantity_requested)::numeric as quantity_requested,
    sum(quantity_issued)::numeric as quantity_issued,
    sum(quantity_installed)::numeric as quantity_installed,
    count(distinct work_order_id)::integer as work_order_count,
    count(distinct canonical_asset_id) filter (where canonical_asset_id is not null)::integer as affected_assets
  from public.work_order_parts
  where organization_id = p_organization_id and canonical_product_id is not null
  group by organization_id, canonical_product_id
),
req as materialized (
  select organization_id, canonical_product_id,
    sum(quantity_required)::numeric as quantity_required,
    sum(quantity_shortage)::numeric as quantity_shortage,
    count(distinct work_order_id)::integer as shortage_work_orders,
    count(distinct canonical_asset_id) filter (where canonical_asset_id is not null)::integer as shortage_assets
  from public.work_order_material_requirements
  where organization_id = p_organization_id and canonical_product_id is not null
  group by organization_id, canonical_product_id
),
mov as materialized (
  select m.organization_id, coalesce(m.canonical_product_id, s.canonical_product_id) as product_id,
    sum(case when lower(coalesce(m.movement_type,'')) in ('issue','out','consumption','consume','salida','egreso') then abs(m.quantity) else 0 end)::numeric as outbound_quantity,
    max(m.created_at) filter (where lower(coalesce(m.movement_type,'')) in ('issue','out','consumption','consume','salida','egreso')) as last_outbound_at
  from public.stock_movements m
  left join public.warehouse_stock s on s.id = m.stock_id and s.organization_id = m.organization_id
  where m.organization_id = p_organization_id and coalesce(m.canonical_product_id, s.canonical_product_id) is not null
  group by m.organization_id, coalesce(m.canonical_product_id, s.canonical_product_id)
),
purchases as materialized (
  select pol.organization_id, coalesce(by_id.id, by_code.id) as product_id,
    count(*)::integer as purchase_line_count,
    sum(pol.quantity)::numeric as purchased_quantity,
    count(distinct po.canonical_supplier_id) filter (where po.canonical_supplier_id is not null)::integer as supplier_count,
    min(po.order_date) as first_purchase_date,
    max(po.order_date) as last_purchase_date,
    avg((po.expected_delivery_date - po.order_date)::numeric) filter (
      where po.expected_delivery_date is not null and po.order_date is not null and po.expected_delivery_date >= po.order_date
    ) as committed_lead_days
  from canonical.purchase_order_lines pol
  join canonical.purchase_orders po on po.id = pol.purchase_order_id and po.organization_id = pol.organization_id
  left join canonical.products by_id on by_id.organization_id = pol.organization_id and by_id.id = pol.canonical_product_id
  left join canonical.products by_code on by_code.organization_id = pol.organization_id and pol.canonical_product_id is null and by_code.product_code = pol.product_code
  where pol.organization_id = p_organization_id and coalesce(by_id.id, by_code.id) is not null
  group by pol.organization_id, coalesce(by_id.id, by_code.id)
),
receipts as materialized (
  select gl.organization_id, coalesce(by_id.id, by_code.id) as product_id,
    avg((gr.received_at::date - po.order_date)::numeric) filter (
      where gr.received_at is not null and po.order_date is not null and gr.received_at::date >= po.order_date
    ) as observed_lead_days,
    max(gr.received_at) as last_received_at
  from canonical.goods_receipt_lines gl
  join canonical.goods_receipts gr on gr.id = gl.receipt_id and gr.organization_id = gl.organization_id
  join canonical.purchase_order_lines pol on pol.id = gl.purchase_order_line_id and pol.organization_id = gl.organization_id
  join canonical.purchase_orders po on po.id = pol.purchase_order_id and po.organization_id = gl.organization_id
  left join canonical.products by_id on by_id.organization_id = gl.organization_id and by_id.id = coalesce(gl.canonical_product_id, pol.canonical_product_id)
  left join canonical.products by_code on by_code.organization_id = gl.organization_id and gl.canonical_product_id is null and pol.canonical_product_id is null and by_code.product_code = pol.product_code
  where gl.organization_id = p_organization_id and coalesce(by_id.id, by_code.id) is not null
  group by gl.organization_id, coalesce(by_id.id, by_code.id)
),
relations as materialized (
  select organization_id, source_product_id,
    count(*) filter (where status='approved')::integer as approved_relation_count,
    bool_or(status='approved' and relation_type='obsolete') as approved_obsolete
  from public.spare_part_lifecycle_relations
  where organization_id = p_organization_id
  group by organization_id, source_product_id
), observations as materialized (
select p.organization_id,
  p.id as product_id,
  p.product_code,
  p.name,
  p.family,
  p.unit,
  p.is_active,
  p.is_purchasable,
  inventory.snapshot_date as inventory_snapshot_date,
  p.minimum_stock,
  coalesce(inventory.inventory_min_stock,0) as inventory_min_stock,
  coalesce(warehouse.reorder_level,0) as reorder_level,
  greatest(coalesce(p.minimum_stock,0), coalesce(inventory.inventory_min_stock,0), coalesce(warehouse.reorder_level,0)) as minimum_required,
  coalesce(inventory.quantity_on_hand,0) as quantity_on_hand,
  coalesce(warehouse.quantity_reserved,0) as quantity_reserved,
  coalesce(inventory.quantity_on_hand,0) - coalesce(warehouse.quantity_reserved,0) as quantity_available,
  coalesce(wo.quantity_requested,0) as wo_quantity_requested,
  coalesce(wo.quantity_issued,0) as wo_quantity_issued,
  coalesce(wo.quantity_installed,0) as wo_quantity_installed,
  coalesce(wo.work_order_count,0) as work_order_count,
  greatest(coalesce(wo.affected_assets,0), coalesce(req.shortage_assets,0)) as affected_assets,
  coalesce(req.quantity_required,0) as required_quantity,
  coalesce(req.quantity_shortage,0) as shortage_quantity,
  coalesce(req.shortage_work_orders,0) as shortage_work_orders,
  coalesce(mov.outbound_quantity,0) as outbound_quantity,
  mov.last_outbound_at,
  coalesce(purchases.purchase_line_count,0) as purchase_line_count,
  coalesce(purchases.purchased_quantity,0) as purchased_quantity,
  coalesce(purchases.supplier_count,0) as supplier_count,
  purchases.first_purchase_date,
  purchases.last_purchase_date,
  purchases.committed_lead_days,
  receipts.observed_lead_days,
  receipts.last_received_at,
  coalesce(relations.approved_relation_count,0) as approved_relation_count,
  coalesce(relations.approved_obsolete,false) as approved_obsolete
from canonical.products p
left join inventory on inventory.organization_id=p.organization_id and inventory.sku=p.product_code
left join warehouse on warehouse.organization_id=p.organization_id and warehouse.canonical_product_id=p.id
left join wo on wo.organization_id=p.organization_id and wo.canonical_product_id=p.id
left join req on req.organization_id=p.organization_id and req.canonical_product_id=p.id
left join mov on mov.organization_id=p.organization_id and mov.product_id=p.id
left join purchases on purchases.organization_id=p.organization_id and purchases.product_id=p.id
left join receipts on receipts.organization_id=p.organization_id and receipts.product_id=p.id
left join relations on relations.organization_id=p.organization_id and relations.source_product_id=p.id
where p.organization_id = p_organization_id
)
, classified as materialized (
  select o.*,
    case
      when shortage_quantity > 0 then 'critical'
      when quantity_available < 0 then 'critical'
      when approved_obsolete and (quantity_available > 0 or wo_quantity_requested + outbound_quantity > 0 or purchase_line_count > 0) then 'high'
      when minimum_required > 0 and quantity_available < minimum_required and (wo_quantity_requested + outbound_quantity > 0 or purchase_line_count > 0) then 'high'
      when quantity_available <= 0 and wo_quantity_requested + outbound_quantity > 0 then 'high'
      when quantity_available <= 0 and purchase_line_count > 0 then 'attention'
      when approved_obsolete then 'attention'
      else 'normal'
    end as priority,
    case
      when shortage_quantity > 0 then 'Faltante asociado a una necesidad de OT.'
      when quantity_available < 0 then 'Existencia canónica negativa.'
      when approved_obsolete and (quantity_available > 0 or wo_quantity_requested + outbound_quantity > 0 or purchase_line_count > 0) then 'Producto marcado obsoleto con existencia o demanda registrada.'
      when minimum_required > 0 and quantity_available < minimum_required and (wo_quantity_requested + outbound_quantity > 0 or purchase_line_count > 0) then 'Disponibilidad bajo el mínimo registrado y existe evidencia de demanda.'
      when quantity_available <= 0 and wo_quantity_requested + outbound_quantity > 0 then 'Sin disponibilidad y existe consumo o requerimiento de mantenimiento registrado.'
      when quantity_available <= 0 and purchase_line_count > 0 then 'Sin disponibilidad actual y con historial de compra registrado.'
      when approved_obsolete then 'Obsolescencia aprobada; sin demanda operacional registrada en las fuentes actuales.'
      else 'Sin condición crítica verificable con la información disponible.'
    end as priority_reason
  from observations o
), ranked as materialized (
  select c.*, case priority when 'critical' then 0 when 'high' then 1 when 'attention' then 2 else 3 end as priority_rank
  from classified c
), filtered as materialized (
  select * from ranked
  where priority <> 'normal'
    and (coalesce(p_priority,'all') = 'all' or priority = p_priority)
    and (coalesce(trim(p_query),'') = '' or strpos(lower(concat_ws(' ', product_code, name, coalesce(family,''))), lower(left(trim(p_query),80))) > 0)
), page_rows as (
  select * from filtered
  order by priority_rank, affected_assets desc, shortage_quantity desc, purchase_line_count desc, product_code, product_id
  limit greatest(1,least(coalesce(p_limit,100),100))
  offset greatest(0,least(coalesce(p_offset,0),1000000))
), all_relations as materialized (
  select r.*,
    case when sp.id is not null then jsonb_build_object('id',sp.id,'code',sp.product_code,'name',sp.name) else null end as source_product,
    case when tp.id is not null then jsonb_build_object('id',tp.id,'code',tp.product_code,'name',tp.name) else null end as target_product
  from public.spare_part_lifecycle_relations r
  left join canonical.products sp on sp.organization_id = r.organization_id and sp.id = r.source_product_id
  left join canonical.products tp on tp.organization_id = r.organization_id and tp.id = r.target_product_id
  where r.organization_id = p_organization_id
), relation_page as (
  select * from all_relations order by updated_at desc, id
  limit 100 offset greatest(0,least(coalesce(p_relation_offset,0),1000000))
)
select jsonb_build_object(
  'counts', (select jsonb_build_object(
    'products',count(*),
    'critical',count(*) filter(where priority='critical'),
    'high',count(*) filter(where priority='high'),
    'attention',count(*) filter(where priority='attention'),
    'with_operational_demand',count(*) filter(where wo_quantity_requested > 0 or outbound_quantity > 0),
    'with_purchase_history',count(*) filter(where purchase_line_count > 0),
    'with_observed_lead_time',count(*) filter(where observed_lead_days is not null),
    'with_registered_lead_time',count(*) filter(where committed_lead_days is not null),
    'approved_lifecycle_relations',(select count(*) from all_relations where status='approved')
  ) from ranked),
  'items',coalesce((select jsonb_agg((to_jsonb(p)-'priority_rank') || jsonb_build_object('demand_evidence',jsonb_build_object('work_order_quantity',p.wo_quantity_requested,'movement_out_quantity',p.outbound_quantity,'purchase_lines',p.purchase_line_count)) order by priority_rank, affected_assets desc, shortage_quantity desc, purchase_line_count desc, product_code, product_id) from page_rows p),'[]'::jsonb),
  'relations',coalesce((select jsonb_agg(to_jsonb(r) order by updated_at desc,id) from relation_page r),'[]'::jsonb),
  'page',jsonb_build_object('total',(select count(*) from filtered),'limit',greatest(1,least(coalesce(p_limit,100),100)),'offset',greatest(0,least(coalesce(p_offset,0),1000000))),
  'relationPage',jsonb_build_object('total',(select count(*) from all_relations),'limit',100,'offset',greatest(0,least(coalesce(p_relation_offset,0),1000000)))
);
$critical_spares$;
revoke all on function public.critical_spares_page_v1(uuid,text,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.critical_spares_page_v1(uuid,text,text,integer,integer,integer) to service_role;
