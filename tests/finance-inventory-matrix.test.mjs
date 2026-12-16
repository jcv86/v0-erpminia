import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const proxy = readFileSync('proxy.ts','utf8');
const start = proxy.indexOf('async function financeManagerMatrixAllowed(');
const end = proxy.indexOf('\nfunction financeManagerAllowed(',start);
const source = ts.transpileModule(proxy.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const path = '/api/inventory/intelligence';
const bodegaReadRoutes = [
  path,
  '/api/integrations/laudus/inventory-reconciliation-review',
  '/api/integrations/laudus/inventory-readiness',
  '/api/inventory/critical-spares',
];
function harness({level='LEC',module='bodega_inventario',status='active',linked=false,failed=false} = {}) {
  let lookups=0;
  const profile={id:'profile',cargo_id:'cargo',status};
  const sandbox={
    process:{env:{NEXT_PUBLIC_SUPABASE_URL:'mock',SUPABASE_SERVICE_ROLE_KEY:'mock'}},
    createClient:()=>({from(table){
      lookups++;
      return {select(){return this;},eq(_key,value){this.value=value;return this;},
        async maybeSingle(){
          if (failed) return {error:new Error('DB unavailable')};
          if (table==='profiles') return {data:linked&&this.value==='identity'?null:profile,error:null};
          if (table==='auth_profile_identity_links') return {data:{profile_id:'profile'},error:null};
          throw new Error('unexpected lookup '+table);
        },
        async in(_key,keys){return {data:keys.includes(module)?[{module_key:module,access_level:level}]:[],error:null};}
      };
    }})
  };
  runInNewContext(source,sandbox);
  return {check:(p=path,m='GET')=>sandbox.financeManagerMatrixAllowed('identity',p,m),lookups:()=>lookups};
}
test('finance inventory read requires the exact inventory permission, including linked identities',async()=>{
  for (const route of bodegaReadRoutes) {
    for (const level of ['LEC','ED']) for (const method of ['GET','HEAD','OPTIONS']) {
      assert.equal(await harness({level,linked:true}).check(route,method),true);
    }
    assert.equal(await harness({level:'SR'}).check(route),false);
    assert.equal(await harness({module:'bodega_documentos'}).check(route),false);
    assert.equal(await harness({status:'inactive'}).check(route),false);
    await assert.rejects(()=>harness({failed:true}).check(route),/DB unavailable/);
  }
});
test('finance inventory exception never grants write or adjacent endpoints',async()=>{
  const h=harness({level:'ED'});
  for (const route of bodegaReadRoutes) {
    for (const method of ['POST','PATCH','PUT','DELETE']) assert.equal(await h.check(route,method),false);
    assert.equal(await h.check(route+'/other'),false);
  }
  assert.equal(await h.check('/api/inventory/other'),false);
  assert.equal(await h.check('/api/integrations/laudus/kardex-sync','POST'),false);
  assert.equal(await h.check('/api/integrations/laudus/other'),false);
  assert.equal(h.lookups(),0);
});
