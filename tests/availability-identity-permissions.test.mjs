import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
import { parseAvailabilityCandidateQuery, availabilityCandidateMatchFields } from '../lib/maintenance/availability-candidate-search.mjs';
const payload = {requestId:uid(1),rowId:uid(2),sourceId:uid(3),rowHash:'hash',revision:'2026-12-02T00:00:00.123456+00:00',assetId:uid(4),searchQuery:'Equipo A',reason:'Identidad respaldada por patente.'};
const receipt = {decisionId:uid(5),rowId:uid(2),sourceId:uid(3),assetId:uid(4),decidedAt:'2026-12-02T00:00:00Z',replayed:false,matchedFields:[{field:'Nombre',value:'Equipo A',terms:['Equipo','A']}]};
async function harness({level='ED',contextOk=true,accessOrg=uid(10),contextOrg=uid(10),user=uid(11),contextUser=uid(11),enabled=true,rpcError=null,refreshFails=false}={}) {
  const path = new URL('../app/api/maintenance/availability/review/reconcile/route.ts',import.meta.url);
  const code = ts.transpileModule(await readFile(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const calls=[];
  const response=(body,options={})=>({body,status:options.status??200});
  const exports={};
  const modules={
    'zod':require('zod'),
    'next/server':{NextResponse:{json:response}},
    '@/lib/api/module-access':{MODULE_KEYS:{MANT_OPERACIONES:'mant_operaciones'},requireModuleAccess:async(_request,_key,write)=>{
      assert.equal(write,true); return {authorized:level==='ED',organizationId:accessOrg,user:{id:user},response:response({}, {status:level==='NONE'?401:403})};
    }},
    '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:contextOk,organizationId:contextOrg,userId:contextUser,response:response({}, {status:403}),supabase:{from:()=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:{id:payload.assetId,asset_code:'EQ-A',name:'Equipo A',license_plate:null},error:null})};return query;},rpc:async(name,args)=>{calls.push({name,args});return {data:receipt,error:rpcError};}}})},
    '@/lib/maintenance/load-availability-review':{loadAvailabilityReview:async()=>{if(refreshFails)throw Error('read failed');return {review:{status:'review_required'},availableCutoffs:[]};}},
    '@/lib/maintenance/availability-candidate-search.mjs':{parseAvailabilityCandidateQuery,availabilityCandidateMatchFields},
  };
  runInNewContext(code,{exports,process:{env:{MOTIL_AVAILABILITY_RECONCILIATION_ENABLED:enabled?'true':'false'}},require:name=>{if(!Object.hasOwn(modules,name))throw Error('Unexpected module '+name);return modules[name];}});
  return {calls,post:value=>exports.POST({json:async()=>value})};
}
test('POST denies read-only, revoked, missing-session, coarse-role, tenant/actor mismatch and inactive release before RPC',async()=>{
  for(const [options,status] of [[{level:'LEC'},403],[{level:'SR'},403],[{level:'NONE'},401],[{contextOk:false},403],[{accessOrg:uid(12)},403],[{user:uid(12)},403],[{enabled:false},503]]){
    const h=await harness(options);assert.equal((await h.post(payload)).status,status);assert.equal(h.calls.length,0);
  }
});
test('POST rejects untrusted actor and organization fields; binds identity from session and handles stale writes',async()=>{
  const h=await harness();
  assert.equal((await h.post({...payload,organizationId:uid(99)})).status,400);
  assert.equal(h.calls.length,0);
  assert.equal((await h.post(payload)).status,200);
  assert.equal(h.calls[0].args.p_organization_id,uid(10));
  assert.equal(h.calls[0].args.p_actor_id,uid(11));
  assert.equal(h.calls[0].args.p_revision,payload.revision);
  const stale=await harness({rpcError:{code:'40001',message:'private SQL'}});
  const denied=await stale.post(payload);
  assert.equal(denied.status,409);
  assert.doesNotMatch(JSON.stringify(denied.body),/private SQL/);
});
test('a committed receipt remains successful when the summary refresh fails',async()=>{
  const h=await harness({refreshFails:true});
  const r=await h.post(payload);
  assert.equal(r.status,200);assert.equal(r.body.receipt.decisionId,receipt.decisionId);
  assert.equal(r.body.refreshRequired,true);
});
