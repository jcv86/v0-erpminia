import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/migrations/20261130113000_motil_central_inventory_movement_book_v1.sql', 'utf8');
const route = readFileSync('app/api/bodega/movement-book/route.ts', 'utf8');
const page = readFileSync('app/dashboard/bodega/movimientos/page.tsx', 'utf8');

test('MOTIL central movement book is append-only, service-only and unit-aware', () => {
  assert.match(migration, /create table if not exists public\.bodega_motil_movement_book_v1/);
  assert.match(migration, /movement_kind text not null check \(movement_kind in \('opening','receipt','delivery','adjustment','other'\)\)/);
  assert.match(migration, /quantity_delta numeric\(20,6\) not null/);
  assert.match(migration, /book_sequence bigint generated always as identity unique not null/);
  assert.match(migration, /order by b\.book_sequence rows between unbounded preceding and current row/);
  assert.match(migration, /pending_stock_reconciliation/);
  assert.match(migration, /physical_quantity numeric\(20,6\) not null/);
  assert.match(migration, /before update or delete on public\.bodega_motil_movement_book_v1/);
  assert.match(migration, /revoke all on public\.bodega_motil_movement_book_v1 from public,anon,authenticated,service_role/);
  assert.match(migration, /grant select on public\.bodega_motil_movement_book_v1 to service_role/);
  assert.match(migration, /unsupported_movement_type_for_central/);
});

test('only reviewed physical counts can open or adjust the 15-product Central pilot', () => {
  assert.match(migration, /decision<>'approved_for_opening'/);
  assert.match(migration, /counted_by=v_review\.reviewed_by/);
  assert.match(migration, />= 15 then\s+raise exception 'pilot_material_limit_reached'/);
  assert.match(migration, /opening_requires_new_zero_position/);
  assert.match(migration, /adjustment_requires_new_count/);
  assert.match(migration, /adjustment_below_reserved_stock/);
  assert.match(migration, /warehouse_voucher_capture_bodega_motil_pending_delivery_v1/);
  assert.doesNotMatch(migration, /min\(id\)/i);
  assert.doesNotMatch(migration, /v_stock_rows_placeholder|canonical_products_placeholder/);
});

test('movement-book API scopes by organization and posts through the atomic server RPC', () => {
  assert.match(route, /getOrganizationContext/);
  assert.match(route, /access\.organizationId !== context\.organizationId/);
  assert.match(route, /bodega_stock_verifier_assignments/);
  assert.match(route, /rpc\('motil_bodega_movement_command_v1'/);
  assert.match(route, /range\(page \* pageSize/);
  assert.match(route, /hasMore: \(entries \|\| \[\]\)\.length > pageSize/);
  assert.doesNotMatch(route, /\.from\('warehouse_stock'\)\.update/);
});

test('movement-book UI exposes opening, receipt, adjustment and exact pilot balances', () => {
  for (const phrase of ['Apertura de saldo', 'Recepción', 'Ajuste desde un conteo', 'Laudus no modifica estos saldos', 'Aplicar ajuste verificado', '10–15 materiales reales', 'Entrega pendiente', 'Sin impacto en saldo']) {
    assert.ok(page.includes(phrase), `missing UI label: ${phrase}`);
  }
  assert.match(page, /approvedCounts\.filter/);
  assert.match(page, /data\.pilotCount >= data\.pilotLimit/);
});
