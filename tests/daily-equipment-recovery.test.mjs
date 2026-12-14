import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const followup=await import('../lib/maintenance/recovery-followup.mjs');
const result=data=>({data,count:data.length,error:null});
const source=readFileSync(new URL('../lib/maintenance/daily-equipment-recovery.ts',import.meta.url),'utf8');
const exports={};
// Spy on the existing engine: its derivation rules are covered in equipment-recovery.test.mjs.
const engine={
  activeRecoveryOrders:r=>r.error||r.count!==r.data?.length?null:r.data.filter(row=>row.status!=='completed'),
  deriveRecoveryOrders:(orders,supplies,parts)=>orders.map(row=>({id:row.id,number:row.work_order_number,status:row.status,materials:supplies.error||parts.error?'unavailable':'pending_review',shortageLines:null,reservedLines:null,openSupplyNeeds:null,openRequests:null,pendingOrders:null,nextAction:'Revisar materiales',owner:'Mantenimiento',responsible:'PRIVATE PERSON'})),
};
runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,AbortSignal,require:name=>{if(name==='server-only')return {};if(name==='./recovery-followup.mjs')return followup;assert.equal(name,'./equipment-recovery');return engine;}});
const {loadDailyEquipmentRecovery}=exports;
const order=(id,asset,extra={})=>({id,organization_id:'org',canonical_asset_id:asset,workshop_site:'Peumo',title:'Operacional',description:null,status:'open',work_order_number:id,...extra});
function fixture(rows,overrides={}){
  const calls=[];
  const responses={maintenance_work_orders:result(rows),work_order_supply_chain_v1:result([]),work_order_parts:result([]),work_order_events:result([]),procurement_operational_orders:result([]),...overrides};
  const supabase={from:table=>{const chain={};for(const method of ['select','eq','in','not','order','limit','abortSignal'])chain[method]=(...args)=>{calls.push({table,method,args});return chain;};chain.overrideTypes=()=>Promise.resolve(responses[table]);return chain;}};
  return {context:{supabase,organizationId:'org',role:'jefe_mantencion'},calls};
}
test('uses one bounded read per source, excludes terminal/demo orders, groups by asset and hides personal fields',async()=>{
  const {context,calls}=fixture([order('ot1','a'),order('ot2','a'),order('old','b',{status:'completed'}),order('test','b',{title:'UAT prueba'})]);
  const data=await loadDailyEquipmentRecovery(context,['a','b'],null);
  assert.equal(data.a.orders.length,2);assert.equal(data.b.orders.length,0);assert.equal(data.b.state,'available');
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE PERSON|responsible/);
  for(const table of ['maintenance_work_orders','work_order_supply_chain_v1','work_order_parts','work_order_events','procurement_operational_orders']){
    assert.equal(calls.filter(c=>c.table===table&&c.method==='select').length,1);
    assert.ok(calls.some(c=>c.table===table&&c.method==='eq'&&c.args[0]==='organization_id'&&c.args[1]==='org'));
  }
});
test('rejects foreign and cross-site rows and does not expose broad orders to technicians',async()=>{
  for(const row of [order('x','a',{organization_id:'other'}),order('x','a',{workshop_site:'Don Jaime'}),order('x','b')]){
    const {context,calls}=fixture([row]);const data=await loadDailyEquipmentRecovery(context,['a'],'Peumo');
    assert.equal(data.a.state,'unavailable');assert.equal(data.a.orders.length,0);
    assert.ok(calls.some(c=>c.method==='eq'&&c.args[0]==='workshop_site'&&c.args[1]==='Peumo'));
  }
  const {context,calls}=fixture([order('x','a')]);
  assert.equal((await loadDailyEquipmentRecovery({...context,role:'tecnico'},['a'],null)).a.state,'restricted');assert.equal(calls.length,0);
});
test('incomplete orders stay unavailable, and foreign material evidence does not become zero shortage',async()=>{
  const incomplete=fixture([],{maintenance_work_orders:{data:[],count:1,error:null}});
  assert.equal((await loadDailyEquipmentRecovery(incomplete.context,['a'],null)).a.state,'unavailable');
  const foreign=fixture([order('x','a')],{work_order_supply_chain_v1:result([{organization_id:'other',canonical_asset_id:'a',work_order_id:'x'}])});
  const data=await loadDailyEquipmentRecovery(foreign.context,['a'],null);
  assert.equal(data.a.state,'available');assert.equal(data.a.orders[0].materials,'unavailable');assert.equal(data.a.orders[0].shortageLines,null);
});

test('follow-up reads only permitted orders, and incomplete or foreign timing evidence stays unknown',async()=>{
  const {context,calls}=fixture([order('ot1','a',{timer_status:'running'}),order('other','b')],{
    work_order_events:result([{organization_id:'org',canonical_asset_id:'a',work_order_id:'ot1',event_type:'work_order_created',event_at:'2026-12-07T10:00:00Z'}]),
    procurement_operational_orders:result([{organization_id:'other',canonical_asset_id:'a',work_order_id:'ot1',id:'po',status:'issued',expected_delivery_date:'2026-12-01'}]),
  });
  // Only the exact allowed asset is in the returned source result.
  assert.equal((await loadDailyEquipmentRecovery(context,['a'],null)).a.state,'unavailable');
  const clean=fixture([order('ot1','a',{timer_status:'running'})],{
    work_order_events:result([{organization_id:'org',canonical_asset_id:'a',work_order_id:'ot1',event_type:'work_order_created',event_at:'2020-12-07T10:00:00Z'}]),
    procurement_operational_orders:result([{organization_id:'other',canonical_asset_id:'a',work_order_id:'ot1',id:'po',status:'issued',expected_delivery_date:'2026-12-01'}]),
  });
  const response=await loadDailyEquipmentRecovery(clean.context,['a'],null);
  assert.equal(response.a.orders[0].followup.activityState,'available');
  assert.equal(response.a.orders[0].followup.timerRunning,true);
  assert.equal(response.a.orders[0].followup.purchaseState,'unavailable');
  assert.ok(clean.calls.some(c=>c.table==='work_order_events'&&c.method==='in'&&c.args[0]==='work_order_id'&&c.args[1].join(',')==='ot1'));
  assert.ok(calls.every(c=>c.table==='maintenance_work_orders'));
});
