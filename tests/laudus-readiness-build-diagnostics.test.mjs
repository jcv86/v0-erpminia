import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const exports = {};
const compiled = ts.transpileModule(readFileSync('lib/integrations/laudus/inventory-readiness.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
runInNewContext(compiled,{exports});
const { loadLaudusInventoryReadiness } = exports;
function mockDb(failedTable, failure) {
  return { from(table) {
    let head = false;
    const q = {
      select(_columns,options) { head=options?.head===true; return q; },
      eq() { return q; }, not() { return q; }, neq() { return q; },
      order() { return q; }, limit() { return q; }, maybeSingle() { return q; }, gte() { return q; }, in() { return q; },
      then(resolve,reject) {
        return Promise.resolve(table===failedTable ? failure : {
          count:head?0:null,data:null,error:null,status:200,
        }).then(resolve,reject);
      },
    };
    return q;
  } };
}
test('Laudus readiness names the source and status even for blank HEAD errors',async()=>{
  await assert.rejects(
    loadLaudusInventoryReadiness(mockDb('warehouse_stock',{count:null,error:{message:'',code:'57014'},status:500}),'org'),
    /inventory_readiness:warehouse_stock\.total:code=57014:http=500:empty_provider_error/
  );
});
test('Laudus readiness does not convert a missing exact count into zero',async()=>{
  await assert.rejects(
    loadLaudusInventoryReadiness(mockDb('stock_movements',{count:null,error:null,status:200}),'org'),
    /inventory_readiness:stock_movements\.total:count_unavailable/
  );
});
test('Laudus readiness identifies the failed read without leaking provider detail',async()=>{
  await assert.rejects(
    loadLaudusInventoryReadiness(mockDb('laudus_inventory_readiness_service_v1',{error:{message:'private provider detail',code:'PGRST116'},status:406}),'org'),
    error=>error.message==='inventory_readiness:laudus_inventory_readiness_service_v1:code=PGRST116:http=406:query_failed'
  );
});
test('Vercel build uses the same package manager and lifecycle as the release gate',()=>{
  const config=JSON.parse(readFileSync('vercel.json','utf8'));
  const pkg=JSON.parse(readFileSync('package.json','utf8'));
  assert.match(pkg.packageManager,/^pnpm@/);
  assert.equal(config.buildCommand,'pnpm build');
  assert.match(pkg.scripts.prebuild,/migrations:check/);
  assert.match(pkg.scripts.prebuild,/lint:eslint/);
  assert.equal(pkg.scripts.postbuild,'pnpm test');
});
