import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeGanttPurchases, summarizeGanttSource, canReadGanttEvidence, summarizeGanttPlant, summarizeObservedPayables, summarizeScopedGanttPurchases } from '../lib/gerencia/gantt-live-evidence.mjs';

test('procurement aggregates canonical request identities, not joined rows',()=>{
  const rows=[{intake_request_id:'a',pipeline_status:'ready_for_issue'},{intake_request_id:'a',pipeline_status:'ready_for_issue'},{intake_request_id:'b',pipeline_status:'closed'}];
  assert.deepEqual(summarizeGanttPurchases(rows,3,null),{state:'available',total:2,stages:[{status:'closed',count:1},{status:'ready_for_issue',count:1}]});
  assert.deepEqual(summarizeGanttPurchases([],0,null),{state:'available',total:0,stages:[]});
});
test('a truncated, failed or contradictory source does not produce a zero or a completion claim',()=>{
  const rows=[{intake_request_id:'a',pipeline_status:'ready_for_issue'}];
  for(const r of [summarizeGanttPurchases(rows,2,null),summarizeGanttPurchases(null,null,true),summarizeGanttPurchases(rows.concat({intake_request_id:'a',pipeline_status:'closed'}),2,null)]){
    assert.notEqual(r.state,'available');assert.equal(r.total,null);assert.deepEqual(r.stages,[]);
  }
});
test('source cutoff preserves actual document period and rejects conflicting versions',()=>{
  const row={source_file:'stock.xlsx',period_start:'2026-11-01',period_end:'2026-11-30'};
  assert.deepEqual(summarizeGanttSource([row],null),{state:'available',file:'stock.xlsx',start:'2026-11-01',end:'2026-11-30'});
  assert.equal(summarizeGanttSource([row,{...row,source_file:'duplicate.xlsx'}],null).state,'conflict');
  assert.equal(summarizeGanttSource([],null).state,'missing');
  assert.equal(summarizeGanttSource(null,true).state,'unavailable');
});
test('gantt approval is not a source-module read grant; existing read scope remains mandatory',()=>{
  assert.equal(canReadGanttEvidence('ED'),true);assert.equal(canReadGanttEvidence('LEC'),true);
  assert.equal(canReadGanttEvidence('SR'),false);assert.equal(canReadGanttEvidence(undefined),false);
  const loader=readFileSync(new URL('../lib/gerencia/gantt-live-evidence.ts',import.meta.url),'utf8');
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.PROD_OPERACIONES\]\)/);
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.FIN_COMPRAS\]\)/);
  assert.match(loader,/eq\('organization_id',context\.organizationId\)/);
  assert.doesNotMatch(loader,/\.insert\(|\.update\(|\.delete\(/);
});

test('plant baseline counts unique shifts and retains the real historical cutoff',()=>{
  const a={plant_shift_id:'a',operation_date:'2026-08-18',metallurgy_state:'assayed'};
  const b={plant_shift_id:'b',operation_date:'2026-08-17',metallurgy_state:'partial'};
  assert.deepEqual(summarizeGanttPlant([a,a,b],3,null,'2026-08-18'),{state:'available',cutoff:'2026-08-18',days:2,shifts:2,assayed:1});
  assert.equal(summarizeGanttPlant([a],2,null,'2026-08-18').shifts,null);
  assert.equal(summarizeGanttPlant([a,{...a,metallurgy_state:'partial'}],2,null,'2026-08-18').state,'conflict');
  assert.equal(summarizeGanttPlant([],0,null,null).state,'missing');
  assert.equal(summarizeGanttPlant([a],1,null,'2026-12-10').state,'conflict');
});
test('Laudus exposure distinguishes exact zero from failed counts without approval semantics',()=>{
  assert.deepEqual(summarizeObservedPayables(1183,null),{state:'available',observedRows:1183});
  assert.deepEqual(summarizeObservedPayables(0,null),{state:'available',observedRows:0});
  for(const r of [summarizeObservedPayables(null,null),summarizeObservedPayables(0,true),summarizeObservedPayables(-1,null)]) {
    assert.equal(r.state,'unavailable');assert.equal(r.observedRows,null);
  }
});
test('balance reuses the canonical period engine and finance stays behind the finance permission',()=>{
  const loader=readFileSync(new URL('../lib/gerencia/gantt-live-evidence.ts',import.meta.url),'utf8');
  assert.match(loader,/summarizeStockPeriod\(stock\.value\.rows,d\)/);
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.FIN_FINANZAS\]\) \? readFinance/);
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.PROD_OPERACIONES\]\) \? readPlant/);
  assert.match(loader,/\.eq\('currency','CLP'\)[\s\S]*\.in\('payment_status',\['unpaid','partially_paid'\]\)\.gt\('outstanding_amount',0\)/);
  assert.doesNotMatch(loader,/\.insert\(|\.update\(|\.delete\(/);
});

test('generated operational order numbers never turn UAT intake evidence into production counts',()=>{
  const pipeline=[{intake_request_id:'uat-a',pipeline_status:'ready_for_issue'},{intake_request_id:'uat-b',pipeline_status:'closed'},{intake_request_id:'uat-a',pipeline_status:'ready_for_issue'},{intake_request_id:'real',pipeline_status:'ready_for_issue'}];
  const scopes=[{id:'uat-a',evidence_scope:'uat'},{id:'uat-b',evidence_scope:'uat'},{id:'real',evidence_scope:'operational'}];
  assert.deepEqual(summarizeScopedGanttPurchases(pipeline,4,null,scopes),{state:'available',total:1,stages:[{status:'ready_for_issue',count:1}],excludedUatRequests:2});
  assert.deepEqual(summarizeScopedGanttPurchases(pipeline.slice(0,3),3,null,scopes.slice(0,2)),{state:'available',total:0,stages:[],excludedUatRequests:2});
  for(const scope of [scopes.slice(0,2),scopes.concat(scopes[0]),[{...scopes[0],evidence_scope:null},...scopes.slice(1)]]){
    assert.equal(summarizeScopedGanttPurchases(pipeline,4,null,scope).state,'unavailable');
  }
  const route=readFileSync(new URL('../app/api/finance/purchase-trace/route.ts',import.meta.url),'utf8');
  assert.match(route,/procurement_intake_requests!procurement_operational_orders_intake_request_id_fkey!inner/);
  assert.match(route,/\.eq\('intake.organization_id',org\)\.eq\('intake.evidence_scope','operational'\)/);
});
