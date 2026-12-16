import test from 'node:test';
import assert from 'node:assert/strict';
import {compareReportedExtraction as compare, extractionMonthEnd} from '../lib/production/engineering-plan-period.mjs';
const m=(amount,unit='TMS')=>({amount,unit});
const period={start:'2026-11-01',end:'2026-11-30',cutoff:'2026-11-15'};
test('same basis, explicit denominator and calendar pace scenario',()=>{
 assert.deepEqual(compare(m(80),m(100),m(200),period),{gap:-20,compliance:80,monthProgress:40,remaining:120,projection:{amount:160,elapsedDays:15,totalDays:30,unit:'TMS',kind:'calendar_pace_scenario'}});
});
test('unknown, incompatible and missing bases are not a comparison',()=>{
 for(const v of [m(100,'TMH'),m(100,'t (base sin confirmar)'),m(100,null),null]){
  const r=compare(m(80),v,v,period);
  assert.equal(r.gap,null);assert.equal(r.compliance,null);assert.equal(r.remaining,null);assert.equal(r.projection,null);
 }
});
test('zero target has valid gap but no division by zero',()=>{
 const r=compare(m(10),m(0),m(0));assert.equal(r.gap,10);assert.equal(r.compliance,null);assert.equal(r.monthProgress,null);assert.equal(r.remaining,0);
});
test('no extrapolation on closed month, partial-period source or missing dates',()=>{
 for(const p of [{...period,cutoff:period.end},{...period,start:'2026-11-05'},{...period,cutoff:'2026-12-01'},null]){
  assert.equal(compare(m(80),m(100),m(200),p).projection,null);
 }
 assert.equal(extractionMonthEnd('2024-02-15'),'2024-02-29');
 assert.equal(extractionMonthEnd('2026-02-30'),null);
});
