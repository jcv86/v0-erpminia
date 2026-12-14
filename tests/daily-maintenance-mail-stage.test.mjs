import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { inspectDailyWorkbook, buildMasterCrosswalk, prepareReportedRows } from '../lib/maintenance/reported-availability-import.mjs';
function workbook(title='REPORTE DIARIO DE EQUIPOS — MINA PEUMO',extra=[]) {
  const wb=XLSX.utils.book_new();
  const rows=[[title],['Fecha del reporte',null,'11/12/2026'],[],['Equipo','Unidad','Horómetro / Km\nactual','Estado','CC'],
    ['Equipo A','h',0,'OPERATIVO',''],['Equipo B','km',123,'STANDBY',''],['Equipo C','h',null,null,''],...extra,['RESUMEN DEL DIA']];
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Reporte Diario');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Equipo','Unidad'],['Equipo D','h']]),'Base Equipos');
  return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
}
const row=(name,id)=>({asset_name_raw:name,canonical_asset_id:id,reconciliation_status:'matched',canonical_name:name,asset_code:null});
test('content-based detection reads internal date, multiline meter header, zero and missing status',()=>{
  const parsed=inspectDailyWorkbook(workbook(),'renamed.xlsx');
  assert.equal(parsed.mine,'Peumo');
  assert.equal(parsed.reportedDate,'2026-12-11');
  assert.equal(parsed.rows.length,3);
  assert.equal(parsed.rows[0].sourceRow,5);
  assert.equal(parsed.rows[0].meterValue,0);
  assert.equal(parsed.rows[1].meterValue,123);
  assert.equal(parsed.rows[2].normalizedState,'unknown');
  assert.equal(parsed.expectedRows.length,1);
  assert.equal(inspectDailyWorkbook(workbook('Factura'),'reporte.xlsx'),null);
});
test('duplicate aliases and repeated asset observations never select a canonical asset',()=>{
  const parsed=inspectDailyWorkbook(workbook(undefined,[['Equipo B','km',125,'OPERATIVO','']]),'reporte.xlsx');
  const map=buildMasterCrosswalk([row('Equipo A','a'),row('Equipo A','b'),row('Equipo B','c')]);
  const prepared=prepareReportedRows(parsed,map,'hash');
  assert.equal(prepared[0].resolution.status,'ambiguous');
  assert.equal(prepared[0].resolution.canonicalAssetId,null);
  assert.equal(prepared[1].resolution.status,'ambiguous');
  assert.equal(prepared[1].classification,'review_required');
  assert.equal(prepared.filter(x=>x.row.evidenceRole==='expected_missing').length,1);
});
test('matched observations are separate from standby and unassigned identities',()=>{
  const p=inspectDailyWorkbook(workbook(),'renamed.xlsx');
  const rows=prepareReportedRows(p,buildMasterCrosswalk([row('Equipo A','a'),row('Equipo B','b')]),'hash');
  assert.equal(rows[0].resolution.canonicalAssetId,'a');
  assert.equal(rows[1].classification,'review_required');
  assert.equal(rows[2].resolution.status,'review_required');
  assert.equal(new Set(rows.map(r=>r.rowHash)).size,rows.length);
});
test('automated stage is tenant scoped, idempotent and never publishes an official report',()=>{
  const sql=fs.readFileSync('supabase/migrations/20261211131000_stage_motil_daily_report_from_gmail.sql','utf8');
  const worker=fs.readFileSync('lib/maintenance/daily-maintenance-mail-stage.ts','utf8');
  const cron=fs.readFileSync('app/api/cron/patagua-reconcile/route.ts','utf8');
  assert.match(sql,/security invoker set search_path = ''/);
  assert.match(sql,/pg_advisory_xact_lock/);
  assert.match(sql,/'review_required',false/);
  assert.match(sql,/revoke all on function .* from public,anon,authenticated/);
  assert.doesNotMatch(sql,/update public\.maintenance_reported_availability_(sources|rows)/i);
  assert.match(worker,/createHash\('sha256'\)/);
  assert.match(worker,/\.eq\('organization_id',org\)/);
  assert.match(worker,/\.eq\('mine_raw',parsed\.mine\)/);
  assert.match(cron,/runDailyMaintenanceMailStage\(db, config\?\.org/);
});


test('atomic Gmail report stage preserves manual rows, denies cross-organization and unauthenticated access',async()=>{
  const db=new PGlite();
  const org='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
  const asset='00000000-0000-4000-8000-000000000003', otherAsset='00000000-0000-4000-8000-000000000004';
  const m1='00000000-0000-4000-8000-000000000005', m2='00000000-0000-4000-8000-000000000006', m3='00000000-0000-4000-8000-000000000007';
  const sha='a'.repeat(64), sha2='b'.repeat(64), revision='2025-01-02T12:00:00Z';
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema canonical; create table canonical.assets(id uuid primary key,organization_id uuid not null,asset_code text,name text,asset_type text,category text,location text,criticality text); create view public.maintenance_canonical_assets_v1 as select * from canonical.assets; grant usage on schema canonical to service_role; grant select on canonical.assets,public.maintenance_canonical_assets_v1 to service_role; create table public.motil_email_source_manifest(id uuid primary key,organization_id uuid not null,attachment_index int not null,source_sha256 text,source_profile jsonb,updated_at timestamptz,download_state text,ingest_state text,domain text,source_cutoff_date date,email_sent_at timestamptz,email_sender text,filename text,gmail_message_id text,gmail_url text); grant select,update on public.motil_email_source_manifest to service_role;");
    await db.exec(fs.readFileSync('supabase/migrations/20261102193000_don_jaime_reported_availability_v1.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261211131000_stage_motil_daily_report_from_gmail.sql','utf8'));
    await db.query('insert into canonical.assets(id,organization_id) values ($1,$2),($3,$4)',[asset,org,otherAsset,other]);
    for(const [id,hash] of [[m1,sha],[m2,sha],[m3,sha2]]) {
      const profile={pipeline:'patagua_gmail_v2',sender_verified:true,original_gmail_attachment_hash_verified:true,storage_path:'gmail-patagua/'+org+'/attachment/'+hash+'.bin'};
      await db.query("insert into public.motil_email_source_manifest(id,organization_id,attachment_index,source_sha256,source_profile,updated_at,download_state,ingest_state,domain,email_sent_at,email_sender,filename,gmail_message_id,gmail_url) values($1,$2,0,$3,$4::jsonb,$5,'downloaded','needs_review','unclassified',$5,'fixture@lapatagua.cl','fixture.xlsx','abc','https://mail.google.com/mail/u/0/#all/abc')",[id,org,hash,JSON.stringify(profile),revision]);
    }
    const daily={source_sheet:'Reporte Diario',source_row:5,evidence_role:'reported',raw_asset_name:'Fixture',canonical_asset_id:asset,raw_status:'OPERATIVO',normalized_state:'available',availability_classification:'available',source_payload:{},row_hash:'row-one',reconciliation_status:'matched',reconciliation_method:'official_master_exact'};
    const call=(id,hash,rows,organization=org)=>db.query("select public.stage_motil_daily_report_from_gmail($1,$2,$3,'Peumo','2025-01-01','Reporte Diario',$4::jsonb,$5::timestamptz) receipt",[organization,id,hash,JSON.stringify(rows),revision]);
    await db.exec('set role anon');
    await assert.rejects(call(m1,sha,[daily]),/permission denied/i);
    await db.exec('reset role; set role service_role');
    const staged=await call(m1,sha,[daily]);
    assert.equal(staged.rows[0].receipt.state,'staged');
    assert.equal(staged.rows[0].receipt.matched,1);
    await assert.rejects(call(m1,sha,[daily]),/manifest_provenance_or_revision_conflict/);
    await db.query("update public.maintenance_reported_availability_rows set reconciliation_method='manual_identity_v1' where organization_id=$1",[org]);
    const duplicate=await call(m2,sha,[daily]);
    assert.equal(duplicate.rows[0].receipt.state,'duplicate');
    const stored=await db.query("select r.reconciliation_method,r.validation_status,s.status,s.is_current from public.maintenance_reported_availability_rows r join public.maintenance_reported_availability_sources s on s.id=r.source_id");
    assert.equal(stored.rows.length,1);
    assert.equal(stored.rows[0].reconciliation_method,'manual_identity_v1');
    assert.equal(stored.rows[0].validation_status,'review');
    assert.equal(stored.rows[0].status,'review_required');
    assert.equal(stored.rows[0].is_current,false);
    await assert.rejects(call(m3,sha2,[{...daily,canonical_asset_id:otherAsset,row_hash:'row-two'}]),/asset_identity_outside_scope/);
    await assert.rejects(call(m3,sha2,[{...daily,row_hash:'row-two'}],other),/manifest_provenance_or_revision_conflict/);
    const counts=await db.query('select count(*)::int n from public.maintenance_reported_availability_sources');
    assert.equal(counts.rows[0].n,1);
  } finally { await db.close(); }
});
