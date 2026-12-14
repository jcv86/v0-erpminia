-- Documentary review receipts; never modify production or stock data.
create table public.production_mineral_closure_review_events(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 source_document_id uuid not null references public.production_source_documents(id),
 source_revision text not null check(source_revision ~ '^[0-9a-f]{64}$'),
 closure_date date not null,
 case_kind text not null check(case_kind in ('opening_adjustment','difference','missing_evidence')),
 previous_event_id uuid references public.production_mineral_closure_review_events(id),
 state text not null check(state in ('submitted','returned','acknowledged')),
 actor_id uuid not null references public.profiles(id),
 actor_name text not null,
 note text not null check(length(btrim(note)) between 8 and 2000),
 evidence_reference text not null check(length(btrim(evidence_reference)) between 3 and 1000),
 created_at timestamptz not null default clock_timestamp(),
 check(state<>'acknowledged' or case_kind='opening_adjustment')
);
create index mineral_closure_review_current_idx on public.production_mineral_closure_review_events(organization_id,source_revision,closure_date,created_at desc,id desc);
create index mineral_closure_review_history_idx on public.production_mineral_closure_review_events(organization_id,closure_date,created_at desc,id desc);
alter table public.production_mineral_closure_review_events enable row level security;
revoke all on public.production_mineral_closure_review_events from public,anon,authenticated,service_role;
grant select on public.production_mineral_closure_review_events to service_role;
create policy mineral_closure_backend_read on public.production_mineral_closure_review_events for select to service_role using(true);
create function public.prevent_mineral_closure_review_mutation() returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin raise exception 'closure review receipts are immutable'; end; $$;
create trigger mineral_closure_review_immutable before update or delete on public.production_mineral_closure_review_events for each row execute function public.prevent_mineral_closure_review_mutation();
revoke all on function public.prevent_mineral_closure_review_mutation() from public,anon,authenticated,service_role;

-- Source selection matches the existing reconciler; exact normalized rows and document form the version.
create function public.read_minas_stock_review_snapshot(p_org uuid) returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare docs jsonb; doc jsonb; records jsonb; revision text;
begin
 select coalesce(jsonb_agg(to_jsonb(d) order by d.period_end desc,d.created_at desc,d.id),'[]'::jsonb) into docs
 from (select id,source_file,source_file_sha256,period_start,period_end,created_at from public.production_source_documents
 where organization_id=p_org and canonical_role='canonical' and source_kind='actual' and source_file ilike 'Nueva stock %.xlsx' and period_end is not null
 order by period_end desc,created_at desc,id limit 2)d;
 if jsonb_array_length(docs)=0 then return jsonb_build_object('state','missing'); end if;
 if docs->0->>'period_end'=docs->1->>'period_end' then return jsonb_build_object('state','conflict'); end if;
 doc:=docs->0;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) into records from (
 select id,record_type,source_sheet,source_row,normalized_values from public.production_source_normalized_records
 where organization_id=p_org and source_file_sha256=doc->>'source_file_sha256' and semantic_status='source_reported'
 and record_type in ('stock_week_extraction_peumo','stock_week_extraction_don_jaime','stock_week_transport_total','stock_week_consumption_plant','stock_week_net_change','stock_plant_balance_snapshot','stock_week_initial_balance_source')
 order by id limit 100)r;
 if jsonb_array_length(records)>=100 then return jsonb_build_object('state','unavailable'); end if;
 revision:=encode(sha256(convert_to(jsonb_build_array(doc,records)::text,'UTF8')),'hex');
 return jsonb_build_object('state','available','document',doc,'rows',records,'revision',revision);
end; $$;
revoke all on function public.read_minas_stock_review_snapshot(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_minas_stock_review_snapshot(uuid) to service_role;

create function public.read_minas_closure_reviews(p_org uuid,p_revision text,p_date date) returns jsonb
language sql stable security invoker set search_path=pg_catalog,public as $$
select jsonb_build_object(
 'current',coalesce((select jsonb_agg(to_jsonb(e) order by e.closure_date) from
 (select distinct on(closure_date) id,closure_date,case_kind,state,actor_name,note,evidence_reference,created_at,source_revision
 from public.production_mineral_closure_review_events where organization_id=p_org and source_revision=p_revision order by closure_date,created_at desc,id desc)e),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc,h.id desc) from
 (select id,closure_date,case_kind,state,actor_name,note,evidence_reference,created_at,source_revision
 from public.production_mineral_closure_review_events where organization_id=p_org and closure_date=p_date order by created_at desc,id desc limit 50)h),'[]'::jsonb));
$$;
revoke all on function public.read_minas_closure_reviews(uuid,text,date) from public,anon,authenticated,service_role;
grant execute on function public.read_minas_closure_reviews(uuid,text,date) to service_role;

create function public.record_minas_closure_review(p_org uuid,p_actor uuid,p_document uuid,p_revision text,p_date date,p_kind text,p_action text,p_previous uuid,p_note text,p_reference text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor_cargo text; actor_name_value text; snapshot jsonb; prior public.production_mineral_closure_review_events; receipt public.production_mineral_closure_review_events; next_state text;
begin
 select c.name,p.full_name into actor_cargo,actor_name_value from public.profiles p join public.cargos c on c.id=p.cargo_id
 join public.role_matrix m on m.cargo_id=c.id and m.module_key='prod_operaciones' and m.access_level='ED'
 where p.id=p_actor and p.organization_id=p_org and p.status='active' and exists(select 1 from public.user_roles u where u.user_id=p.id and u.organization_id=p_org);
 if actor_name_value is null or actor_cargo not in ('JEFE ING. PLA MINA','ASISTENTE INGENIERÍA Y PLANIFICACIÓN MINAS') then raise exception using errcode='42501',message='No autorizado para revisar este cierre'; end if;
 if p_date is null or p_kind is null or p_kind not in ('opening_adjustment','difference','missing_evidence') or p_revision is null or p_revision !~ '^[0-9a-f]{64}$'
 or p_note is null or length(btrim(p_note)) not between 8 and 2000 or p_reference is null or length(btrim(p_reference)) not between 3 and 1000
 then raise exception using errcode='22023',message='Antecedentes inválidos'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||p_revision||':'||p_date::text,0));
 snapshot:=public.read_minas_stock_review_snapshot(p_org);
 if snapshot->>'state' is distinct from 'available' or snapshot->>'revision' is distinct from p_revision or snapshot->'document'->>'id' is distinct from p_document::text
 or (snapshot->'document'->>'period_start') is null or p_date<(snapshot->'document'->>'period_start')::date or p_date>(snapshot->'document'->>'period_end')::date
 then raise exception using errcode='40001',message='La fuente del cierre cambió'; end if;
 select * into prior from public.production_mineral_closure_review_events where organization_id=p_org and source_revision=p_revision and closure_date=p_date order by created_at desc,id desc limit 1;
 if prior.id is distinct from p_previous or (prior.id is not null and prior.case_kind<>p_kind) then raise exception using errcode='40001',message='La revisión cambió'; end if;
 if p_action='submit' and actor_cargo='ASISTENTE INGENIERÍA Y PLANIFICACIÓN MINAS' and (prior.id is null or prior.state='returned') then next_state:='submitted';
 elsif p_action='return' and actor_cargo='JEFE ING. PLA MINA' and prior.state='submitted' and prior.actor_id<>p_actor then next_state:='returned';
 elsif p_action='acknowledge' and actor_cargo='JEFE ING. PLA MINA' and prior.state='submitted' and prior.actor_id<>p_actor and p_kind='opening_adjustment' then next_state:='acknowledged';
 else raise exception using errcode='42501',message='Acción no permitida para este cargo o estado'; end if;
 insert into public.production_mineral_closure_review_events(organization_id,source_document_id,source_revision,closure_date,case_kind,previous_event_id,state,actor_id,actor_name,note,evidence_reference)
 values(p_org,p_document,p_revision,p_date,p_kind,p_previous,next_state,p_actor,actor_name_value,btrim(p_note),btrim(p_reference)) returning * into receipt;
 return to_jsonb(receipt);
end; $$;
revoke all on function public.record_minas_closure_review(uuid,uuid,uuid,text,date,text,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.record_minas_closure_review(uuid,uuid,uuid,text,date,text,text,uuid,text,text) to service_role;
