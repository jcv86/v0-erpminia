import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const route=fs.readFileSync('app/api/procurement/supply-needs/route.ts','utf8');
const sql=fs.readFileSync('supabase/migrations/20261210194000_guard_closed_work_order_supply_conversion.sql','utf8');
const plant=fs.readFileSync('app/api/produccion/source-cutoff/route.ts','utf8');
test('conversion rechecks OT under the same lock order as closure and keeps service-only execution',()=>{
  assert.match(route,/supplyNeedDisposition\(need, orderResult.data\)/);
  assert.ok(sql.indexOf('maintenance_work_orders where organization_id=v_org and id=v_order for update') < sql.indexOf('work_order_supply_needs where id=p_supply_need_id and organization_id=v_org and work_order_id=v_order for update'));
  assert.ok(sql.indexOf("v_work_order.closed_at is not null") < sql.indexOf('insert into public.procurement_intake_requests('));
  assert.match(sql,/from public, anon, authenticated;/);
  assert.match(sql,/to service_role;/);
});
test('Planta uses the same versioned Minas source and keeps source reported semantics',()=>{
  assert.match(plant,/readMinasStockSource\(ctx\)/);
  assert.match(plant,/const stock=stockSource.rows/);
  assert.match(plant,/closureRevision:stockSource.revision/);
  assert.match(plant,/summarizeStockPeriod\(stock,stockDoc\)/);
  assert.match(plant,/coverage:'partial_source_reported'/);
});
