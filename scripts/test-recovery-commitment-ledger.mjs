import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import process from 'node:process';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {recoveryLinkNote} from '../lib/maintenance/recovery-link.mjs';
import pg from 'pg';
const digest=fields=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const connect=database=>new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,database,ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
const reject=async(promise,code)=>assert.rejects(promise,error=>error.code===code);
test('real local PostgreSQL enforces recovery evidence, unique active commitment, reassignment history and confirmed return',async()=>{
  assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
  assert.match(process.env.PGHOST??'',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'postgres');
  const root=connect('postgres');
  await root.connect();
  const dbName='motil_recovery_commitment_ci';
  const db=connect(dbName);
  const editor=connect(dbName);
  try{
    assert.equal((await root.query('select inet_server_addr() is null local')).rows[0].local,true);
    await root.query('create database motil_recovery_commitment_ci');
    await db.connect();
    assert.equal((await db.query('select inet_server_addr() is null local')).rows[0].local,true);
    await db.query("create schema canonical; create table canonical.assets(id uuid primary key,organization_id uuid not null,asset_code text,name text,asset_type text,category text,location text,criticality text,is_active boolean); create view public.canonical_assets_current as select * from canonical.assets; create table public.organizations(id uuid primary key); create table public.profiles(id uuid primary key,organization_id uuid not null,status text); create table public.maintenance_work_orders(id uuid primary key,organization_id uuid not null,canonical_asset_id uuid, title text, description text, work_type text, status text, created_by uuid); create table public.motil_email_source_manifest(id uuid primary key,organization_id uuid not null,download_state text); grant usage on schema canonical to service_role; grant select on canonical.assets,public.canonical_assets_current,public.profiles,public.maintenance_work_orders,public.motil_email_source_manifest to service_role;");
    await db.query(await read('supabase/migrations/20261102193000_don_jaime_reported_availability_v1.sql'));
    await db.query(await read('supabase/migrations/20261122150000_motil_operational_commitments.sql'));
    await db.query(await read('supabase/migrations/20261122170000_motil_commitment_audit_immutability.sql'));
    await db.query(await read('supabase/migrations/20261211180000_motil_recovery_commitments.sql'));
    await db.query(await read('supabase/migrations/20261211181000_motil_recovery_link_guard.sql'));
    const org=uid(10),foreign=uid(11),owner=uid(12),other=uid(13),outside=uid(14),asset=uid(15),order=uid(16),manifest=uid(17),source=uid(18),row=uid(19);
    await db.query('insert into public.organizations values($1),($2)',[org,foreign]);
    await db.query("insert into public.profiles values($1,$3,'active'),($2,$3,'active'),($4,$5,'active')",[owner,other,org,outside,foreign]);
    await db.query("insert into canonical.assets(id,organization_id,name,is_active) values($1,$2,'Equipo de prueba',true)",[asset,org]);
    const originalTitle='Diagnóstico "freno"';
    const updatedTitle='Diagnóstico del freno de parqueo';
    const description='Revisar presión\ny mando';
    await db.query("insert into public.maintenance_work_orders values($1,$2,$3,$4,$5,'corrective','open',$6)",[order,org,asset,originalTitle,description,owner]);
    await db.query("insert into public.motil_email_source_manifest values($1,$2,'downloaded')",[manifest,org]);
    await db.query("insert into public.maintenance_reported_availability_sources(id,organization_id,mine,reported_date,source_manifest_id,source_file,source_sha256,status,is_current) values($1,$2,'Peumo',(now() at time zone 'America/Santiago')::date,$3,'fixture.xlsx','down','review_required',false)",[source,org,manifest]);
    await db.query("insert into public.maintenance_reported_availability_rows(id,organization_id,source_id,source_row,raw_asset_name,canonical_asset_id,raw_status,normalized_state,availability_classification,reconciliation_status,validation_status,row_hash) values($1,$2,$3,1,'Equipo de prueba',$4,'F/S','unavailable','review_required','matched','review','down-row')",[row,org,source,asset]);
    await db.query('set role service_role');
    const linkReceipt=(title,action='create')=>recoveryLinkNote({
      sourceVersion:digest([row,'down-row','F/S',null,'Reporte Diario',1]),
      orderScope:digest([title,description,'corrective']),
      note:'Decisión humana sobre la OT y el reporte.',
    },action);
    const create=(assignee=owner,receipt=linkReceipt(updatedTitle))=>db.query("insert into public.motil_operational_commitments(organization_id,assignee_profile_id,created_by_profile_id,title,detail,resolution_note,domain,status,due_date,source_reference,recovery_asset_id,recovery_work_order_id,recovery_source_row_id,recovery_restriction,recovery_area) values($1,$2,$3,'Recuperación fixture','Decisión humana fixture',$7,'maintenance','open',(now() at time zone 'America/Santiago')::date,'recovery:'||($4::uuid)::text||':'||($6::uuid)::text,$4::uuid,$5::uuid,$6::uuid,'Materiales por revisar','Mantenimiento') returning id,recovery_revision,recovery_original_due_date::text",[org,assignee,owner,asset,order,row,receipt]);
    assert.equal((await db.query("select public.motil_recovery_observation_v1($1,$2,(now() at time zone 'America/Santiago')::date,'unavailable') id",[foreign,asset])).rows[0].id,null);
    await reject(create(owner,'Sin confirmación explícita'),'40001');
    await editor.connect();
    await editor.query('begin');
    await editor.query('update public.maintenance_work_orders set title=$2 where id=$1',[order,updatedTitle]);
    const staleWrite=reject(create(owner,linkReceipt(originalTitle)),'40001');
    try{
      const deadline=Date.now()+5000;
      let blocked=false;
      while(!blocked&&Date.now()<deadline){
        blocked=(await editor.query('select cardinality(pg_blocking_pids($1))>0 as blocked',[db.processID])).rows[0].blocked;
        if(!blocked)await delay(25);
      }
      assert.equal(blocked,true,'ledger must wait for the concurrent order edit');
      await editor.query('commit');
    }finally{
      await editor.query('rollback');
      await staleWrite;
    }
    assert.equal((await db.query('select count(*)::int as total from public.motil_operational_commitments')).rows[0].total,0);
    await reject(create(outside),'P0001');
    const inserted=(await create()).rows[0],id=inserted.id;
    assert.equal(inserted.recovery_revision,1);
    await reject(create(),'23505');
    await reject(db.query("update public.motil_operational_commitments set status='done',resolution_note='Declaración sin reporte' where id=$1",[id]),'40001');
    await db.query("update public.motil_operational_commitments set due_date=due_date+1,assignee_profile_id=$2,recovery_restriction='Entrega de repuestos',recovery_area='Bodega',domain='warehouse',resolution_note='Cambio de responsable y compromiso' where id=$1 and recovery_revision=1",[id,other]);
    const updated=(await db.query('select recovery_revision,recovery_reschedules,recovery_original_due_date::text,assignee_profile_id from public.motil_operational_commitments where id=$1',[id])).rows[0];
    assert.equal(updated.recovery_revision,2);assert.equal(updated.recovery_reschedules,1);assert.equal(updated.assignee_profile_id,other);assert.equal(updated.recovery_original_due_date,inserted.recovery_original_due_date);
    const audit=(await db.query('select recovery_before,recovery_after from public.motil_operational_commitment_events where commitment_id=$1 order by id desc limit 1',[id])).rows[0];
    assert.equal(audit.recovery_before.assignee_profile_id,owner);assert.equal(audit.recovery_after.assignee_profile_id,other);assert.equal(audit.recovery_after.area,'Bodega');
    assert.equal((await db.query('update public.motil_operational_commitments set resolution_note=$2 where id=$1 and recovery_revision=1',[id,'Intento con revisión antigua'])).rowCount,0);
    await reject(db.query("update public.motil_operational_commitments set recovery_original_due_date=due_date where id=$1",[id]),'40001');
    // Simulate a prior-day commitment in this disposable fixture. Only the
    // isolated test owner seeds a historical clock; all return gates run live.
    await db.query('reset role');
    await db.query('alter table public.motil_operational_commitments disable trigger trg_motil_validate_recovery_commitment');
    await db.query("update public.motil_operational_commitments set recovery_started_on=(now() at time zone 'America/Santiago')::date-1 where id=$1",[id]);
    await db.query('alter table public.motil_operational_commitments enable trigger trg_motil_validate_recovery_commitment');
    await db.query("update public.maintenance_reported_availability_sources set reported_date=reported_date-1 where id=$1",[source]);
    const returnSource=uid(20),returnRow=uid(21);
    await db.query("insert into public.maintenance_reported_availability_sources(id,organization_id,mine,reported_date,source_manifest_id,source_file,source_sha256,status,is_current) values($1,$2,'Peumo',(now() at time zone 'America/Santiago')::date,$3,'return.xlsx','return','review_required',false)",[returnSource,org,manifest]);
    await db.query("insert into public.maintenance_reported_availability_rows(id,organization_id,source_id,source_row,raw_asset_name,canonical_asset_id,raw_status,normalized_state,availability_classification,reconciliation_status,validation_status,row_hash) values($1,$2,$3,1,'Equipo de prueba',$4,'OPERATIVO','available','available','matched','review','return-row')",[returnRow,org,returnSource,asset]);
    await db.query('set role service_role');
    const confirm=()=>db.query("update public.motil_operational_commitments set status='done',recovery_return_row_id=$2,resolution_note='Confirmación humana de retorno' where id=$1 returning status,recovery_return_row_id,recovery_confirmed_at",[id,returnRow]);
    await reject(confirm(),'40001');
    await db.query('reset role');
    await db.query("update public.maintenance_reported_availability_sources set status='official_source',is_current=true where id=$1",[returnSource]);
    await db.query("update public.maintenance_reported_availability_rows set validation_status='valid' where id=$1",[returnRow]);
    await db.query('set role service_role');
    const rereviewedTitle='Inspección del circuito completo';
    await editor.query('update public.maintenance_work_orders set title=$2 where id=$1',[order,rereviewedTitle]);
    await reject(confirm(),'40001');
    await db.query('update public.motil_operational_commitments set resolution_note=$2 where id=$1',[id,linkReceipt(rereviewedTitle,'revalidate')]);
    const completed=(await confirm()).rows[0];
    assert.equal(completed.status,'done');assert.equal(completed.recovery_return_row_id,returnRow);assert.ok(completed.recovery_confirmed_at);
    await reject(db.query("update public.motil_operational_commitments set status='open' where id=$1",[id]),'40001');
    assert.equal((await db.query("select has_function_privilege('authenticated','public.motil_recovery_observation_v1(uuid,uuid,date,text)','execute') permitted")).rows[0].permitted,false);
    await reject(db.query('delete from public.motil_operational_commitments where id=$1',[id]),'42501');
    console.log('RECOVERY_LEDGER_CHECKS: actual migration, isolation, duplicate, original target, reassignment, audit and evidence-gated return');
  }finally{
    await editor.end().catch(()=>undefined);
    await db.end().catch(()=>undefined);
    await root.query('drop database if exists motil_recovery_commitment_ci').catch(()=>undefined);
    await root.end();
  }
});
