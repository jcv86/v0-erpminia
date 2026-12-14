import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDailyRecoveryFocus,projectSelectedRecoveryOrder} from '../lib/maintenance/daily-recovery-focus.mjs';
const item=(assetId,extra={})=>({assetId,name:assetId,mine:'Peumo',conflict:false,...extra});
const order=(id,extra={})=>({id,number:id,materials:'pending_review',owner:'Mantenimiento',nextAction:'Revisar materiales',shortageLines:null,openSupplyNeeds:0,reservedLines:0,openRequests:0,pendingOrders:0,...extra});
const known=orders=>({state:'available',orders});
const summary=(entries,recoveryByAsset,total=entries.length)=>({state:'available',reports:2,exceptions:{total,entries},recoveryByAsset});
const run=s=>projectDailyRecoveryFocus('2026-12-11',s);
test('separates no active order from unknown and reports distinct equipment, never counts OT as equipment',()=>{
 const result=run(summary([item('a'),item('b'),item('c')],{a:known([]),b:known([order('1'),order('2')]),c:{state:'restricted',orders:[]}},4));
 assert.equal(result.reported,4);assert.equal(result.withoutOrder,1);assert.equal(result.materialsReview,null);assert.equal(result.linkReview,1);assert.equal(result.unresolved,2);
 assert.equal(result.entries.find(x=>x.assetId==='b').orderCount,2);assert.equal(result.entries.find(x=>x.assetId==='c').orderCount,null);
 assert.equal(result.entries.find(x=>x.assetId==='b').orderId,null);assert.equal(result.entries.find(x=>x.assetId==='b').kind,'unknown');
});
test('only explicitly selected orders derive a material or purchase restriction; candidates never route recovery',()=>{
 const result=run(summary([item('a'),item('b'),item('c')],{
  a:known([order('1'),order('2',{materials:'planned',owner:'Compras',pendingOrders:1,nextAction:'Revisar entrega'})]),
  b:known([order('3',{materials:'planned',owner:'Bodega',shortageLines:2,nextAction:'Revisar faltantes'})]),
  c:known([order('4',{materials:'unavailable'})]),
 }));
 assert.equal(result.supplyReview,null);assert.equal(result.materialsReview,null);assert.equal(result.linkReview,3);
 assert.ok(result.entries.every(item=>item.owner==='Mantenimiento'&&item.orderId===null));
 const selected=projectSelectedRecoveryOrder(order('2',{materials:'planned',owner:'Compras',pendingOrders:1,nextAction:'Revisar entrega'}));
 assert.equal(selected.owner,'Compras');assert.equal(selected.orderId,'2');assert.equal(selected.nextAction,'Revisar entrega');
});
test('conflicts prevent a proposed intervention, empty sources never assert zero stops, and incomplete detail stays explicit',()=>{
 const result=run(summary([item('a',{conflict:true})],{a:known([order('1',{materials:'planned',owner:'Compras',pendingOrders:2})])}));
 assert.equal(result.entries[0].kind,'conflict');assert.equal(result.entries[0].orderId,null);assert.equal(result.supplyReview,null);assert.equal(result.linkReview,0);
 assert.equal(run({...summary([],{}),reports:0}).state,'no_reports');assert.equal(run({...summary([],{}),reports:0}).reported,null);
 assert.equal(run(null).reported,null);assert.equal(run(summary([item('a'),item('a')],{})).state,'unavailable');
});
