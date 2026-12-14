import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const api = readFileSync('app/api/inventory/critical-spares/route.ts','utf8');
const migration = readFileSync('supabase/migrations/20261128171000_critical_spares_scoped_page.sql','utf8');
const page = readFileSync('app/dashboard/bodega/repuestos-criticos/page.tsx','utf8');
function setup(level = 'ED', failure = false) {
  const code = ts.transpileModule(api.slice(api.indexOf('const text =')).replace(/export async function /g,'async function '), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const sandbox = {
    MODULE_KEYS: { BODEGA_INVENTARIO: 'bodega_inventario' },
    requireModuleAccess: async () => ({ authorized: true, canWrite: level === 'ED' }),
    getOrganizationContext: async () => ({ ok:true, organizationId:'verified-tenant', supabase: { rpc: async (name, args) => {
      calls.push({ name, args });
      return failure ? { error:{code:'57014'}, data:null } : { data:{counts:{products:1},items:[],page:{total:0,limit:100,offset:0}} };
    } } }),
    NextResponse: { json: (body, options) => ({body, options}) },
    console: { error() {} }
  };
  runInNewContext(code,sandbox);
  return { get: (qs) => sandbox.GET({nextUrl:{searchParams:new URLSearchParams(qs)}}), calls };
}
test('critical spares performs one tenant-scoped RPC with bounded pages and no cross-tenant parameter', async () => {
  const h = setup('LEC');
  const r = await h.get('organization_id=foreign&priority=high&offset=200&relationOffset=100&q=FILTRO');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].name,'critical_spares_page_v1');
  assert.equal(h.calls[0].args.p_organization_id,'verified-tenant');
  assert.equal(h.calls[0].args.p_limit,100);
  assert.equal(h.calls[0].args.p_offset,200);
  assert.equal(h.calls[0].args.p_relation_offset,100);
  assert.equal(h.calls[0].args.p_query,'FILTRO');
  assert.equal(r.body.canManage,false);
  assert.equal(r.options.headers['Cache-Control'],'private, no-store');
});
test('critical spares rejects unknown priorities, bounds offsets and reports failed queries without fake zeroes',async()=>{
  const h=setup();
  assert.equal((await h.get('priority=unexpected')).options.status,400);
  assert.equal(h.calls.length,0);
  await h.get('offset=-10&relationOffset=9999999');
  assert.equal(h.calls[0].args.p_offset,0);
  assert.equal(h.calls[0].args.p_relation_offset,1000000);
  const failed=await setup('ED',true).get('');
  assert.equal(failed.options.status,503);
  assert.equal(failed.body.counts,undefined);
});
test('critical spares SQL uses service-only invoker function and UI uses server paging',()=>{
  assert.match(migration,/language sql stable security invoker/i);
  assert.match(migration,/from public, anon, authenticated/);
  assert.match(migration,/to service_role/);
  assert.match(migration,/observations as materialized/);
  assert.match(migration,/where p\.organization_id = p_organization_id/);
  assert.match(migration,/by_code\.organization_id = pol\.organization_id and pol\.canonical_product_id is null/);
  assert.match(page,/data\?\.page\.total/);
  assert.doesNotMatch(page,/items\.slice\(0, 500\)/);
});
