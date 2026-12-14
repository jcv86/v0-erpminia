import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRecoveryDependency,prioritizeRecoveryRows,measureRecoveryCycle} from '../lib/maintenance/recovery-cycle.mjs';
const result=data=>({data,count:data.length,error:null});
const item={recovery_work_order_id:'ot',recovery_asset_id:'a'};
const order={id:'ot',canonical_asset_id:'a',created_by:'person',status:'in_progress',priority:'critical',materials_required:true,materials_reviewed_at:'2026-12-11'};
const row=(id,extra={})=>({id,work_order_id:'ot',canonical_product_id:'sku',...extra});
const reads=(extra={})=>({requirements:result([row('req',{status:'covered',quantity_required:'2',quantity_shortage:0})]),parts:result([]),needs:result([row('need',{status:'covered'})]),requests:result([]),purchases:result([]),movements:result([]),...extra});
const issue=row('p',{status:'issued',quantity_issued:2,quantity_returned:0,stock_movement_id:'m'});
const movement=row('m',{movement_type:'issue',quantity:2});
test('covered stock and reservations are not physical issues; exact net issue requires a movement per product',()=>{
 assert.equal(projectRecoveryDependency(item,order,reads()).state,'unknown');
 const full=reads({parts:result([issue]),movements:result([movement])});
 assert.equal(projectRecoveryDependency(item,order,full).state,'issued');
 assert.equal(projectRecoveryDependency(item,order,{...full,parts:result([{...issue,quantity_returned:1}])}).state,'unknown');
 assert.equal(projectRecoveryDependency(item,order,{...full,movements:result([{...movement,canonical_product_id:'other'}])}).state,'unknown');
 assert.equal(projectRecoveryDependency(item,order,{...full,parts:result([issue,{...issue,id:'duplicate'}])}).state,'unknown');
 assert.equal(projectRecoveryDependency(item,order,{...full,parts:{...full.parts,count:2}}).state,'unknown');
});
test('pending purchases, unreviewed materials, completed orders and conflicting identity retain distinct states',()=>{
 assert.equal(projectRecoveryDependency(item,order,reads({purchases:result([row('oc',{status:'partially_received',actual_delivery_date:null})])})).label,'Compras pendientes');
 assert.equal(projectRecoveryDependency(item,{...order,materials_required:null},reads()).state,'unknown');
 assert.equal(projectRecoveryDependency(item,{...order,status:'completed'},reads()).state,'review_order');
 assert.equal(projectRecoveryDependency(item,{...order,canonical_asset_id:'foreign'},reads()).state,'unknown');
});
test('sorts existing lines only on their exact active commitment and preserves unmatched order',()=>{
 const rows=[{id:'x'},{id:'c'},{id:'b'},{id:'y'},{id:'a'}];
 const targets=[{recovery_work_order_id:'c',status:'done',due_date:'2026-12-08'},{recovery_work_order_id:'a',status:'open',due_date:'2026-12-12',dependency:{priority:'critical'}},{recovery_work_order_id:'b',status:'blocked',due_date:'2026-12-11',dependency:{priority:'low'}}];
 assert.deepEqual(prioritizeRecoveryRows(rows,targets,x=>x.id).map(x=>x.id),['b','a','x','c','y']);
});
test('compares two equal return-date windows only with observed receipts and reports intervention coverage',()=>{
 const row=(id,start,end)=>({id,status:'done',recovery_started_on:start,recovery_return_on:end,recovery_return_row_id:'receipt',recovery_confirmed_at:end+'T15:00:00Z',recovery_work_order_id:id,recovery_asset_id:id});
 const recent=Array.from({length:5},(_,i)=>row('r'+i,'2026-12-07','2026-12-11'));
 const prior=Array.from({length:5},(_,i)=>row('p'+i,'2026-10-31','2026-11-08'));
 const events=result([{id:'e',work_order_id:'r0',canonical_asset_id:'r0',event_type:'timer_play',event_at:'2026-12-09T15:00:00Z'}]);
 const m=measureRecoveryCycle([...recent,...prior],events,'2026-12-11');
 assert.equal(m.recent.detectionToReturn,4);assert.equal(m.baseline.detectionToReturn,8);assert.equal(m.differenceDays,4);assert.equal(m.recent.withIntervention,1);assert.equal(m.recent.detectionToIntervention,2);
 assert.equal(measureRecoveryCycle(recent,events,'2026-12-11').differenceDays,null);
 const afterScopeChange=new Map([['r0',Date.parse('2026-12-10T15:00:00Z')]]);
 const revalidated=measureRecoveryCycle(recent,events,'2026-12-11',afterScopeChange);
 assert.equal(revalidated.recent.count,5);
 assert.equal(revalidated.recent.withIntervention,0);
 assert.equal(measureRecoveryCycle(recent,result([
  ...events.data,{...events.data[0],id:'later',event_at:'2026-12-10T16:00:00Z'},
 ]),'2026-12-11',afterScopeChange).recent.detectionToIntervention,3);
 assert.equal(measureRecoveryCycle(recent,{...events,count:2},'2026-12-11').state,'unavailable');
 assert.equal(measureRecoveryCycle([{...recent[0],recovery_return_row_id:null}],events,'2026-12-11').state,'unavailable');
});
