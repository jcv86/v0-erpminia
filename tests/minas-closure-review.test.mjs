import test from 'node:test';
import assert from 'node:assert/strict';
import {closureCaseKind,closureReviewActions,closureWorkflow} from '../lib/production/minas-closure-review.mjs';
import {buildMiningPlanningHome} from '../lib/dashboard/mining-planning-home.mjs';
const opening={needsReview:true,status:'source_balanced',adjustment:-2798.862};
test('separation of preparation and review, with explicit ED',()=>{
 assert.deepEqual(closureReviewActions('mining_planning_support',true,'opening_adjustment','pending'),['submit']);
 assert.deepEqual(closureReviewActions('mining_planning_lead',true,'opening_adjustment','pending'),[]);
 assert.deepEqual(closureReviewActions('mining_planning_support',true,'opening_adjustment','submitted'),[]);
 assert.deepEqual(closureReviewActions('mining_planning_lead',true,'opening_adjustment','submitted'),['acknowledge','return']);
 assert.deepEqual(closureReviewActions('mining_planning_lead',false,'opening_adjustment','submitted'),[]);
 assert.deepEqual(closureReviewActions('mining_planning_support',true,'opening_adjustment','returned'),['submit']);
});
test('arithmetic gaps and missing data remain unresolved after comments',()=>{
 for(const [status,kind] of [['difference','difference'],['pending_evidence','missing_evidence']]){
  const day={...opening,status};
  assert.equal(closureCaseKind(day),kind);
  assert.deepEqual(closureReviewActions('mining_planning_lead',true,kind,'submitted'),['return']);
  assert.equal(closureWorkflow(day,{case_kind:kind,state:'acknowledged'}).workflowPending,true);
 }
});
test('review does not rewrite original balance or assert physical receipt',()=>{
 const workflow=closureWorkflow(opening,{case_kind:'opening_adjustment',state:'acknowledged'});
 assert.deepEqual(workflow,{kind:'opening_adjustment',state:'acknowledged',workflowPending:false});
 assert.equal(opening.needsReview,true);
 assert.equal(opening.adjustment,-2798.862);
 assert.equal(closureWorkflow(opening,null).workflowPending,true);
 const model=buildMiningPlanningHome({selectedDate:'2026-11-23',sourceCutoff:'2026-11-30',planDate:'2026-12-03',history:[{...opening,date:'2026-11-23',...workflow}],balance:{status:'source_balanced',closingReported:32125.94,independentReceiptVerified:false}},'mining_planning_lead');
 assert.equal(model.pendingCount,0);
 assert.equal(model.receiptVerified,false);
 assert.ok(model.priorities.some(p=>p.key==='receipt'));
});
