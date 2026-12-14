create or replace function public.guard_geology_formal_interval_responsibility()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.status = 'draft' and new.last_actor_id <> old.created_by then
    raise exception 'Solo quien creó el borrador puede editarlo o enviarlo.' using errcode = '42501';
  end if;

  if old.status = 'submitted' and new.status = 'draft' and new.last_actor_id = old.created_by then
    raise exception 'La devolución corresponde a otro profesional autorizado.' using errcode = '42501';
  end if;

  if old.status = 'submitted' and new.status in ('validated', 'rejected') and (
    new.reviewed_by is distinct from new.last_actor_id or exists (
      select 1 from public.production_geology_formal_interval_events e
      where e.organization_id = old.organization_id and e.interval_id = old.id
        and e.actor_id = new.last_actor_id and e.event_type = 'revise'
        and e.previous_status = 'draft' and e.next_status = 'draft'
    )
  ) then
    raise exception 'Quien editó el intervalo no puede aprobarlo ni rechazarlo.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger geology_formal_responsibility_trg
before update on public.production_geology_formal_intervals
for each row execute function public.guard_geology_formal_interval_responsibility();

revoke execute on function public.guard_geology_formal_interval_responsibility() from public, anon, authenticated;
