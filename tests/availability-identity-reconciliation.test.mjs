import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { summarizeAvailabilityReview } from '../lib/maintenance/reported-availability-review.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const org = uid(1), otherOrg = uid(2), actor = uid(3), source = uid(4), row = uid(5);
const asset = uid(6), foreignAsset = uid(7), otherAsset = uid(8), receipt = uid(9);
const revision = '2026-01-01T00:00:00.123456+00:00';
const sql = 'select public.reconcile_reported_availability_identity_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::uuid,$9::text,$10::jsonb) as result';
const args = [org,actor,receipt,row,source,'hash1',revision,asset,'Identidad contrastada con nombre.',
  JSON.stringify([{field:'Nombre',value:'Equipo A',terms:['Equipo']}])];

test('real PostgreSQL transaction: tenant isolation, duplicate denial, revision, receipt, replay and direct role denial', async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema canonical; create table canonical.assets (id uuid primary key, organization_id uuid not null, asset_code text, name text, asset_type text, category text, location text, criticality text, is_active boolean); create view public.canonical_assets_current as select * from canonical.assets; create table public.motil_email_source_manifest (id uuid primary key); grant usage on schema canonical to service_role; grant select,update on canonical.assets to service_role; grant select on public.canonical_assets_current to service_role;");
    await db.exec(await read('supabase/migrations/20261102193000_don_jaime_reported_availability_v1.sql'));
    await db.exec(await read('supabase/review/availability-identity-reconciliation-v1.sql'));
    await db.query('insert into canonical.assets (id,organization_id,is_active) values ($1,$2,true),($3,$4,true),($5,$2,true)', [asset,org,foreignAsset,otherOrg,otherAsset]);
    await db.query("insert into public.maintenance_reported_availability_sources (id,organization_id,mine,reported_date,source_file,source_sha256,status,is_current) values ($1,$2,'Don Jaime',(now() at time zone 'America/Santiago')::date,'fixture.xlsx','synthetic','review_required',false)", [source,org]);
    await db.query("insert into public.maintenance_reported_availability_rows (id,organization_id,source_id,source_row,raw_asset_name,raw_status,normalized_state,availability_classification,source_payload,row_hash,updated_at) values ($1,$2,$3,1,'Equipo A','OPERATIVO','available','review_required','{\"location_review_required\":true}','hash1',$4::timestamptz)", [row,org,source,revision]);
    await db.query("insert into public.maintenance_reported_availability_rows (id,organization_id,source_id,source_row,raw_asset_name,raw_status,normalized_state,availability_classification,row_hash,canonical_asset_id,reconciliation_status) values ($1,$2,$3,2,'Equipo B','OPERATIVO','available','review_required','hash2',$4,'matched')", [uid(10),org,source,otherAsset]);
    await db.exec('set role service_role');
    const run = async values => (await db.query(sql, values)).rows[0].result;
    const changed = (index,value) => args.map((old,i)=>i===index?value:old);
    await assert.rejects(run(changed(0,otherOrg)), /not_found/);
    await assert.rejects(run(changed(7,foreignAsset)), /not_found/);
    await assert.rejects(run(changed(7,otherAsset)), /duplicate_asset_for_cutoff/);
    await assert.rejects(run(changed(6,'2026-01-01T00:00:00Z')), /row_changed_or_not_reviewable/);
    assert.equal(Number((await db.query('select count(*) from public.maintenance_availability_identity_decisions')).rows[0].count),0);
    const result = await run(args);
    assert.equal(result.replayed,false);
    assert.equal(result.assetId,asset);
    assert.equal((await run(args)).decisionId,result.decisionId);
    assert.equal((await run(args)).replayed,true);
    await assert.rejects(run(changed(8,'Otro motivo para la misma solicitud.')), /idempotency_conflict/);
    await assert.rejects(run(changed(2,uid(11))), /row_changed_or_not_reviewable/);
    const data = (await db.query('select * from public.maintenance_reported_availability_rows where id=$1',[row])).rows[0];
    assert.equal(data.canonical_asset_id,asset);
    assert.equal(data.reviewed_by,actor);
    assert.equal(data.reconciliation_status,'matched');
    assert.equal(data.availability_classification,'review_required');
    assert.equal(data.source_payload.location_review_required,true);
    assert.equal(data.raw_status,'OPERATIVO');
    assert.equal(data.normalized_state,'available');
    assert.equal(Number((await db.query('select count(*) from public.maintenance_availability_identity_decisions')).rows[0].count),1);
    const snapshot = (await db.query('select reported_asset_name,source_reference from public.maintenance_availability_identity_decisions where id=$1',[result.decisionId])).rows[0];
    assert.equal(snapshot.reported_asset_name,'Equipo A');
    assert.equal(snapshot.source_reference.file,'fixture.xlsx');
    assert.equal(snapshot.source_reference.row,1);
    assert.equal(snapshot.source_reference.mine,'Don Jaime');
    await db.query("update public.maintenance_reported_availability_rows set raw_asset_name='Nombre actualizado' where id=$1",[row]);
    await db.query("update public.maintenance_reported_availability_sources set source_file='archivo-actualizado.xlsx' where id=$1",[source]);
    const stored = (await db.query('select reported_asset_name,source_reference from public.maintenance_availability_identity_decisions where id=$1',[result.decisionId])).rows[0];
    assert.deepEqual(stored,snapshot);

    await assert.rejects(db.exec('delete from public.maintenance_availability_identity_decisions'),/permission denied/);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(run(args),/permission denied/);
    await db.exec('reset role');
  } finally { await db.close(); }
});

test('identity correction recalculates coverage without approving location, source or operating state', () => {
  const today = '2026-12-02';
  const sources = [{id:source,mine:'Don Jaime',reported_date:today,status:'review_required',is_current:false,source_manifest_id:null}];
  const before = {id:row,source_id:source,raw_asset_name:'Equipo A',canonical_asset_id:null,evidence_role:'reported',reconciliation_status:'review_required',availability_classification:'review_required',validation_status:'valid',normalized_state:'available',source_payload:{location_review_required:true},row_hash:'hash1',updated_at:revision};
  const pending = summarizeAvailabilityReview(sources,[before],today);
  assert.equal(pending.mines[0].identityPending,1);
  assert.equal(pending.exceptions.find(e=>e.reason==='identity').target.rowId,row);
  const after = summarizeAvailabilityReview(sources,[{...before,canonical_asset_id:asset,reconciliation_status:'matched',reconciliation_method:'manual_identity_v1'}],today);
  assert.equal(after.mines[0].identityPending,0);
  assert.equal(after.mines[0].matched,1);
  assert.equal(after.mines[0].reviewPending,1);
  assert.equal(after.publicationAllowed,false);
  assert.ok(after.exceptions.some(e=>e.reason==='status_review'));
  assert.ok(after.exceptions.some(e=>e.reason==='location'));
});

test('server uses write permission, trusted organization and actor, release gate and shared importer lock', async () => {
  const api = await read('app/api/maintenance/availability/review/reconcile/route.ts');
  const importer = await read('scripts/import-don-jaime-reported-availability.mjs');
  const migration = await read('supabase/review/availability-identity-reconciliation-v1.sql');
  const ingestLock = await read('lib/maintenance/availability-ingest-lock.mjs');
  const rpc = api.indexOf("context.supabase.rpc('reconcile_reported_availability_identity_v1'");
  assert.ok(rpc>api.indexOf('requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true)'));
  assert.ok(rpc>api.indexOf('access.organizationId !== context.organizationId'));
  assert.ok(rpc>api.indexOf("process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED !== 'true'"));
  assert.match(api,/p_organization_id: context\.organizationId/);
  assert.match(api,/p_actor_id: context\.userId/);
  assert.match(api,/await loadAvailabilityReview\(context/);
  assert.match(migration,/pg_advisory_xact_lock[\s\S]*motil:reported-availability:/);
  assert.match(ingestLock,/pg_advisory_xact_lock[\s\S]*motil:reported-availability:/);
  assert.ok(importer.indexOf('prepareReportedAvailabilityImport(client, args.organizationId')<importer.indexOf('if (preserved.rowCount > 0)'));
  assert.ok(importer.indexOf('if (preserved.rowCount > 0)')<importer.indexOf('update public.maintenance_reported_availability_sources'));
});
