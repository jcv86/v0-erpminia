import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const route = readFileSync(new URL('../app/api/cron/patagua-reconcile/route.ts', import.meta.url), 'utf8');

test('Patagua freshness converts milliseconds to hours, rounded to tenths', () => {
  assert.match(route, /\(now - Date\.parse\(date\)\) \/ 3600000 \* 10/);
  assert.doesNotMatch(route, /\(now - Date\.parse\(date\)\) \/ 360000\)/);
  const ageHours = (now, then) => Math.round((now - then) / 3600000 * 10) / 10;
  assert.equal(ageHours(Date.parse('2026-11-15T12:00:00Z'), Date.parse('2026-11-15T06:00:00Z')), 6);
  assert.equal(ageHours(Date.parse('2026-11-15T12:00:00Z'), Date.parse('2026-11-13T23:00:00Z')), 37);
});

test('Patagua reconciliation requires a server-side cron secret and does not promote canonical data', () => {
  assert.match(route, /process\.env\.CRON_SECRET/);
  assert.match(route, /status: 401/);
  const proxy=readFileSync(new URL('../proxy.ts',import.meta.url),'utf8');
  const allowlist=proxy.slice(proxy.indexOf('const PUBLIC_API_ROUTES'),proxy.indexOf('const DASHBOARD_ROUTE_MODULES'));
  assert.match(allowlist, /['"]\/api\/cron\/patagua-reconcile['"]/);
  assert.ok(route.indexOf("request.headers.get('authorization')")<route.indexOf('const db = greenDb()'));
  assert.ok(route.indexOf("process.env.VERCEL_ENV !== 'production'")<route.indexOf('const db = greenDb()'));
  assert.match(route, /history_checked_at/);
  assert.match(route, /publicHistoryState/);
  assert.doesNotMatch(route, /syncGreenApiGroupHistory|greenRequest\(/);
  assert.match(route, /p_organization_id:org\},\{count:'exact',head:true\}/);
  assert.doesNotMatch(route, /p_asset_id:null/);
  assert.match(route, /cross_source/);
  assert.match(route, /runMinasMailIntake\(db\)/);
  assert.match(route, /does not promote canonical operational records/);
});

const code=ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function execute(crossError=null, remaining=91) {
  const calls=[];
  const org='00000000-0000-4000-8000-000000000001';
  const secret='test-only-cron-secret-with-sufficient-length';
  const resultFor=table=>table==='motil_whatsapp_groups'?{data:[{chat_id:'test-group',history_checked_at:new Date().toISOString(),history_sync_state:{coverage:'overlap'}}],error:null}:{data:[],count:0,error:null};
  const db={from(table){const q={abortSignal:async()=>resultFor(table)};for(const method of ['select','eq','order','limit','in'])q[method]=()=>q;return q;},rpc(name,args,options){calls.push({name,args,options});return {abortSignal:async()=>({count:crossError?null:37,error:crossError})};}};
  const modules={
    'next/server':{NextResponse:{json:(body,options)=>({body,status:options.status})}},
    '@/lib/messages/greenapi':{greenDb:()=>db,greenInstance:()=> 'test-instance',GREEN_NO_STORE:{}},
    '@/lib/messages/greenapi-history-sync':{publicHistoryState:x=>x},
    '@/lib/messages/greenapi-group-scope':{isExcludedMotilWhatsappGroup:()=>false},
    '@/lib/production/minas-mail-intake':{minasMailConfig:()=>({org}),runMinasMailIntake:async()=>({status:remaining?'backlog':'checked',remaining,errors:0})},
    '@/lib/maintenance/daily-maintenance-mail-stage':{runDailyMaintenanceMailStage:async()=>({status:'checked',staged:0})},
  };
  const exports={};runInNewContext(code,{exports,require:name=>{assert.ok(name in modules);return modules[name];},process:{env:{CRON_SECRET:secret,VERCEL_ENV:'production'}},AbortSignal,console:{info(){},error(){}}});
  const response=await exports.GET({headers:new Headers({Authorization:'Bearer '+secret})});
  return {response,calls,org};
}
test('cron HEAD count omits optional UUID instead of serializing null',async()=>{
  const {response,calls,org}=await execute();
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'motil_whatsapp_excel_report_links_v1');
  assert.equal(calls[0].args.p_organization_id,org);
  assert.equal(Object.hasOwn(calls[0].args,'p_asset_id'),false);
  assert.equal(calls[0].options.count,'exact');
  assert.equal(calls[0].options.head,true);
  assert.equal(response.status,202);
  assert.equal(response.body.cross_source.report_message_links,37);
  assert.equal(response.body.cross_source.changes_canonical_state,false);
});
test('completed ingestion and live reconciliation return 200',async()=>{
  const {response}=await execute(null,0);
  assert.equal(response.status,200);
  assert.equal(response.body.ok,true);
});
test('RPC error stays unavailable, never zero or successful',async()=>{
  const {response}=await execute({code:'22P02'});
  assert.equal(response.status,503);
  assert.equal(response.body.cross_source.status,'unavailable');
  assert.equal(response.body.cross_source.report_message_links,null);
});
