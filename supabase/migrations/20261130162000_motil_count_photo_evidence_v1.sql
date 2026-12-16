-- Private photo evidence for MOTIL Central physical counts.
alter table public.bodega_motil_stock_counts_v1
  add column if not exists evidence_storage_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'motil-stock-count-evidence',
  'motil-stock-count-evidence',
  false,
  4194304,
  array['image/jpeg','image/png','image/webp','image/heic']
)
on conflict (id) do nothing;

create or replace view public.bodega_motil_stock_count_queue_v1
with (security_invoker = true)
as
select
  c.id,
  c.organization_id,
  c.warehouse_id,
  c.canonical_product_id,
  c.product_code,
  c.product_name,
  c.unit_of_measure,
  c.counted_quantity,
  c.counted_by,
  c.counted_at,
  c.note,
  c.evidence_reference,
  r.decision,
  r.reviewed_by,
  r.reviewed_at,
  r.review_note,
  c.evidence_storage_path
from public.bodega_motil_stock_counts_v1 c
left join public.bodega_motil_stock_count_reviews_v1 r
  on r.organization_id = c.organization_id
 and r.count_id = c.id;

revoke all on public.bodega_motil_stock_count_queue_v1 from public, anon, authenticated;
grant select on public.bodega_motil_stock_count_queue_v1 to service_role;

comment on column public.bodega_motil_stock_counts_v1.evidence_storage_path is
  'Private MOTIL photo evidence object path; accessible only through the organization-scoped Bodega API.';
