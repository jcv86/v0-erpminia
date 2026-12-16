import test from 'node:test';
import assert from 'node:assert/strict';
import { supplyNeedDisposition, partitionSupplyNeeds } from '../lib/procurement/supply-need-eligibility.mjs';
const need = { organization_id:'org', work_order_id:'wo', supply_need_id:'need', supply_status:'open', shortage_lines:1, procurement_request_id:null };
const wo = { organization_id:'org', id:'wo', status:'open', closed_at:null };
test('active OT with recorded shortage remains actionable',()=>{
  assert.equal(supplyNeedDisposition(need,wo),'active');
  assert.equal(supplyNeedDisposition(need,{...wo,status:'in_progress'}),'active');
});
test('completed or cancelled OT is historical, even when its need remains open',()=>{
  for(const status of ['completed','closed','cancelled','canceled']) assert.equal(supplyNeedDisposition(need,{...wo,status}),'historical');
  assert.equal(supplyNeedDisposition(need,{...wo,closed_at:'2026-12-10'}),'historical');
});
test('missing or foreign work order and unknown status fail closed',()=>{
  for(const order of [null,{...wo,organization_id:'other'},{...wo,id:'other'},{...wo,status:null}]) assert.equal(supplyNeedDisposition(need,order),'review');
});
test('linked needs are not new demand and invalid shortages cannot be promoted',()=>{
  assert.equal(supplyNeedDisposition({...need,procurement_request_id:'req'},wo),'linked');
  for(const patch of [{shortage_lines:0},{shortage_lines:null},{supply_status:'covered'}]) assert.equal(supplyNeedDisposition({...need,...patch},wo),'review');
});
test('partition preserves each historical need without mutating source records',()=>{
  const orders=[wo,{...wo,id:'closed',status:'completed'},{...wo,id:'missing',organization_id:'other'}];
  const rows=[need,{...need,supply_need_id:'h',work_order_id:'closed',shortage_lines:6},{...need,supply_need_id:'r',work_order_id:'missing'}];
  const original=JSON.stringify(rows);
  const result=partitionSupplyNeeds(rows,orders);
  assert.deepEqual(result.needs.map(x=>x.supply_need_id),['need']);
  assert.deepEqual(result.historicalDebt.map(x=>x.supply_need_id),['h']);
  assert.deepEqual(result.reviewRequired.map(x=>x.supply_need_id),['r']);
  assert.equal(JSON.stringify(rows),original);
});
test('conflicting duplicate order identities cannot become new demand',()=>{
  assert.equal(partitionSupplyNeeds([need],[wo,{...wo,status:'completed'}]).reviewRequired.length,1);
});
