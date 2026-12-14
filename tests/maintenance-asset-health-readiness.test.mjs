import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const conditionApi = await readFile(new URL('../app/api/maintenance/condition-intelligence/route.ts', import.meta.url), 'utf8');
const overview = await readFile(new URL('../components/maintenance/asset-360-overview.tsx', import.meta.url), 'utf8');
const readiness = await readFile(new URL('../components/maintenance/asset-health-readiness.tsx', import.meta.url), 'utf8');

test('asset condition intelligence supports deterministic single-asset scoping', () => {
  assert.match(conditionApi, /searchParams\.get\('assetId'\)/);
  assert.match(conditionApi, /row\.id === assetId/);
  assert.match(conditionApi, /row\.canonical_asset_id === assetId/);
});

test('asset health readiness is rendered inside the canonical 360 view', () => {
  assert.match(overview, /AssetHealthReadiness/);
  assert.match(overview, /coverageAvailable=\{coverageAvailableCount\}/);
  assert.match(overview, /planningAction=\{maintenancePriority\?\.recommended_action \|\| null\}/);
});

test('asset health readiness never presents failure probability or automatic diagnosis', () => {
  assert.match(readiness, /No estima probabilidad de falla/);
  assert.match(readiness, /No se infiere criticidad sin evidencia explícita/);
  assert.match(readiness, /la ejecución sigue bajo autoridad humana/);
  assert.match(readiness, /Evidencia insuficiente/);
});
