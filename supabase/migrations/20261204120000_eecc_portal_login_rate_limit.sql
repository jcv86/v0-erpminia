create table if not exists public.eecc_portal_login_attempts (
  attempt_key text primary key,
  window_started_at timestamptz not null default now(),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.eecc_portal_login_attempts enable row level security;
revoke all on public.eecc_portal_login_attempts from public, anon, authenticated;
grant all on public.eecc_portal_login_attempts to service_role;

create or replace function public.eecc_portal_login_attempt(p_attempt_key text, p_success boolean)
returns table(allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_attempt public.eecc_portal_login_attempts%rowtype;
begin
  if p_attempt_key is null or length(p_attempt_key) <> 64 then
    return query select false, 0;
    return;
  end if;

  insert into public.eecc_portal_login_attempts(attempt_key)
  values (p_attempt_key)
  on conflict (attempt_key) do nothing;

  select * into current_attempt
  from public.eecc_portal_login_attempts
  where attempt_key = p_attempt_key
  for update;

  if current_attempt.locked_until is not null and current_attempt.locked_until > now() then
    return query select false, greatest(1, ceil(extract(epoch from (current_attempt.locked_until - now())))::integer);
    return;
  end if;

  if p_success then
    delete from public.eecc_portal_login_attempts where attempt_key = p_attempt_key;
    return query select true, 0;
    return;
  end if;

  if current_attempt.window_started_at < now() - interval '15 minutes' then
    update public.eecc_portal_login_attempts
    set window_started_at = now(), failed_attempts = 1, locked_until = null, updated_at = now()
    where attempt_key = p_attempt_key;
    return query select true, 0;
    return;
  end if;

  update public.eecc_portal_login_attempts
  set failed_attempts = failed_attempts + 1,
      locked_until = case when failed_attempts + 1 >= 5 then now() + interval '30 minutes' else null end,
      updated_at = now()
  where attempt_key = p_attempt_key
  returning * into current_attempt;

  if current_attempt.locked_until is not null then
    return query select false, 1800;
    return;
  end if;

  return query select true, 0;
end;
$$;

revoke all on function public.eecc_portal_login_attempt(text, boolean) from public, anon, authenticated;
grant execute on function public.eecc_portal_login_attempt(text, boolean) to service_role;
