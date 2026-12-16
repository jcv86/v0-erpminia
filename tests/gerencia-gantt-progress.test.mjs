import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const modelUrl = new URL('../lib/gerencia/gantt-progress.ts', import.meta.url);
const pageUrl = new URL('../app/dashboard/gerencia/avance-gantt/page.tsx', import.meta.url);
const sidebarUrl = new URL('../components/layout/sidebar.tsx', import.meta.url);
const acceptanceRouteUrl = new URL('../app/api/gerencia/gantt-acceptance/route.ts', import.meta.url);
const portalConfigUrl = new URL('../lib/executive-portal-config.ts', import.meta.url);
const portalRouteUrl = new URL('../app/api/mi-portal/route.ts', import.meta.url);
const migrationUrl = new URL('../supabase/migrations/20261203111534_mine_gantt_reviewer_acceptance_history.sql', import.meta.url);

test('gantt progress is derived only from verified gates', async () => {
  const source = await readFile(modelUrl, 'utf8');
  assert.match(source, /filter\(\(gate\) => gate\.state === 'verified'\)\.length \* 20/);
  assert.match(source, /if \(!unit\.reviewedAt\) return null/);
  assert.doesNotMatch(source, /partial[^\n]*\*\s*\d+/i);
});
test('gantt dashboard keeps N\/D separate from zero and exposes evidence', async () => {
  const source = await readFile(pageUrl, 'utf8');
  assert.match(source, /sin revisión no se interpreta como 0%/);
  assert.match(source, /progress == null \? 'N\/D'/);
  assert.match(source, /Sin evidencia registrada todavía/);
  assert.match(source, /5 gates × 20%/);
});

test('gerencia can discover the gantt progress dashboard', async () => {
  const source = await readFile(sidebarUrl, 'utf8');
  assert.match(source, /\/dashboard\/gerencia\/avance-gantt/);
  assert.match(source, /roles: \['superadmin','admin','manager'\]/);
  assert.match(source, /label: 'Avance del Gantt'/);
});


test('gantt acceptance uses an explicit reviewer capability and only exposes Minas for that reviewer', async () => {
  const [api, migration] = await Promise.all([readFile(acceptanceRouteUrl, 'utf8'), readFile(migrationUrl, 'utf8')]);
  assert.match(api, /MODULE_KEYS\.GERENCIA_GANTT_ACCEPTANCE/);
  assert.match(api, /REVIEWABLE_UNIT_KEYS = \['minas'\]/);
  assert.match(api, /Se requiere el permiso específico de revisor Gantt/);
  assert.match(migration, /'gerencia_gantt_acceptance', 'ED'/);
  assert.match(migration, /where c\.name = 'JEFE ING\. PLA MINA'/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /append-only/i);
  assert.match(migration, /before update or delete/i);
});

test('Planificación Mina portal is bound to its cargo and points to canonical topography', async () => {
  const [config, portal] = await Promise.all([readFile(portalConfigUrl, 'utf8'), readFile(portalRouteUrl, 'utf8')]);
  assert.match(config, /title: 'Planificación Mina'/);
  assert.match(config, /allowedCargos: \['JEFE ING\. PLA MINA'\]/);
  assert.match(config, /path: '\/dashboard\/gerencia\/avance-gantt'/);
  assert.match(portal, /normalized === 'JEFE ING\. PLA MINA'\) response = await getTopography/);
  assert.match(portal, /actualAdvanceCanonical/);
  assert.match(portal, /avance planificado se conserva separado del avance real/);
});

test('Gantt page renders history and reviewer form only for server-granted review units', async () => {
  const [page, sidebar] = await Promise.all([readFile(pageUrl, 'utf8'), readFile(sidebarUrl, 'utf8')]);
  assert.match(page, /reviewableUnitKeys\.includes\(unit\.key\)/);
  assert.match(page, /Historial de revisiones/);
  assert.match(page, /Solicitar correcciones/);
  assert.match(sidebar, /canView\('gerencia_gantt_acceptance'\)/);
  assert.match(sidebar, /label: 'Planificación Mina'/);
});
