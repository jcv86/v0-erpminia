import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const mine360Url = new URL('../components/production/geologia-mine-360.tsx', import.meta.url);
const dashboardUrl = new URL('../components/production/geologia-dashboard.tsx', import.meta.url);

test('Mine 360 consolidates canonical production and geology without inventing regulatory facts', async () => {
  const source = await readFile(mine360Url, 'utf8');
  assert.match(source, /Consolida únicamente evidencia canónica La Patagua/);
  assert.match(source, /\/api\/produccion\/inteligencia/);
  assert.match(source, /No hay plan mensual vigente para el corte/);
  assert.match(source, /no se atribuyen a esta mina desde esta ficha mientras no exista un vínculo canónico explícito/);
  assert.match(source, /no infiere permisos, método autorizado, capacidad SERNAGEOMIN, RQD, recuperación ni surveys/);
  assert.doesNotMatch(source, /cumple|certificado|aprobado por SERNAGEOMIN/i);
});

test('Mine 360 keeps stale production evidence on HOLD', async () => {
  const source = await readFile(mine360Url, 'utf8');
  assert.match(source, /const stale=extractionAge!=null&&extractionAge>7/);
  assert.match(source, /HOLD hasta actualizar extracción canónica/);
});

test('Geology today workspace exposes Mine 360 before the evidence coverage table', async () => {
  const source = await readFile(dashboardUrl, 'utf8');
  const mine360 = source.indexOf('<GeologiaMine360');
  const overview = source.indexOf('<GeologiaMineEvidenceOverview');
  assert.ok(mine360 >= 0);
  assert.ok(overview > mine360);
});


test('Mine 360 exposes role ownership without inventing document owners', async () => {
  const source = await readFile(mine360Url, 'utf8');
  assert.match(source, /JEFE MINA DON JAIME/);
  assert.match(source, /JEFE MINA PEUMO/);
  assert.match(source, /JEFE ING\. PLA MINA/);
  assert.match(source, /responsable documental por validar/);
});
