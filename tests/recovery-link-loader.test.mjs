import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import * as link from '../lib/maintenance/recovery-link.mjs';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const load=(file,imports)=>{
  const exports={};
  const source=readFileSync(new URL('../lib/maintenance/'+file,import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
  assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  runInNewContext(compiled.outputText,{exports,AbortSignal,require:name=>{
    if(name==='server-only')return {};
    if(name==='node:crypto')return require(name);
    if(Object.hasOwn(imports,name))return imports[name];
    throw Error('Unexpected import '+name);
  }});
  return exports;
};
const receipts=load('load-recovery-link-receipts.ts',{'./recovery-link.mjs':link});
const order={id:'ot',canonical_asset_id:'asset',title:'Diagnóstico freno',description:'Falla reportada',work_type:'corrective',status:'open',work_order_number:'OT-001'};
const source={id:'row',canonical_asset_id:'asset',detail:'Falla electrohidráulica del freno',raw_status:'FUERA DE SERVICIO',source_sheet:'Reporte',source_row:12,row_hash:'original-hash',normalized_state:'unavailable',reconciliation_status:'matched',validation_status:'review'};
const row={id:'commitment',recovery_asset_id:'asset',recovery_work_order_id:'ot',recovery_source_row_id:'row',created_by_profile_id:'planner',recovery_revision:1};
const input={assetId:'asset',orderId:'ot',sourceRowId:'row',sourceVersion:receipts.sourceScope(source),orderScope:receipts.orderScope(order),confirmLink:true,note:'Correspondencia técnica revisada expresamente.'};
const event={commitment_id:'commitment',previous_status:null,status:'open',actor_profile_id:'planner',resolution_note:link.recoveryLinkNote(input),recovery_after:{asset_id:'asset',work_order_id:'ot',source_row_id:'row',revision:1}};
const result=data=>({data,error:null,count:data.length});
function fixture(overrides={},rpcRow='row'){
  const calls=[];
  const data={motil_operational_commitment_events:result([event]),maintenance_work_orders:result([order]),maintenance_reported_availability_rows:result([source]),canonical_assets_current:result([{id:'asset'}]),...overrides};
  const supabase={rpc:async(name,params)=>{calls.push({name,params});return {data:rpcRow,error:null};},from:table=>{
    let single=false;
    const chain={};
    for(const method of ['select','eq','in','not','ilike','order','limit','abortSignal'])chain[method]=(...args)=>{calls.push({table,method,args});return chain;};
    chain.maybeSingle=()=>{single=true;return chain;};
    const value=()=>single?{...data[table],data:data[table]?.data?.[0]??null}:data[table];
    chain.overrideTypes=()=>Promise.resolve(value());
    chain.then=(resolve,reject)=>Promise.resolve(value()).then(resolve,reject);
    return chain;
  }};
  return {context:{supabase,organizationId:'org'},calls};
}
test('receipt loader validates the original report and exact OT scope, with explicit tenant filters',async()=>{
  const {context,calls}=fixture();
  assert.deepEqual([...(await receipts.loadVerifiedRecoveryLinks(context,[row])).keys()],['commitment']);
  for(const table of ['motil_operational_commitment_events','maintenance_work_orders','maintenance_reported_availability_rows'])assert.ok(calls.some(c=>c.table===table&&c.method==='eq'&&c.args[0]==='organization_id'&&c.args[1]==='org'));
  for(const overrides of [{maintenance_work_orders:result([{...order,title:'Lavado'}])},{maintenance_work_orders:result([{...order,status:'cancelled'}])},{maintenance_reported_availability_rows:result([{...source,detail:'Otro diagnóstico'}])},{maintenance_reported_availability_rows:result([{...source,validation_status:'rejected'}])},{maintenance_reported_availability_rows:result([{...source,canonical_asset_id:'another'}])}]){
    const x=fixture(overrides);assert.deepEqual([...await receipts.loadVerifiedRecoveryLinks(x.context,[row])],[]);
  }
});
test('receipt loader fails closed on incomplete reads and duplicate rows',async()=>{
  for(const overrides of [{motil_operational_commitment_events:{data:[],count:1,error:null}},{maintenance_work_orders:result([order,order])},{maintenance_reported_availability_rows:result([source,source])}]){
    assert.equal(await receipts.loadVerifiedRecoveryLinks(fixture(overrides).context,[row]),null);
  }
});
const daily={state:'available',orders:[{id:'ot',number:'OT-001',status:'open',owner:'Mantenimiento',materials:'pending_review',nextAction:'Revisar'}]};
const evidenceLoader=load('load-recovery-link-evidence.ts',{
  './daily-report-summary':{loadDailyReportSummary:async()=>({state:'available',exceptions:{entries:[{assetId:'asset',conflict:false}]},recoveryByAsset:{asset:daily}})},
  './daily-equipment-recovery':{loadDailyEquipmentRecovery:async()=>({asset:daily})},
  './daily-recovery-focus.mjs':{projectSelectedRecoveryOrder:()=>({owner:'Mantenimiento',label:'Materiales por revisar'})},
  './load-recovery-link-receipts':receipts,
});
test('revalidation uses the original reporting date and row, not the current date',async()=>{
  const original={sourceRowId:'row',startedOn:'2026-12-11',workOrderId:'ot'};
  const {context,calls}=fixture();
  const e=await evidenceLoader.loadRecoveryLinkEvidence(context,'asset','2026-12-15',original);
  assert.equal(e.sourceRowId,'row');assert.equal(e.sourceVersion,input.sourceVersion);assert.equal(e.orders[0].scope,input.orderScope);
  assert.equal(calls.find(c=>c.name==='motil_recovery_observation_v1').params.p_day,'2026-12-11');
  assert.equal(await evidenceLoader.loadRecoveryLinkEvidence(fixture({},'other-row').context,'asset','2026-12-15',original),null);
});
test('new commitments require current report; no cross-asset or stale order scope can be offered',async()=>{
  const {context,calls}=fixture();
  assert.equal((await evidenceLoader.loadRecoveryLinkEvidence(context,'asset','2026-12-15')).sourceRowId,'row');
  assert.equal(calls.find(c=>c.name==='motil_recovery_observation_v1').params.p_day,'2026-12-15');
  assert.equal(await evidenceLoader.loadRecoveryLinkEvidence(fixture({maintenance_work_orders:result([{...order,canonical_asset_id:'other'}])}).context,'asset','2026-12-15'),null);
});
