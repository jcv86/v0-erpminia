import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBodegaAssistantDomain, requestsLaudusReference, isMovementBookOverviewQuestion, readMotilMovementBook, formatMotilMovementBook } from '../lib/intelligence/motil-movement-book-evidence.mjs';

function fixture({ warehouse = { id: 'warehouse-a' }, errorTable = '', missingCount = false, pilot = [], posted = [], pending = [] } = {}) {
  const calls = [];
  const supabase = { from(table) {
    const call = { table, filters: [] }; calls.push(call);
    const q = { select(columns, options) { call.columns = columns; call.options = options; return q; }, eq(key, value) { call.filters.push([key, value]); return q; }, order(key) { call.order = key; return q; }, limit(size) { call.limit = size; return q; }, maybeSingle() { return Promise.resolve({ data: warehouse, error: null }); }, then(resolve) {
      const data = table === 'bodega_motil_pilot_stock_v1' ? pilot : call.filters.some(([key, value]) => key === 'posting_state' && value === 'posted') ? posted : pending;
      return Promise.resolve({ data, count: missingCount ? null : data.length, error: table === errorTable ? { message: 'synthetic error' } : null }).then(resolve);
    } };
    return q;
  } };
  return { context: { organizationId: 'tenant-a', supabase }, calls };
}

test('Bodega home routes to its authorized inventory assistant without hijacking other modules', () => {
  assert.equal(resolveBodegaAssistantDomain('JEFE BODEGA', '/dashboard', 'executive'), 'inventory');
  assert.equal(resolveBodegaAssistantDomain(' jefe bodega ', '/dashboard/', 'executive'), 'inventory');
  assert.equal(resolveBodegaAssistantDomain('JEFE BODEGA', '/dashboard/compras', 'procurement'), 'procurement');
  assert.equal(resolveBodegaAssistantDomain('GERENTE DE OPERACIONES', '/dashboard', 'executive'), 'executive');
});

test('explicit overview prompts use MOTIL and Laudus requires an explicit reference', () => {
  for (const question of ['¿Cuál es el estado del piloto de Bodega?', '¿Qué materiales tienen saldo disponible en el piloto?', '¿Qué movimientos requieren conciliación?']) assert.equal(isMovementBookOverviewQuestion(question), true);
  assert.equal(isMovementBookOverviewQuestion('Compara el stock de SKU 123 con Laudus'), false);
  assert.equal(requestsLaudusReference('Compara con Laudus'), true);
  assert.equal(requestsLaudusReference('¿Qué saldo tengo?'), false);
});

test('all movement queries use the same organization and Central warehouse, with bounded exact counts', async () => {
  const { context, calls } = fixture(); const result = await readMotilMovementBook(context);
  assert.equal(result.status, 'available'); assert.equal(calls.length, 4);
  assert.deepEqual(calls[0].filters, [['organization_id', 'tenant-a'], ['code', '002']]);
  for (const call of calls.slice(1)) { assert.ok(call.filters.some(([k,v]) => k === 'organization_id' && v === 'tenant-a')); assert.ok(call.filters.some(([k,v]) => k === 'warehouse_id' && v === 'warehouse-a')); assert.equal(call.options.count, 'exact'); assert.ok(call.limit <= 15); }
  assert.ok(calls[2].filters.some(([k,v]) => k === 'posting_state' && v === 'posted'));
  assert.ok(calls[3].filters.some(([k,v]) => k === 'posting_state' && v === 'pending_stock_reconciliation'));
  assert.equal(result.pilotCount, 0); assert.match(formatMotilMovementBook(result), /no significa que la existencia física sea cero/i);
});

test('missing warehouse, failed query or unknown count never becomes zero or Laudus stock', async () => {
  for (const config of [{ warehouse: null }, { errorTable: 'bodega_motil_pilot_stock_v1' }, { missingCount: true }]) {
    const { context } = fixture(config); const result = await readMotilMovementBook(context);
    assert.notEqual(result.status, 'available'); assert.equal(result.pilotCount, null); assert.match(formatMotilMovementBook(result), /Laudus/);
  }
  const missing = await readMotilMovementBook({}); assert.equal(missing.status, 'unavailable');
});

test('published decimal balance and pending physical delivery remain separate', async () => {
  const pilot = [{ product_code: 'TEST', product_name: 'Material sintético', quantity_available: '1.25', quantity_on_hand: '1.50', quantity_reserved: '0.25', unit_of_measure: 'kg' }];
  const pending = [{ product_code: 'TEST', product_name: 'Material sintético', physical_quantity: '0.25', unit_of_measure: 'kg', quantity_delta: '0', posting_state: 'pending_stock_reconciliation' }];
  const { context } = fixture({ pilot, pending }); const answer = formatMotilMovementBook(await readMotilMovementBook(context));
  assert.match(answer, /disponible 1\.25 kg/); assert.match(answer, /Pendientes de conciliación: 1/); assert.match(answer, /no implica descuento de stock/); assert.match(answer, /Laudus es referencia externa/);
});
