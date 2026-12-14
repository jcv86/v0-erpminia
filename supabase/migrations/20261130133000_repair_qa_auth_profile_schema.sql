-- Restore the auth/profile contract required by the application login path.
-- QA branches restored from the historical migration chain may have the
-- original minimal profiles table but not the later auth-facing columns.
alter table public.profiles
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists role text,
  add column if not exists cargo_id uuid references public.cargos(id) on delete set null,
  add column if not exists status text not null default 'active';

create table if not exists public.auth_profile_identity_links (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  linked_email text not null,
  link_reason text not null default 'verified_email_legacy_bridge',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.auth_profile_identity_links enable row level security;
revoke all on public.auth_profile_identity_links from anon, authenticated;
grant select, insert, update, delete on public.auth_profile_identity_links to service_role;

drop policy if exists auth_profile_identity_links_deny_client_access
  on public.auth_profile_identity_links;
create policy auth_profile_identity_links_deny_client_access
  on public.auth_profile_identity_links
  for all to anon, authenticated
  using (false)
  with check (false);

create index if not exists auth_profile_identity_links_profile_idx
  on public.auth_profile_identity_links(profile_id);
