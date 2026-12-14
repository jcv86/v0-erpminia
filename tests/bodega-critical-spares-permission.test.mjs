import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const api = readFileSync('app/api/inventory/critical-spares/route.ts', 'utf8');
const page = readFileSync('app/dashboard/bodega/repuestos-criticos/page.tsx', 'utf8');

function harness(level, authenticated=true) {
  const body = api.slice(api.indexOf('const text =')).replace(/export async function /g,'async function ');
  const code = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const denied = { status: authenticated ? 403 : 401 };
  const contextDenied = { status: 418 };
  const sandbox = {
    MODULE_KEYS: { BODEGA_INVENTARIO: 'bodega_inventario' },
    requireModuleAccess: async (_request, module, write=false) => {
      calls.push({module,write});
      return { authorized: authenticated && (level === 'ED' || (!write && level === 'LEC')), response: denied, canWrite: level === 'ED' };
    },
    getOrganizationContext: async () => { calls.push('org'); return { ok:false,response:contextDenied }; },
  };
  runInNewContext(code,sandbox);
  return { call: (method)=>sandbox[method]({}), calls, denied, contextDenied };
}
test('critical spares requires inventory read and stops before tenant queries for denied access',async()=>{
  for (const authenticated of [true,false]) {
    const h=harness('SR',authenticated);
    assert.equal(await h.call('GET'),h.denied);
    assert.deepEqual(h.calls,[{module:'bodega_inventario',write:false}]);
  }
  for (const level of ['LEC','ED']) {
    const h=harness(level);
    assert.equal(await h.call('GET'),h.contextDenied);
    assert.deepEqual(h.calls,[{module:'bodega_inventario',write:false},'org']);
  }
});
test('critical spares write requires ED and still uses the organization gate',async()=>{
  for(const method of ['POST','PATCH']) {
    for (const level of ['SR','LEC']) {
      const h=harness(level);
      assert.equal(await h.call(method),h.denied);
      assert.deepEqual(h.calls,[{module:'bodega_inventario',write:true}]);
    }
    const h=harness('ED');
    assert.equal(await h.call(method),h.contextDenied);
    assert.deepEqual(h.calls,[{module:'bodega_inventario',write:true},'org']);
  }
});
test('critical spares controls depend on backend write capability',()=>{
  assert.match(api,/canManage: access\.canWrite/);
  assert.match(page,/const canManage = !error && data\?\.canManage === true/);
  assert.match(page,/\{canManage && source && <Card/);
  assert.match(page,/\{canManage && relation\.status === 'proposed'/);
  assert.match(page,/\{canManage && relation\.status === 'approved'/);
});
