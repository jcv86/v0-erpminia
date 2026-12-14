import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const code = ts.transpileModule(readFileSync(new URL('../lib/maintenance/equipment-recovery.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exports = {};
runInNewContext(code, { exports, require: name => { assert.equal(name,'server-only'); return {}; } });
const { activeRecoveryOrders, deriveRecoveryOrders, deriveRecoveryReport, loadEquipmentRecovery } = exports;
const result = data => ({ data, count: data.length, error: null });
const bad = { data:null, count:null, error:'unavailable' };
const day = '2026-12-02';
const order = extra => ({ id:'ot-a',work_order_number:'OT-A',status:'open',priority:'normal',assigned_to_name:'Responsable',materials_required:null,materials_reviewed_at:null,updated_at:'2026-12-02T10:00:00Z',...extra });
const supply = extra => ({work_order_id:'ot-a',work_order_status:'open',material_requirement_count:0,material_shortage_count:0,open_supply_need_count:0,open_procurement_request_count:0,undelivered_order_count:0,part_line_count:0,...extra});
const part = extra => ({id:'p-a',work_order_id:'ot-a',canonical_product_id:'sku-a',status:'reserved',quantity_reserved:'0.25',quantity_requested:'1',quantity_installed:0,quantity_returned:0,...extra});
const source = extra => ({id:'s-a',mine:'Don Jaime',reported_date:day,status:'review_required',is_current:false,source_manifest_id:'manifest',source_file:'reporte.xlsx',...extra});
const row = extra => ({id:'r-a',source_id:'s-a',normalized_state:'unavailable',reconciliation_status:'matched',availability_classification:'review_required',validation_status:'review',source_payload:null,...extra});
const derive = (o,s,p=[]) => deriveRecoveryOrders([o],result([s]),result(p))[0];
test('staged daily signal is not a validated detención, even when identity is matched',()=>{
  const r=deriveRecoveryReport(day,result([source()]),result([row()]));
  assert.equal(r.state,'reported');assert.equal(r.normalizedState,'unavailable');assert.equal(r.confirmed,false);assert.equal(r.mine,'Don Jaime');
  const approved=source({status:'official_source',is_current:true});
  assert.equal(deriveRecoveryReport(day,result([approved]),result([row({validation_status:'valid',availability_classification:'unavailable'})])).confirmed,true);
  assert.equal(deriveRecoveryReport(day,result([approved]),result([row({validation_status:'valid',availability_classification:'unavailable',source_payload:{location_review_required:true}})])).confirmed,false);
});
test('conflicting versions, duplicate observations, stale report and incomplete source fail closed',()=>{
  for(const [sources,rows] of [[result([source(),source({id:'s-b'})]),result([row()])],[result([source()]),result([row(),row({id:'r-b'})])],[result([source({reported_date:'2026-12-01'})]),result([row()])]]){
    assert.equal(deriveRecoveryReport(day,sources,rows).state,'conflict');
  }
  assert.equal(deriveRecoveryReport(day,{...result([source()]),count:2},result([row()])).state,'unavailable');
  assert.equal(deriveRecoveryReport(day,result([source()]),result([])).state,'not_reported');
});
test('no material plan does not imply no shortage or mandatory OT blockage',()=>{
  const r=derive(order(),supply());
  assert.equal(r.materials,'pending_review');assert.equal(r.shortageLines,null);assert.equal(r.reservedLines,0);
  assert.match(r.nextAction,/solo si corresponde/);assert.equal(r.owner,'Mantenimiento');
});
test('recorded requirements remain visible even without formal materials review',()=>{
  const r=derive(order(),supply({material_requirement_count:2,material_shortage_count:1}));
  assert.equal(r.materials,'registered_without_review');assert.equal(r.requirementLines,2);assert.equal(r.shortageLines,1);assert.equal(r.owner,'Bodega');
});
test('reserved material is counted once across locations, preserving quantities and excluding issued rows',()=>{
  const s=supply({material_requirement_count:2,part_line_count:4});
  const r=derive(order({materials_required:true,materials_reviewed_at:'2026-12-02T10:00:00Z'}),s,[part(),part({id:'p-b'}),part({id:'p-c',canonical_product_id:'sku-b'}),part({id:'p-d',canonical_product_id:'sku-c',status:'issued'})]);
  assert.equal(r.reservedLines,2);assert.equal(r.owner,'Bodega');assert.match(r.nextAction,/reservados/);
});
test('missing, duplicate, truncated and mismatched supply evidence never becomes zero',()=>{
  const o=order({materials_required:true,materials_reviewed_at:day});
  for(const supplies of [bad,result([]),result([supply(),supply()]),result([supply({work_order_status:'completed'})])]){
    const r=deriveRecoveryOrders([o],supplies,result([]))[0];
    assert.equal(r.materials,'unavailable');assert.equal(r.shortageLines,null);assert.equal(r.reservedLines,null);
  }
  assert.equal(deriveRecoveryOrders([o],result([supply({part_line_count:1})]),result([]))[0].reservedLines,null);
  assert.equal(deriveRecoveryOrders([o],result([supply({part_line_count:1})]),{...result([part()]),count:2})[0].reservedLines,null);
});
test('explicit no materials, material conflict, requests, pending delivery and requirements are distinct states',()=>{
  const no=order({materials_required:false,materials_reviewed_at:day});
  assert.equal(derive(no,supply()).materials,'not_required');
  assert.equal(derive(no,supply({material_requirement_count:1})).materials,'conflict');
  const yes=order({materials_required:true,materials_reviewed_at:day});
  assert.equal(derive(yes,supply()).materials,'required_unplanned');
  const request=derive(yes,supply({material_requirement_count:1,material_shortage_count:1,open_procurement_request_count:1}));
  assert.equal(request.owner,'Compras');assert.equal(request.openRequests,1);
  const delivery=derive(yes,supply({material_requirement_count:1,undelivered_order_count:1}));
  assert.match(delivery.nextAction,/entrega/);assert.equal(delivery.pendingOrders,1);
});
test('terminal orders and incomplete or duplicate source never enter active list',()=>{
  const active=activeRecoveryOrders(result([order(),order({id:'closed',status:'completed'}),order({id:'cancelled',status:'cancelled'})]));
  assert.equal(active.length,1);assert.equal(active[0].id,'ot-a');
  assert.equal(activeRecoveryOrders({...result([order()]),count:2}),null);
  assert.equal(activeRecoveryOrders(result([order(),order()])),null);
});
test('actual read loader scopes all tables by authorized org and canonical identity or exact related ids',async()=>{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const responses={maintenance_work_orders:result([order()]),maintenance_reported_availability_sources:result([source({reported_date:today})]),maintenance_reported_availability_rows:result([row()]),work_order_supply_chain_v1:result([supply()]),work_order_parts:result([])};
  const calls=[];
  const supabase={from:table=>{
    assert.ok(Object.hasOwn(responses,table));
    const chain={};
    for(const method of ['select','eq','not','in','or','order','limit'])chain[method]=(...args)=>{calls.push({table,method,args});return chain;};
    chain.overrideTypes=()=>Promise.resolve(responses[table]);
    return chain;
  }};
  const r=await loadEquipmentRecovery({supabase,organizationId:'org-a'},'asset-a');
  assert.equal(r.orderState,'available');assert.equal(r.orders.length,1);assert.equal(r.report.state,'reported');
  for(const table of Object.keys(responses))assert.ok(calls.some(c=>c.table===table&&c.method==='eq'&&c.args[0]==='organization_id'&&c.args[1]==='org-a'));
  assert.ok(calls.some(c=>c.table==='maintenance_work_orders'&&c.method==='not'&&c.args[0]==='created_by'&&c.args[1]==='is'&&c.args[2]===null));
  for(const table of ['maintenance_work_orders','maintenance_reported_availability_rows','work_order_supply_chain_v1'])assert.ok(calls.some(c=>c.table===table&&c.method==='eq'&&c.args[0]==='canonical_asset_id'&&c.args[1]==='asset-a'));
  for(const table of ['work_order_supply_chain_v1','work_order_parts'])assert.ok(calls.some(c=>c.table===table&&c.method==='in'&&c.args[0]==='work_order_id'&&c.args[1].length===1&&c.args[1][0]==='ot-a'));
  const route=readFileSync(new URL('../app/api/maintenance/assets/[id]/operational-360/route.ts',import.meta.url),'utf8');
  assert.ok(route.indexOf('access.organizationId !== context.organizationId')<route.indexOf('loadEquipmentRecovery(context, id)'));
  assert.match(route,/recovery: await recoveryPromise/);
});

test('invalid numeric evidence must remain unknown rather than zero', () => {
  const reviewed = order({ materials_required: true, materials_reviewed_at: day });
  for (const invalid of [' ', '\t', '0x10', true]) {
    const r = derive(reviewed, supply({ material_requirement_count: invalid }));
    assert.equal(r.materials, 'unavailable');
    assert.equal(r.requirementLines, null);
    assert.equal(r.shortageLines, null);
  }
  const planned = supply({ material_requirement_count: 1, part_line_count: 1 });
  for (const invalid of [' ', '\t', '0x10', true]) {
    assert.equal(derive(reviewed, planned, [part({ quantity_reserved: invalid })]).reservedLines, null);
  }
  assert.equal(derive(reviewed, planned, [part({ quantity_reserved: '0.25' })]).reservedLines, 1);
});
