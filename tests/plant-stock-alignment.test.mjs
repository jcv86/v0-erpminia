import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlantStockAlignment} from '../lib/production/plant-stock-alignment.mjs';
const stock={state:'available',revision:'fixture-rev',document:{source_file:'stock.xlsx',source_file_sha256:'fixture',period_start:'2026-11-29',period_end:'2026-11-30'}};
const day=(date,extra={})=>({date,openingTons:1000,transportedTons:400,consumptionTons:420,plantStockTons:980,adjustmentTons:0,stockDelta:0,status:'source_balanced',...extra});
const summary={start:'2026-11-29',end:'2026-11-30',daily:[day('2026-11-29'),day('2026-11-30')]};
const shift=(date,code,t='200',g='1,2',extra={})=>({operationDate:date,shift:code,originalUnit:'TMS',treatedTmsRaw:t,headGradeRaw:g,conflictingFields:[],ocrDisagreementFields:[],sourceRefs:[{sha256:'fixture-'+date+code,treatedTmsRaw:t,headGradeRaw:g}],...extra});
const run=(items,rows=[],source=stock,period=summary)=>buildPlantStockAlignment(source,period,{items},rows);
test('aligns only identical operation days; recent evidence does not overwrite old stock cutoff',()=>{
 const r=run([shift('2026-11-29','A'),shift('2026-12-11','A')]);
 assert.equal(r.stockThrough,'2026-11-30');assert.equal(r.evidenceThrough,'2026-12-11');assert.equal(r.selectedDate,'2026-11-29');assert.equal(r.overlapDays,1);assert.equal(r.daily.at(-1).state,'outside_stock_period');assert.equal(r.daily.at(-1).consumptionTons,null);
});
test('two measured shifts produce provisional TMS and tonnage-weighted grade; never a cross-basis delta',()=>{
 const r=run([shift('2026-11-30','A','200','1,2'),shift('2026-11-30','B','220','1,4')]);const d=r.daily.at(-1);
 assert.equal(d.treatedTms,420);assert.equal(d.headGradePct,1.305);assert.equal(d.stockResidualTons,0);assert.equal(d.treatmentDeltaTons,null);assert.equal(d.state,'same_day_unverified');assert.equal(d.independentReceiptVerified,false);assert.equal(r.approvedForCanonicalImport,false);assert.equal(r.completeCandidateDays,1);
});
test('partial day and conflict do not sum or advance complete coverage',()=>{
 const r=run([shift('2026-11-30','A'),shift('2026-11-30','B','220','1,4',{conflictingFields:['treatedTms']})]);const d=r.daily.at(-1);assert.equal(d.observedShifts,2);assert.equal(d.usableShifts,1);assert.equal(d.treatedTms,null);assert.equal(d.headGradePct,null);assert.equal(d.state,'review_required');assert.equal(r.completeCandidateDays,0);
});
test('grade conflict leaves independently unambiguous tonnage but no weighted grade',()=>{
 const r=run([shift('2026-11-30','A'),shift('2026-11-30','B','220','1,4',{ocrDisagreementFields:['headGrade']})]);const d=r.daily.at(-1);assert.equal(d.treatedTms,420);assert.equal(d.headGradePct,null);
});
test('duplicate shift, missing hash, anomaly or incorrect unit cannot create a complete day',()=>{
 for(const cases of [[shift('2026-11-30','A'),shift('2026-11-30','A'),shift('2026-11-30','B')],[shift('2026-11-30','A'),shift('2026-11-30','B','220','1,4',{sourceRefs:[{treatedTmsRaw:'220'}]})],[shift('2026-11-30','A'),shift('2026-11-30','B','220','1,4',{magnitudeAnomaly:true})],[shift('2026-11-30','A'),shift('2026-11-30','B','220','1,4',{originalUnit:'TMH'})]])assert.equal(run(cases).daily.at(-1).treatedTms,null);
});
test('empty future template and invalid calendar do not create a day; registered shifts counted once, never promote OCR',()=>{
 const r=run([shift('2026-12-31','A','','#DIV/0!'),shift('2026-11-31','A'),shift('2026-11-30','A')],[{operation_date:'2026-11-30',shift_code:'A'},{operation_date:'2026-11-30',shift_code:'A'}]);assert.equal(r.daily.length,2);assert.equal(r.evidenceThrough,'2026-11-30');assert.equal(r.daily.at(-1).registeredShifts,1);assert.equal(r.daily.at(-1).treatedTms,null);
});
test('missing stock and a genuine source zero stay distinct; conflict never shows stale amounts',()=>{
 const missing={...summary,daily:[day('2026-11-29',{consumptionTons:null}),day('2026-11-30',{consumptionTons:0})]};const items=[shift('2026-11-29','A'),shift('2026-11-30','A')];const r=run(items,[],stock,missing);assert.equal(r.daily[0].state,'stock_missing');assert.equal(r.daily[1].consumptionTons,0);assert.equal(r.overlapDays,1);const c=run(items,[],{...stock,state:'conflict'});assert.equal(c.stockThrough,null);assert.equal(c.daily[1].state,'stock_unavailable');assert.equal(c.daily[1].consumptionTons,null);
});
test('a mismatched stock document period never supplies numbers',()=>{const r=run([shift('2026-11-30','A')],[],stock,{...summary,end:'2026-12-01'});assert.equal(r.stockThrough,null);assert.equal(r.daily[0].consumptionTons,null);});
