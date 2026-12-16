import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routePath = new URL('../app/api/integrations/laudus/inventory-reconciliation-review/route.ts', import.meta.url);
const uiPath = new URL('../components/integrations/laudus-inventory-reconciliation-queue.tsx', import.meta.url);

test('Bodega review enriches Laudus stock cases from public MOTIL evidence', async () => {
  const route = await readFile(routePath, 'utf8');
  assert.match(route, /canonical_inventory_current/);
  assert.match(route, /product_procurement_status/);
  assert.match(route, /motilSnapshot/);
  assert.match(route, /procurement:/);
  assert.doesNotMatch(route, /schema\('canonical'\)/);
});

test('Bodega review exposes context without changing the decision policy', async () => {
  const ui = await readFile(uiPath, 'utf8');
  const route = await readFile(routePath, 'utf8');
  assert.match(ui, /Ver respaldo del material/);
  assert.match(ui, /Último saldo MOTIL/);
  assert.match(ui, /Historial de compras/);
  assert.match(ui, /La decisión queda registrada y no cambia stock automáticamente/);
  assert.match(ui, /Aceptar evidencia/);
  assert.match(ui, /Rechazar evidencia/);
  assert.match(ui, /reason\.trim\(\)\.length<5/);
  assert.match(ui, /!data\?\.canDecide/);
  assert.match(route, /autoWrite: false/);
  assert.match(route, /\.eq\('status', 'open'\)\s*\.select\('id'\)\.maybeSingle\(\)/);
  assert.match(route, /if \(!updated\).*status: 409/);
  assert.doesNotMatch(route, /\.from\('warehouse_stock'\)\s*\.update/);
});
