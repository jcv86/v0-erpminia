import test from 'node:test';
import assert from 'node:assert/strict';
import { projectOrderFollowup, projectRecentRecovery, shiftRecoveryDay } from '../lib/maintenance/recovery-followup.mjs';
const result=data=>({data,count:data.length,error:null});
const day='2026-12-11', now=Date.parse(day+'T15:00:00Z');
const order={id:'ot',timerStatus:'running',pendingOrders:2};
const event=(type,at)=>({work_order_id:'ot',event_type:type,event_at:at});
const purchase=(id,status,expected_delivery_date)=>({id,work_order_id:'ot',order_number:id,status,expected_delivery_date});
test('uses dated events, not updated_at or the running timer, for the 48 hour review signal',()=>{
 const x=projectOrderFollowup(order,result([event('work_order_created','2026-12-07T12:00:00Z'),event('timer_play','2026-12-08T15:00:00Z'),event('work_order_updated','2026-12-11T10:00:00Z')]),result([]),day,now);
 assert.equal(x.hoursSinceActivity,72);assert.equal(x.reviewActivity,true);assert.equal(x.lastProgressAt,'2026-12-08T15:00:00Z');assert.equal(x.timerRunning,true);
 const creation=projectOrderFollowup(order,result([event('work_order_created','2026-12-07T12:00:00Z')]),result([]),day,now);
 assert.equal(creation.lastProgressAt,null);assert.equal(creation.reviewActivity,true);
 const incomplete=projectOrderFollowup(order,{...result([]),count:1},result([]),day,now);
 assert.equal(incomplete.reviewActivity,null);assert.equal(incomplete.activityState,'unavailable');
});
test('only issued or partially received commitments are pending, due today is not overdue, unknown is not zero',()=>{
 const x=projectOrderFollowup(order,result([]),result([purchase('old','partially_received','2026-12-10'),purchase('today','issued',day),purchase('done','received','2026-12-01'),purchase('draft','draft','2026-12-01')]),day,now);
 assert.equal(x.purchaseCount,2);assert.equal(x.overdueCount,1);assert.equal(x.commitments[1].overdue,false);assert.equal(x.purchaseState,'available');
 const y=projectOrderFollowup(order,result([]),result([purchase('unknown','issued',null)]),day,now);
 assert.equal(y.purchaseState,'partial');assert.equal(y.undatedCount,1);assert.equal(y.commitments[0].overdue,null);
 assert.equal(projectOrderFollowup(order,result([]),{data:[],count:1,error:null},day,now).purchaseCount,null);
});
const row=(assetId,date,state,extra={})=>({assetId,date,mine:'Peumo',state,matched:true,confirmed:false,...extra});
test('distinguishes a recent reported sequence, a gap, a return reported but not validated, and a validated snapshot',()=>{
 const entries=projectRecentRecovery(day,[row('a','2026-12-07','unavailable'),row('a','2026-12-09','unavailable'),row('a','2026-12-10','unavailable'),row('a',day,'unavailable'),row('b','2026-12-09','unavailable'),row('b',day,'available'),row('c','2026-12-09','unavailable'),row('c',day,'available',{confirmed:true}),row('d','2026-12-10','unavailable'),row('e','2026-12-10','unavailable'),row('e',day,'available',{confirmed:true}),row('e',day,'unavailable'),row('f','2026-12-01','unavailable'),row('f',day,'available',{confirmed:true})]);
 const find=id=>entries.find(x=>x.assetId===id);
 assert.equal(find('a').reportedDays,3);assert.equal(find('a').observedSince,'2026-12-09');assert.equal(find('b').state,'available_review');assert.equal(find('c').state,'available_validated');assert.equal(find('d').state,'no_update');assert.equal(find('e').state,'conflict_or_unknown');assert.equal(find('f'),undefined);
 assert.equal(shiftRecoveryDay('2026-12-01',-6),'2026-11-25');
});
