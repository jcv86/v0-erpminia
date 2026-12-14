import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const files = {
  compras: await readFile(new URL('../app/dashboard/compras/page.tsx', import.meta.url), 'utf8'),
  finanzas: await readFile(new URL('../app/dashboard/finanzas/page.tsx', import.meta.url), 'utf8'),
  sostenibilidad: await readFile(new URL('../app/dashboard/sostenibilidad/page.tsx', import.meta.url), 'utf8'),
  rrhh: await readFile(new URL('../app/dashboard/rrhh/page.tsx', import.meta.url), 'utf8'),
  mantenimiento: await readFile(new URL('../components/dashboard/maintenance-home.tsx', import.meta.url), 'utf8'),
  produccion: await readFile(new URL('../components/dashboard/produccion-dashboard.tsx', import.meta.url), 'utf8'),
};

test('module homes keep advanced tools behind progressive disclosure', () => {
  assert.match(files.compras, /Fuentes y conciliación/);
  assert.match(files.compras, /Más herramientas/);
  assert.match(files.finanzas, /Evidencia y controles avanzados/);
  assert.match(files.sostenibilidad, /Más herramientas/);
  assert.match(files.mantenimiento, /Más control operativo/);
  assert.match(files.produccion, /Fuentes y novedades operacionales/);
});

test('module homes avoid redundant top-level shortcuts', () => {
  assert.doesNotMatch(files.compras, /Calendario del área →/);
  assert.doesNotMatch(files.rrhh, /Calendario del área →/);
  assert.doesNotMatch(files.mantenimiento, /Esta semana', summary/);
  assert.doesNotMatch(files.mantenimiento, /Aprender', summary/);
});

test('primary summaries stay compact', () => {
  assert.match(files.sostenibilidad, /sm:grid-cols-3/);
  assert.doesNotMatch(files.rrhh, /sm:grid-cols-4/);
  assert.match(files.finanzas, /sm:grid-cols-3/);
});

test('area navigation keeps secondary destinations under More menus', async () => {
  const [maintenanceLayout, purchasesLayout, productionLayout, financeLayout, sustainabilityLayout, legalLayout] = await Promise.all([
    readFile(new URL('../app/dashboard/mantenimiento/layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/dashboard/compras/layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/dashboard/produccion/layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/dashboard/finanzas/layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/dashboard/sostenibilidad/layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/dashboard/legal/layout.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(maintenanceLayout, /Más opciones de Mantenimiento/);
  assert.match(purchasesLayout, /Más opciones de Compras/);
  assert.match(productionLayout, /aria-label="Control técnico de Producción"/);
  assert.match(financeLayout, /Más opciones de Finanzas/);
  assert.match(sustainabilityLayout, /aria-label="Soporte de Sostenibilidad y HSE"/);
  assert.match(maintenanceLayout, /DropdownMenuContent/);
  assert.match(purchasesLayout, /DropdownMenuContent/);
  assert.match(productionLayout, /DropdownMenuContent/);
  assert.match(sustainabilityLayout, /DropdownMenuContent/);
  assert.match(legalLayout, /Más áreas/);
  assert.ok(legalLayout.includes('{secondary.map(link)}'));
});

test('legal keeps key work on the primary navigation', async () => {
  const legalLayout = await readFile(new URL('../app/dashboard/legal/layout.tsx', import.meta.url), 'utf8');
  const primaryMatch = legalLayout.match(/const primary = \[([\s\S]*?)\];/);
  assert.ok(primaryMatch);
  assert.match(primaryMatch[1], /Hoy/);
  assert.match(primaryMatch[1], /Proveedores/);
  assert.doesNotMatch(primaryMatch[1], /Pagos y facturas/);
  assert.doesNotMatch(primaryMatch[1], /Transportistas/);
  assert.match(legalLayout, /label: 'Contratos y pagos'/);
  assert.match(legalLayout, /label: 'Pendientes'/);
  assert.ok(legalLayout.includes('{secondary.map(link)}'));
});
