import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {supplyNeedDisposition,partitionSupplyNeeds} from '../lib/procurement/supply-need-eligibility.mjs';

const supplyApi = fs.readFileSync('app/api/procurement/supply-needs/route.ts','utf8');
const handoff = fs.readFileSync('components/procurement/maintenance-supply-handoffs.tsx','utf8');
const compras = fs.readFileSync('app/dashboard/compras/page.tsx','utf8');

test('maintenance shortage handoff stays inside procurement authority', () => {
  assert.match(supplyApi, /MODULE_KEYS\.FIN_COMPRAS/);
  assert.match(supplyApi, /convert_supply_need_to_intake_request/);
  assert.match(supplyApi, /requireModuleAccess\(request, MODULE_KEYS\.FIN_COMPRAS, true\)/);
  assert.match(handoff, /Tomar necesidad/);
  assert.match(handoff, /No adjudica proveedor, no emite OC y no compra automáticamente/);
});

test('compras attention queue surfaces unconverted maintenance shortages first', () => {
  assert.match(compras, /MaintenanceSupplyHandoffs/);
  assert.match(compras, /<MaintenanceSupplyHandoffs \/>/);
  assert.match(handoff, /procurement_request_id/);
  assert.match(handoff, /filter\(\(need\) => !need\.procurement_request_id\)/);
  assert.match(handoff, /Faltantes registrados en OT activas/);
});

test('handoff preserves traceability back to the source work order', () => {
  assert.match(handoff, /dashboard\/mantenimiento\/ordenes-trabajo/);
  assert.match(handoff, /work_order_number/);
  assert.match(handoff, /asset_code/);
  assert.match(handoff, /shortage_lines/);
});


test('closed maintenance shortages are data-quality debt and cannot create procurement intake', () => {
  const route = fs.readFileSync('app/api/procurement/supply-needs/route.ts','utf8');
  const handoff = fs.readFileSync('components/procurement/maintenance-supply-handoffs.tsx','utf8');
  const need={organization_id:'org',work_order_id:'wo',supply_need_id:'n',supply_status:'open',shortage_lines:1,procurement_request_id:null};
  const order={id:'wo',organization_id:'org',status:'completed',closed_at:null};
  assert.equal(supplyNeedDisposition(need,order),'historical');
  assert.deepEqual(partitionSupplyNeeds([need],[order]).needs,[]);
  assert.match(route,/supplyNeedDisposition\(need, orderResult.data\)/);
  assert.match(handoff, /Conciliación de OT terminadas/);
  assert.match(handoff, /nunca habilitan una compra nueva/);
  assert.match(handoff, /Revisar OT/);
});
