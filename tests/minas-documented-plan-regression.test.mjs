import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const sourceRoot=process.env.N3_COMPARATOR_BASELINE==='1'?new URL('file:///tmp/n3-preflight/base/'):new URL('../',import.meta.url);
const api=readFileSync(new URL('app/api/produccion/inteligencia/route.ts',sourceRoot),'utf8');
const ui=readFileSync(new URL('components/production/mine-sector-intelligence.tsx',sourceRoot),'utf8');
function region(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a&&source.indexOf(start,a+1)===-1);return source.slice(a,b)}
const body=region(api,'  const matchingPlans=','  const planStart=');
const warning=region(ui,"    if(data.planBaseline?.status==='no_current_plan'){",'    for(const source of [');
const plan={id:'fixture-plan',plan_code:'MINE-FIXTURE',period_start:'2026-11-01',period_end:'2026-11-30',status:'active'};
const proof={state:'approved',code:plan.plan_code,start:plan.period_start,end:plan.period_end,source:'fixture.pdf'};
const dataThrough='2026-11-15';
async function choose(plans,document){const calls=[];const context=Object.freeze({});const value=await runInNewContext('(async()=>{'+body+'\nreturn activePlan;})()',{taggedPlans:plans,dataThrough,context,readDocumentedProgram:async(ctx,date)=>{assert.equal(ctx,context);calls.push(date);return document}},{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});assert.ok(calls.length<=1);assert.ok(calls.every(x=>x===dataThrough));return {value,calls}}
test('historical cutoff requires unique, documentary approved program with exact identity and period',async()=>{
 const good=await choose([plan],proof);assert.equal(good.value?.id,plan.id);assert.deepEqual(good.calls,[dataThrough]);
 for(const bad of [{...proof,state:'received'},{...proof,state:'missing'},{...proof,state:'conflict'},{...proof,state:'unavailable'},{...proof,source:null},{...proof,source:''},{...proof,code:'OTHER'},{...proof,start:'2026-11-02'},{...proof,end:'2026-12-31'}])assert.equal((await choose([plan],bad)).value,null);
 assert.equal((await choose([],proof)).value,null);assert.equal((await choose([plan,{...plan,id:'duplicate'}],proof)).value,null);assert.equal((await choose([{...plan,period_end:'2026-11-14'}],proof)).value,null);
});
test('existing exception makes documentary approval a closure condition',()=>{
 assert.match(warning,/key:'no-current-plan'/);assert.match(warning,/owner:'JEFE ING\. PLA MINA'/);
 const close=/closeWhen:\s*(['"])(.*?)\1/.exec(warning)?.[2]??'';
 assert.match(close,/aprobado|aprobaci[oó]n/i);assert.match(close,/document|respaldo/i);
});
