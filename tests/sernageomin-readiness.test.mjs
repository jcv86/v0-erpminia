import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const apiUrl = new URL('../app/api/produccion/sernageomin-readiness/route.ts', import.meta.url);
const componentUrl = new URL('../components/production/sernageomin-readiness.tsx', import.meta.url);
const pageUrl = new URL('../app/dashboard/produccion/inteligencia/page.tsx', import.meta.url);

test('SERNAGEOMIN readiness is read-only, tenant-scoped and explicit about classification limits', async () => {
  const api = await readFile(apiUrl, 'utf8');
  assert.match(api, /requireModuleAccess\(request,MODULE_KEYS\.PROD_OPERACIONES\)/);
  assert.match(api, /getOrganizationContext\(request\)/);
  assert.match(api, /\.eq\('organization_id',context\.organizationId\)/);
  assert.match(api, /unverified_capacity/);
  assert.match(api, /no sustituye la capacidad autorizada por SERNAGEOMIN/);
  assert.doesNotMatch(api, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/);
});

test('SERNAGEOMIN readiness covers the major evidence families without claiming certification', async () => {
  const [api, component] = await Promise.all([readFile(apiUrl, 'utf8'), readFile(componentUrl, 'utf8')]);
  for (const label of [
    'Método de explotación y plan minero',
    'Geología, topografía y caracterización del yacimiento',
    'Ventilación de mina subterránea',
    'Estadísticas SIMIN y accidentabilidad',
    'Explosivos y polvorines',
    'Seguridad, procedimientos y fiscalización',
    'Plan de cierre',
  ]) assert.ok(api.includes(label), `missing ${label}`);
  assert.match(component, /No certifica cumplimiento/);
  assert.match(component, /capacidad autorizada por faena/);
});

test('Mina intelligence page exposes SERNAGEOMIN readiness after operational intelligence', async () => {
  const page = await readFile(pageUrl, 'utf8');
  const mine = page.indexOf('<MineSectorIntelligence />');
  const readiness = page.indexOf('<SernageominReadiness />');
  assert.ok(mine >= 0);
  assert.ok(readiness > mine);
});