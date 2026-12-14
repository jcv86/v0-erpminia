import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import pg from 'pg';
import { prepareReportedAvailabilityImport } from '../lib/maintenance/availability-ingest-lock.mjs';

const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const revision = '2026-01-01T00:00:00.123456+00:00';
const sql = 'select public.reconcile_reported_availability_identity_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::uuid,$9::text,$10::jsonb) as result';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const matchedFields = [{field:'Nombre',value:'Equipo A',terms:['Equipo']}];
const args = (n, request, actor=uid(90)) => [uid(n),actor,uid(request),uid(n+2),uid(n+1),'hash-'+n,revision,uid(n+3),'Identidad contrastada con evidencia.',JSON.stringify(matchedFields)];
const settled = promise => promise.then(value => ({ value }), error => ({ error }));
const connection = () => new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,
  database:'postgres',ssl:false,connectionTimeoutMillis:5000,statement_timeout:12000});

async function waitForAdvisory(admin, pid) {
  for (let attempt=0; attempt<60; attempt++) {
    const status=await admin.query("select exists(select 1 from pg_locks where pid=$1 and locktype='advisory' and not granted) as waiting",[pid]);
    if (status.rows[0].waiting) return;
    await delay(50);
  }
  assert.fail('Second session never waited on the actual advisory lock');
}

async function fixture(db,n) {
  await db.query('insert into canonical.assets(id,organization_id,is_active) values ($1,$2,true)',[uid(n+3),uid(n)]);
  await db.query("insert into public.maintenance_reported_availability_sources(id,organization_id,mine,reported_date,source_file,source_sha256,status,is_current) values ($1,$2,'Don Jaime',(now() at time zone 'America/Santiago')::date,'fixture.xlsx',$3,'review_required',false)",[uid(n+1),uid(n),'source-'+n]);
  await db.query("insert into public.maintenance_reported_availability_rows(id,organization_id,source_id,source_row,raw_asset_name,raw_status,normalized_state,availability_classification,row_hash,updated_at) values ($1,$2,$3,1,'Equipo A','OPERATIVO','available','review_required',$4,$5::timestamptz)",[uid(n+2),uid(n),uid(n+1),'hash-'+n,revision]);
}

test('two independent PostgreSQL sessions serialize reviewer/reviewer and both importer/reviewer lock orders', async () => {
  assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
  assert.match(process.env.PGHOST ?? '',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'postgres');
  const admin=connection(), a=connection(), b=connection();
  await Promise.all([admin.connect(),a.connect(),b.connect()]);
  try {
    assert.equal((await admin.query('select inet_server_addr() is null as local')).rows[0].local,true);
    await admin.query("create role anon; create role authenticated; create role service_role bypassrls; create schema canonical; create table canonical.assets (id uuid primary key, organization_id uuid not null, asset_code text, name text, asset_type text, category text, location text, criticality text, is_active boolean); create view public.canonical_assets_current as select * from canonical.assets; create table public.motil_email_source_manifest (id uuid primary key); grant usage on schema canonical to service_role; grant select,update on canonical.assets to service_role; grant select on public.canonical_assets_current to service_role;");
    await admin.query(await read('supabase/migrations/20261102193000_don_jaime_reported_availability_v1.sql'));
    await admin.query(await read('supabase/review/availability-identity-reconciliation-v1.sql'));
    for (const n of [10,20,30]) await fixture(admin,n);
    await a.query('set role service_role'); await b.query('set role service_role');
    const pid=(await b.query('select pg_backend_pid() as pid')).rows[0].pid;

    // A wins, B waits on the actual lock and cannot make a second decision on the old revision.
    await a.query('begin');
    const first=await a.query(sql,args(10,100));
    const second=settled(b.query(sql,args(10,101,uid(91))));
    await waitForAdvisory(admin,pid);
    await a.query('commit');
    const duplicate=await second;
    assert.equal(first.rows[0].result.replayed,false);
    assert.deepEqual(first.rows[0].result.matchedFields,matchedFields);
    assert.equal(duplicate.error?.code,'40001');
    assert.equal(Number((await admin.query('select count(*) from public.maintenance_availability_identity_decisions where organization_id=$1',[uid(10)])).rows[0].count),1);

    // The real importer helper waits, then sees the decision and takes its no-op path.
    await a.query('begin');
    await a.query(sql,args(20,102));
    await b.query('begin');
    const replay=settled(prepareReportedAvailabilityImport(b,uid(20),'source-20','Reporte Diario'));
    await waitForAdvisory(admin,pid);
    await a.query('commit');
    const preserved=await replay;
    assert.ifError(preserved.error);
    assert.equal(preserved.value.rowCount,1);
    assert.equal(preserved.value.rows[0].id,uid(21));
    await b.query('commit');

    // Importer wins: approval waits and rejects the outdated revision after ingestion commits.
    await a.query('begin');
    const staged=await prepareReportedAvailabilityImport(a,uid(30),'source-30','Reporte Diario');
    assert.equal(staged.rowCount,0);
    await a.query('update public.maintenance_reported_availability_rows set updated_at=clock_timestamp() where id=$1 and organization_id=$2',[uid(32),uid(30)]);
    const approval=settled(b.query(sql,args(30,103)));
    await waitForAdvisory(admin,pid);
    await a.query('commit');
    const rejected=await approval;
    assert.equal(rejected.error?.code,'40001');
    assert.equal(Number((await admin.query('select count(*) from public.maintenance_availability_identity_decisions where organization_id=$1',[uid(30)])).rows[0].count),0);
    console.log('PASS reviewer/reviewer; reviewer/importer; importer/reviewer (two sessions, real advisory waits)');
  } finally {
    await a.query('rollback').catch(()=>undefined);
    await b.query('rollback').catch(()=>undefined);
    await Promise.all([admin.end(),a.end(),b.end()]);
  }
});
