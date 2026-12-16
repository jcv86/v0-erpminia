import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import pg from 'pg';

// Uses only the already disposable, socket-only PostgreSQL CI cluster.
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uid(1),other=uid(2),actor=uid(3),outsider=uid(4);
const conn=(database='motil_procurement_test')=>new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,database,ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
const rpc=(client,need,requestedBy=actor)=>client.query('select public.convert_supply_need_to_intake_request($1::uuid,$2::uuid,$3::text) as id',[need,requestedBy,'Fixture']);
const settled=p=>p.then(value=>({value}),error=>({error}));
const authenticate=async(client,user=actor)=>{
  await client.query('set role service_role');
  await client.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-application-user-id':user})]);
};
const assertDenied=async(p,code)=>{await assert.rejects(p,error=>error.code===code);};
async function waitForLock(admin,pid){
  for(let i=0;i<100;i++){
    const r=await admin.query("select exists(select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock') as waiting",[pid]);
    if(r.rows[0].waiting)return;
    await delay(40);
  }
  assert.fail('Concurrent session did not wait on a real PostgreSQL lock');
}
async function fixture(db,n,{status='open',closed=false,needStatus='open',unit='kg',productOrg=org,shortage='1.375',lineStatus='procurement_needed',organization=org}={}){
  const order=uid(n),need=uid(n+1),product=uid(n+2),line=uid(n+3),asset=uid(n+4);
  await db.query('insert into public.maintenance_work_orders(id,organization_id,work_order_number,canonical_asset_id,status,closed_at) values ($1,$2,$3,$4,$5,case when $6::boolean then now() else null end)',[order,organization,'OT-'+n,asset,status,closed]);
  await db.query('insert into public.work_order_supply_needs(id,organization_id,work_order_id,canonical_asset_id,status) values ($1,$2,$3,$4,$5)',[need,organization,order,asset,needStatus]);
  await db.query("insert into canonical.products(id,organization_id,product_code,name,unit,standard_cost) values($1,$2,$3,'Fixture',$4,123.45)",[product,productOrg,'SKU-'+n,unit]);
  await db.query('insert into public.work_order_material_requirements(id,organization_id,work_order_id,canonical_product_id,quantity_required,quantity_available,quantity_shortage,status) values ($1,$2,$3,$4,5,0,$5,$6)',[line,organization,order,product,shortage,lineStatus]);
  return {order,need,product,line,asset};
}
async function snapshot(db,f){
  const r=await db.query("select n.status,n.procurement_request_id,(select count(*)::int from public.procurement_intake_requests where source_supply_need_id=n.id) requests,(select count(*)::int from public.procurement_intake_request_lines l join public.procurement_intake_requests q on q.id=l.intake_request_id where q.source_supply_need_id=n.id) lines,(select count(*)::int from public.work_order_events e where e.work_order_id=n.work_order_id) events from public.work_order_supply_needs n where n.id=$1",[f.need]);
  return r.rows[0];
}
const fixtureSchema=String.raw`
create schema canonical;
create table public.user_roles(user_id uuid not null,organization_id uuid not null,primary key(user_id,organization_id));
-- Same service-role application identity mechanism, synthetic headers only.
create function public.current_application_user_id() returns uuid language sql stable set search_path='public','pg_temp' as $$
  select nullif(coalesce(current_setting('request.headers',true),'{}')::jsonb->>'x-application-user-id','')::uuid
$$;
create table public.maintenance_work_orders(id uuid primary key,organization_id uuid not null,work_order_number text not null,canonical_asset_id uuid,status text,closed_at timestamptz);
create table public.work_order_supply_needs(id uuid primary key,organization_id uuid not null,work_order_id uuid not null unique,canonical_asset_id uuid,status text not null default 'open' check(status in('open','sent_to_procurement','partially_covered','covered','cancelled')),priority text not null default 'medium',required_date date,procurement_request_id uuid,updated_at timestamptz not null default now());
create table canonical.products(id uuid primary key,organization_id uuid not null,product_code text not null,name text not null,unit text,standard_cost numeric);
create table public.work_order_material_requirements(id uuid primary key,organization_id uuid not null,work_order_id uuid not null,canonical_product_id uuid not null,quantity_required numeric not null check(quantity_required>0),quantity_available numeric not null,quantity_shortage numeric,status text not null check(status in('pending','covered','procurement_needed','ordered','received','cancelled')),unique(work_order_id,canonical_product_id));
create table public.procurement_intake_requests(id uuid primary key default gen_random_uuid(),organization_id uuid not null,request_number text not null,source_supply_need_id uuid,work_order_id uuid,canonical_asset_id uuid,requested_by uuid,requested_by_name text,priority text not null default 'medium',required_date date,status text not null default 'draft',justification text,required_supplier_quotes smallint not null default 3 check(required_supplier_quotes between 1 and 3),evidence_scope text not null default 'operational' check(evidence_scope in('operational','uat')),unique(organization_id,source_supply_need_id));
create table public.procurement_intake_request_lines(id uuid primary key default gen_random_uuid(),organization_id uuid not null,intake_request_id uuid not null references public.procurement_intake_requests(id),material_requirement_id uuid,canonical_product_id uuid not null,product_code text,description text,quantity numeric not null check(quantity>0),unit text,estimated_unit_cost numeric,unique(intake_request_id,canonical_product_id));
create table public.work_order_events(id bigint generated always as identity primary key,organization_id uuid not null,work_order_id uuid not null,canonical_asset_id uuid,event_type text not null,actor_id uuid,actor_name text,source_table text,source_record_id text,summary text not null,payload jsonb not null default '{}');
`;

test('purchase conversion: exact candidate migration, service privilege, atomicity and real concurrent row locks',async t=>{
  assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
  assert.match(process.env.PGHOST??'',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'postgres');
  const root=conn('postgres');
  await root.connect();
  try{
    assert.equal((await root.query('select inet_server_addr() is null as local')).rows[0].local,true);
    await root.query('create database motil_procurement_test');
  }finally{await root.end();}
  const admin=conn(),a=conn(),b=conn();
  await Promise.all([admin.connect(),a.connect(),b.connect()]);
  try{
    await admin.query(fixtureSchema);
    const migration=await readFile(new URL('../supabase/migrations/20261210194000_guard_closed_work_order_supply_conversion.sql',import.meta.url),'utf8');
    await admin.query(migration);
    await admin.query('insert into public.user_roles values ($1,$2),($3,$4)',[actor,org,outsider,other]);
    await authenticate(a);await authenticate(b);
    const pid=(await b.query('select pg_backend_pid() as pid')).rows[0].pid;
    await t.test('RPC only service_role; foreign tenant and mismatched actor denied',async()=>{
      const sig='public.convert_supply_need_to_intake_request(uuid,uuid,text)';
      const r=await admin.query("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated,has_function_privilege('service_role',$1,'EXECUTE') service",[sig]);
      assert.deepEqual(r.rows[0],{anon:false,authenticated:false,service:true});
      const f=await fixture(admin,10);
      await a.query('reset role');await a.query('set role authenticated');
      await assertDenied(rpc(a,f.need),'42501');
      await authenticate(a,outsider);
      await assertDenied(rpc(a,f.need,outsider),'42501');
      await authenticate(a);
      await assertDenied(rpc(a,f.need,outsider),'42501');
      assert.equal((await snapshot(admin,f)).requests,0);
    });
    await t.test('historical, cancelled or unverified supply needs cannot generate purchases',async()=>{
      const cases=[{status:'completed',closed:true},{status:'cancelled'},{status:'open',closed:true},{needStatus:'covered'},{needStatus:'partially_covered'},{unit:' '},{productOrg:other},{shortage:'0'},{lineStatus:'cancelled'}];
      for(let i=0;i<cases.length;i++){
        const f=await fixture(admin,100+i*10,cases[i]);
        await assertDenied(rpc(a,f.need),'55000');
        const v=await snapshot(admin,f);
        assert.equal(v.requests,0);assert.equal(v.lines,0);assert.equal(v.events,0);
      }
    });
    await t.test('same need, concurrent retry: only one request, one line, one event and exact decimal',async()=>{
      const f=await fixture(admin,300);
      await a.query('begin');
      const first=await rpc(a,f.need);
      const retry=settled(rpc(b,f.need));
      await waitForLock(admin,pid);
      await a.query('commit');
      const second=await retry;
      assert.ifError(second.error);
      assert.equal(second.value.rows[0].id,first.rows[0].id);
      const v=await snapshot(admin,f);
      assert.equal(v.status,'sent_to_procurement');
      assert.equal(v.requests,1);assert.equal(v.lines,1);assert.equal(v.events,1);
      const line=await admin.query('select quantity::text,unit,estimated_unit_cost::text from public.procurement_intake_request_lines where intake_request_id=$1',[first.rows[0].id]);
      assert.deepEqual(line.rows,[{quantity:'1.375',unit:'kg',estimated_unit_cost:'123.45'}]);
      await admin.query("update public.maintenance_work_orders set status='completed',closed_at=now() where id=$1",[f.order]);
      await admin.query("update public.work_order_supply_needs set status='covered' where id=$1",[f.need]);
      assert.equal((await rpc(a,f.need)).rows[0].id,first.rows[0].id);
      assert.equal((await snapshot(admin,f)).status,'covered');
      assert.equal((await snapshot(admin,f)).events,1);
    });
    await t.test('closure wins: purchase waits for the OT lock then rejects the obsolete need',async()=>{
      const f=await fixture(admin,400);
      // Same order-row lock as close_work_order_safely; no production closure RPC.
      // The monitoring connection uses the local test-cluster owner, not the
      // service-role caller. It observes the actual lock without touching data.
      await a.query('reset role');
      await admin.query('begin');
      await admin.query("update public.maintenance_work_orders set status='completed',closed_at=now() where id=$1",[f.order]);
      const conversion=settled(rpc(b,f.need));
      await waitForLock(a,pid);
      await admin.query('commit');
      await authenticate(a);
      const r=await conversion;
      assert.equal(r.error?.code,'55000');
      const v=await snapshot(admin,f);
      assert.equal(v.requests,0);assert.equal(v.lines,0);assert.equal(v.events,0);
    });
    await t.test('different OTs serialize SCI numbering; historical number gaps cannot collide',async()=>{
      const f=await fixture(admin,500),g=await fixture(admin,510);
      const count=await admin.query('select count(*)::int+2 n from public.procurement_intake_requests where organization_id=$1',[org]);
      const y=(await admin.query("select to_char(current_date,'YYYY') y")).rows[0].y;
      const collision='SCI-'+y+'-'+String(count.rows[0].n).padStart(5,'0');
      await admin.query("insert into public.procurement_intake_requests(organization_id,request_number,status) values($1,$2,'draft')",[org,collision]);
      await a.query('begin');
      const first=await rpc(a,f.need);
      const pending=settled(rpc(b,g.need));
      await waitForLock(admin,pid);
      await a.query('commit');
      const second=await pending;
      assert.ifError(second.error);
      const allocated=await admin.query('select request_number from public.procurement_intake_requests where id in($1,$2)',[first.rows[0].id,second.value.rows[0].id]);
      assert.equal(allocated.rows.length,2);
      assert.equal(new Set([collision,...allocated.rows.map(x=>x.request_number)]).size,3);
    });
    await t.test('event write failure rolls back request, lines and need state',async()=>{
      const f=await fixture(admin,600);
      await admin.query("create function public.fixture_fail_event() returns trigger language plpgsql as $$ begin raise exception 'fixture event failure' using errcode='23514'; end; $$; create trigger fixture_reject_event before insert on public.work_order_events for each row execute function public.fixture_fail_event();");
      await assertDenied(rpc(a,f.need),'23514');
      const v=await snapshot(admin,f);
      assert.deepEqual(v,{status:'open',procurement_request_id:null,requests:0,lines:0,events:0});
    });
    console.log('PURCHASE_CONVERSION_CHECKS: exact migration executed in ephemeral PostgreSQL; grants, isolation, historical needs, decimal, retry, closure race, numbering, rollback');
  }finally{
    await Promise.all([admin.query('rollback').catch(()=>undefined),a.query('rollback').catch(()=>undefined),b.query('rollback').catch(()=>undefined)]);
    await Promise.all([admin.end(),a.end(),b.end()]);
  }
});
