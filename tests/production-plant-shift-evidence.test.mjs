import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reconcilePlantShiftEvidence } from '../lib/production/plant-shift-evidence.mjs';
const row=(day,shift,tms,grade,extra={})=>({
  message_id:extra.msg??10,attachment_id:extra.id??'doc1',sha256:extra.sha??'bytes1',
  table_index:0,row_index:extra.row??0,
  resolved_sample_date:day,date_resolution:'explicit_date',
  approved_for_canonical_import:false,
  source_cells:[day||'','',shift,'0,98',tms,grade,'20','0,3','83','15'],
});
test('separate A and B turns do not collapse to one case',()=>{
  const r=reconcilePlantShiftEvidence([
    row('2026-10-25','A','220,5','1,2',{row:0}),
    row('2026-10-25','B','221,5','1,3',{row:1}),
  ]);
  assert.equal(r.summary.reviewCases,2);assert.equal(r.summary.duplicateCopies,0);
});
test('same physical photo forwarded twice counts once and preserves both links',()=>{
  const first=row('2026-10-25','A','220,5','1,2');
  const r=reconcilePlantShiftEvidence([first,{...first,message_id:12,attachment_id:'doc2'}]);
  assert.equal(r.summary.reviewCases,1);assert.equal(r.summary.duplicateCopies,1);
  assert.equal(r.items[0].sourceRefs.length,2);
});
test('two independent photos with same values are corroborations, not duplicates',()=>{
  const r=reconcilePlantShiftEvidence([row('2026-10-25','A','220,5','1,2'),
    row('2026-10-25','A','220,5','1,2',{sha:'other',id:'doc2'})]);
  assert.equal(r.summary.reviewCases,1);assert.equal(r.summary.duplicateCopies,0);
  assert.equal(r.items[0].independentSources,2);
});
test('different nonblank values for the same day shift remain conflicts',()=>{
  const r=reconcilePlantShiftEvidence([
    row('2026-10-14','A','222,714','1,38'),
    row('2026-10-14','A','223,028','1,47',{id:'doc2',sha:'other'}),
  ]);
  assert.equal(r.summary.conflictingSources,1);
  assert.equal(r.items[0].treatedTmsRaw,null);
  assert.equal(r.items[0].headGradeRaw,null);
  assert.deepEqual(r.items[0].conflictingFields.filter(x=>x==='treatedTms'||x==='headGrade'),
    ['treatedTms','headGrade']);
  assert.equal(r.items[0].approvedForCanonicalImport,false);
});
test('blank partial measurement is not a contradictory zero',()=>{
  const r=reconcilePlantShiftEvidence([
    row('2026-10-25','A','',''),
    row('2026-10-25','A','220,5','1,2',{id:'doc2',sha:'other'}),
  ]);
  assert.equal(r.summary.conflictingSources,0);
  assert.equal(r.items[0].treatedTmsRaw,'220,5');
});
test('empty future template does not shift last evidence date or create fake production',()=>{
  const r=reconcilePlantShiftEvidence([
    row('2026-10-25','A','220,5','1,2'),
    row('2026-11-01','A','','',{row:2}),
  ]);
  assert.equal(r.summary.latestTemplateDate,'2026-11-01');
  assert.equal(r.summary.latestMeasuredDate,'2026-10-25');
  assert.equal(r.summary.latestCompleteCandidateDate,'2026-10-25');
  assert.equal(r.summary.missingMeasurements,1);
});
test('unidentified rows stay separate and never inherit another date',()=>{
  const r=reconcilePlantShiftEvidence([row(null,'A','220,5','1,2'),
    row('2026-10-25','','220,5','1,2',{row:2})]);
  assert.equal(r.summary.missingIdentity,2);
});
test('a previously registered canonical date+shift is never a new candidate',()=>{
  const r=reconcilePlantShiftEvidence([
    row('2026-10-25','A','220,5','1,2'),
  ],[{operation_date:'2026-10-25',shift_code:'A'}]);
  assert.equal(r.summary.alreadyCanonical,1);
  assert.equal(r.items[0].status,'already_canonical');
});
test('source-relative magnitude anomalies are warnings, not automatic corrections',()=>{
  const rows=Array.from({length:12},(_,i)=>
    row('2026-10-'+String(i+1).padStart(2,'0'),'A','22'+String(i%5)+',1','1,3',
      {id:'doc'+i,sha:'hash'+i}));
  rows.push(row('2026-10-15','A','2216,154','1,59',{id:'outlier',sha:'outlier'}));
  const r=reconcilePlantShiftEvidence(rows);
  assert.equal(r.summary.magnitudeAnomalies,1);
  const high=r.items.find(x=>x.operationDate==='2026-10-15');
  assert.equal(high.magnitudeAnomaly,true);
  assert.equal(high.approvedForCanonicalImport,false);
});
test('endpoint remains tenant-scoped and read-only; UI offers existing protected images',()=>{
  const api=readFileSync(new URL('../app/api/produccion/planta-metalurgia/turnos-por-revisar/route.ts',import.meta.url),'utf8');
  const ui=readFileSync(new URL('../components/production/plant-shift-evidence-reconciliation.tsx',import.meta.url),'utf8');
  assert.match(api,/requireModuleAccess\(request,MODULE_KEYS\.PROD_OPERACIONES\)/);
  assert.match(api,/\.eq\('organization_id',ctx\.organizationId\)/);
  assert.match(api,/motil_whatsapp_extracted_table_rows_v1/);
  assert.match(api,/\.range\(offset,offset\+pageSize-1\)/);
  assert.match(api,/!source\.verified/);
  assert.doesNotMatch(api,/\.insert\(|\.upsert\(|\.update\(|\.delete\(|export async function POST/);
  assert.match(ui,/whatsapp-evidence/);
  assert.match(ui,/mode=overview/);
  assert.match(ui,/noopener noreferrer/);
});

test('OCR from the same image is not treated as independent contradictory evidence',()=>{
  const original=row('2026-10-08','B','223,476','1,42',{id:'doc1',sha:'one-photo'});
  const repeated={...original,message_id:21,attachment_id:'doc2',source_cells:[...original.source_cells]};
  repeated.source_cells[8]='83,84';
  const result=reconcilePlantShiftEvidence([original,repeated]);
  assert.equal(result.summary.conflictingSources,0);
  assert.equal(result.summary.ocrDisagreements,1);
  assert.equal(result.items[0].status,'ocr_disagreement');
  assert.equal(result.items[0].approvedForCanonicalImport,false);
});
test('source Excel formula error stays visible and not converted to a valid percentage',()=>{
  const source=row('2026-10-15','B','3113,237','1,66');
  source.source_cells[8]='#DIV/0!';
  const result=reconcilePlantShiftEvidence([source]);
  assert.equal(result.summary.formulaErrors,1);
  assert.equal(result.items[0].sourceRefs[0].recoveryRaw,'#DIV/0!');
  assert.equal(result.items[0].approvedForCanonicalImport,false);
});
test('different independent photographs reporting same values corroborate but are not duplicate copies',()=>{
  const first=row('2026-10-25','A','220,756','1,67',{sha:'photo1'});
  const second=row('2026-10-25','A','220,756','1,67',{sha:'photo2',id:'other'});
  const result=reconcilePlantShiftEvidence([first,second]);
  assert.equal(result.summary.conflictingSources,0);
  assert.equal(result.items[0].independentSources,2);
  assert.equal(result.summary.duplicateCopies,0);
});

test('malformed layout and nonnumeric evidence cannot advance a measurement cutoff',()=>{
  const invalid={...row('2026-10-25','A','',''),resolved_sample_date:null,structure_review:true,date_resolution:'structure_review'};
  const formula=row('2026-10-26','A','#DIV/0!','#DIV/0!',{id:'doc2',sha:'other'});
  const result=reconcilePlantShiftEvidence([invalid,formula]);
  assert.equal(result.summary.structureReview,1);
  assert.equal(result.summary.latestMeasuredDate,null);
  assert.equal(result.summary.latestCompleteCandidateDate,null);
});

test('stock reconciliation preserves the source, stock, canonical and latest response bindings',()=>{
  const api=readFileSync(new URL('../app/api/produccion/planta-metalurgia/turnos-por-revisar/route.ts',import.meta.url),'utf8');
  assert.match(api,/\[source,stock,canonical,latest\]\s*=\s*await Promise\.all\(\[\s*readSource\(\),\s*readMinasStockSource\(ctx\),\s*ctx\.supabase\.from\('production_plant_shifts'\)\s*\.select\('operation_date,shift_code',\{count:'exact'\}\)/);
  assert.match(api,/const fail=canonical\.error\|\|latest\.error/);
  assert.match(api,/buildPlantStockAlignment\(stock,stockSummary,reconciled,canonical\.data\|\|\[\]\)/);
});
