import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryDueState,summarizeRecoveryCommitments} from '../lib/maintenance/recovery-commitments.mjs';
const day='2026-12-11';
const task=(id,extra={})=>({id,status:'open',due_date:'2026-12-10',recovery_original_due_date:'2026-12-10',recovery_started_on:'2026-12-07',recovery_reschedules:0,recovery_return_on:null,recovery_return_row_id:null,recovery_confirmed_at:null,...extra});
const closed={status:'done',recovery_return_on:'2026-12-11',recovery_return_row_id:'receipt',recovery_confirmed_at:'2026-12-11T13:00:00Z'};
test('due today is not overdue and a reprogrammed deadline preserves original compliance',()=>{
 const rows=[task('a'),task('b',{due_date:'2026-12-12',recovery_reschedules:1}),task('c',{...closed,due_date:'2026-12-11',recovery_reschedules:1}),task('d',{due_date:day,recovery_original_due_date:day})];
 const metrics=summarizeRecoveryCommitments(rows,day);
 assert.equal(metrics.open,3);assert.equal(metrics.overdue,1);assert.equal(metrics.confirmed,1);assert.equal(metrics.reprogrammed,2);
 assert.deepEqual(metrics.original,{onTime:0,due:3});assert.deepEqual(metrics.current,{onTime:1,due:2});
 assert.equal(metrics.observedDaysMean,4);assert.equal(metrics.observedDaysCount,1);
 assert.equal(recoveryDueState(rows[3],day),'open');
});
test('closed without explicit return evidence or impossible chronology is unavailable, not a success',()=>{
 assert.equal(summarizeRecoveryCommitments([task('a',{status:'done'})],day).state,'unavailable');
 assert.equal(summarizeRecoveryCommitments([task('a',{...closed,recovery_return_on:'2026-12-06'})],day).confirmed,null);
 assert.equal(summarizeRecoveryCommitments([task('a'),task('a')],day).state,'unavailable');
});
test('empty history has no denominator or fabricated duration',()=>{
 const result=summarizeRecoveryCommitments([],day);
 assert.equal(result.open,0);assert.equal(result.confirmed,0);assert.equal(result.original.due,0);assert.equal(result.observedDaysMean,null);assert.equal(result.observedDaysCount,0);
 assert.equal(summarizeRecoveryCommitments(null,day).state,'unavailable');
});
