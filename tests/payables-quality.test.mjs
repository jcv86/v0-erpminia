import test from 'node:test';
import assert from 'node:assert/strict';
import {partitionPayablesQuality,readCompletePayables} from '../lib/integrations/laudus/payables-quality.mjs';
const row=(id,currency_code='CLP',quality_status='verificado',outstanding_amount=100)=>({id,currency_code,quality_status,outstanding_amount});
test('only explicit CLP enters the excluded CLP subtotal; absent and foreign currencies stay counted separately',()=>{
 const x=partitionPayablesQuality([row('1','CLP','verificado',500),row('2',null,'invalido_sin_proveedor',300),row('3','USD','invalido_sin_proveedor',200),row('4','CLP','conflicto_saldo_pago','50'),row('5','USD','verificado',20)]);
 assert.equal(x.sourceOpenItems,5);assert.equal(x.verified.length,2);assert.equal(x.excludedOpenItems,3);assert.equal(x.excludedOpenAmountClp,50);assert.equal(x.excludedClpItems,1);assert.equal(x.excludedUnknownCurrencyItems,1);assert.equal(x.excludedOtherCurrencyItems,1);assert.equal(x.verifiedNonClpItems,1);
});
test('missing currency never passes even if the quality label says verified',()=>{const x=partitionPayablesQuality([row('1',null),row('2',' ')]);assert.equal(x.verified.length,0);assert.equal(x.excludedUnknownCurrencyItems,2);assert.equal(x.excludedOpenAmountClp,0);});
test('invalid amounts cannot be converted to zero or a confirmed balance',()=>{for(const amount of [null,'',0,-1,'NaN'])assert.throws(()=>partitionPayablesQuality([row('1','CLP','verificado',amount)]),/Invalid open payable amount/);});
test('exactly paginates the entire population with no extra page and keeps all rows',async()=>{const all=Array.from({length:1201},(_,i)=>row(String(i)));const ranges=[];const got=await readCompletePayables(async(from,to)=>{ranges.push([from,to]);return {data:all.slice(from,to+1),count:all.length,error:null};});assert.equal(got.length,1201);assert.deepEqual(ranges,[[0,499],[500,999],[1000,1499]]);});
test('empty population is distinct from unavailable count, over-cap, or short page',async()=>{assert.deepEqual(await readCompletePayables(async()=>({count:0,data:[],error:null})),[]);for(const p of [{count:null,data:[]},{count:5001,data:[]},{count:2,data:[row('1')]}])await assert.rejects(readCompletePayables(async()=>({...p,error:null})));});
test('a changing count and repeated IDs fail closed rather than reporting a partial balance',async()=>{await assert.rejects(readCompletePayables(async(from)=>({count:from?3:2,data:[row(String(from))],error:null}),1,5),/count changed/);await assert.rejects(readCompletePayables(async()=>({count:2,data:[row('1')],error:null}),1,5),/duplicate/);});
