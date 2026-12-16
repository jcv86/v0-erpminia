create table public.gantt_acceptance_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  unit_key text not null check (unit_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  decision text not null check (decision in ('accepted', 'changes_requested')),
  reviewer_profile_id uuid not null references public.profiles(id) on delete restrict,
  reviewer_name text not null check (char_length(trim(reviewer_name)) between 2 and 160),
  comment text not null check (char_length(trim(comment)) between 10 and 4000),
  evidence_reference text check (evidence_reference is null or char_length(trim(evidence_reference)) <= 1000),
  created_at timestamptz not null default now()
);

create index gantt_acceptance_reviews_org_unit_created_idx
  on public.gantt_acceptance_reviews (organization_id, unit_key, created_at desc);

alter table public.gantt_acceptance_reviews enable row level security;
revoke all on table public.gantt_acceptance_reviews from anon, authenticated;
grant all on table public.gantt_acceptance_reviews to service_role;

create or replace function public.prevent_gantt_acceptance_review_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Gantt acceptance reviews are append-only';
end;
$$;

revoke all on function public.prevent_gantt_acceptance_review_mutation() from public, anon, authenticated;

create trigger gantt_acceptance_reviews_append_only
before update or delete on public.gantt_acceptance_reviews
for each row execute function public.prevent_gantt_acceptance_review_mutation();

insert into public.role_matrix (cargo_id, module_key, access_level, updated_at)
select c.id, 'gerencia_gantt_acceptance', 'ED', now()
from public.cargos c
where c.name = 'JEFE ING. PLA MINA'
on conflict (cargo_id, module_key)
do update set access_level = excluded.access_level, updated_at = now();
