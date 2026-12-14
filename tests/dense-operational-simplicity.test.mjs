import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('dense operational screens use progressive disclosure without removing primary actions', async () => {
  const [payments, preventive, training, epp, legal, production, suppliers] = await Promise.all([
    read('app/dashboard/finanzas/pagos/page.tsx'),
    read('app/dashboard/mantenimiento/preventivo-horas/page.tsx'),
    read('app/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones/page.tsx'),
    read('app/dashboard/sostenibilidad/prevencion-riesgos/epp/page.tsx'),
    read('app/dashboard/legal/avances-pagos/page.tsx'),
    read('app/dashboard/produccion/ingreso-datos/page.tsx'),
    read('app/dashboard/compras/proveedores-360/page.tsx'),
  ]);

  assert.match(payments, /Siguiente acción/);
  assert.match(payments, /Detalle financiero y conciliación/);

  assert.match(preventive, /Pautas horarias/);
  assert.match(preventive, /Historial y validación de pautas/);
  assert.doesNotMatch(preventive, /xl:grid-cols-4/);

  assert.match(training, /Nueva capacitación/);
  assert.match(training, /Importar o usar plantilla/);
  assert.match(training, /md:grid-cols-3/);

  assert.match(epp, /Nuevo EPP/);
  assert.match(epp, /Importar y catálogo inactivo/);
  assert.match(epp, /Referencia minera/);
  assert.match(epp, /Trazabilidad real/);

  assert.match(legal, /Estados de pago candidatos/);
  assert.match(legal, /Evidencia y detalle contractual/);
  assert.match(legal, /sm:grid-cols-3/);

  assert.match(production, /Ingreso manual TM 2026/);
  assert.match(production, /Importar Excel TM 2026/);
  assert.match(production, /Ver cálculo automático/);

  assert.match(suppliers, /Proveedor 360°/);
  assert.match(suppliers, /Finanzas y desempeño/);
  assert.match(suppliers, /Historial y evidencia/);
  assert.match(suppliers, /sm:grid-cols-3/);
});

test('dense screen simplification preserves key authority language', async () => {
  const [payments, preventive, legal, production, suppliers] = await Promise.all([
    read('app/dashboard/finanzas/pagos/page.tsx'),
    read('app/dashboard/mantenimiento/preventivo-horas/page.tsx'),
    read('app/dashboard/legal/avances-pagos/page.tsx'),
    read('app/dashboard/produccion/ingreso-datos/page.tsx'),
    read('app/dashboard/compras/proveedores-360/page.tsx'),
  ]);

  assert.match(payments, /Firmar no ejecuta la transferencia/);
  assert.match(payments, /MOTIL no modifica los registros contables de origen/);
  assert.match(preventive, /MOTIL no las fusiona automáticamente/);
  assert.match(legal, /Legal conserva la decisión/);
  assert.match(production, /Motil conserva el dato observado/);
  assert.match(suppliers, /fuente financiera conserva la autoridad contable/i);
});
