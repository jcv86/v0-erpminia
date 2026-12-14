import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const pageUrl = new URL('../app/dashboard/produccion/inteligencia/page.tsx', import.meta.url);
const layoutUrl = new URL('../app/dashboard/produccion/layout.tsx', import.meta.url);

test('daily closure precedes Mine Sector, which opens before transversal analysis', async () => {
  const [page, layout] = await Promise.all([
    readFile(pageUrl, 'utf8'),
    readFile(layoutUrl, 'utf8'),
  ]);

  assert.match(layout, /label: 'Producción diaria'.*step: 2/);
  assert.match(layout, /label: 'Mina \/ Sector'.*step: 3/);
  const mineSectorIndex = page.indexOf('<MineSectorIntelligence />');
  const detailsIndex = page.indexOf('<details');
  assert.ok(mineSectorIndex >= 0, 'Mine Sector workspace must exist');
  assert.ok(detailsIndex > mineSectorIndex, 'transversal analysis must follow Mine Sector');
  assert.match(page, /Análisis complementario/);
  assert.match(page, /No forman parte de la lectura primaria Mina \/ Sector/);
  assert.doesNotMatch(page, /<details[^>]*open/);
});

test('transversal production analysis remains available without becoming the primary Mine Sector screen', async () => {
  const page = await readFile(pageUrl, 'utf8');

  for (const component of [
    'ProductionConfidencePanel',
    'ProductionForecastPanel',
    'ProductionTrendIntelligence',
    'DrillingEquipmentTrend',
  ]) {
    assert.match(page, new RegExp(`<${component} \\/>`));
  }
});


test('mine intelligence rejects historical active plans outside the operational cutoff', async () => {
  const [api, component] = await Promise.all([
    readFile(new URL('../app/api/produccion/inteligencia/route.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/production/mine-sector-intelligence.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(api, /taggedPlans\.filter\(p=>p\.period_start<=dataThrough&&p\.period_end>=dataThrough\)/);
  assert.match(api, /matchingPlans\.length===1\?matchingPlans\[0\]:null/);
  assert.match(api, /activePlan\?\(planLines\.data\|\|\[\]\)\.filter\(l=>l\.plan_id===activePlan\.id\):\[\]/);
  assert.match(api, /status:activePlan\?'current':'no_current_plan'/);
  assert.match(api, /no se reutilizan líneas sectoriales de un plan histórico marcado active/);
  assert.match(component, /Baseline de fuentes de Minas/);
  assert.match(component, /Plan mensual vigente/);
  assert.match(component, /Último marcado active/);
});


test('mine decisions expose freshness, real deviation and a prioritized exception queue', async () => {
  const [api, component] = await Promise.all([
    readFile(new URL('../app/api/produccion/inteligencia/route.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/production/mine-sector-intelligence.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(api, /freshness:\{asOf:asOfToday,operationalCutoff:dataThrough/);
  assert.match(api, /gapTons:comparison\.gap/);
  assert.match(api, /const comparison=compareReportedExtraction\(/);
  assert.match(api, /item\.comparable=Boolean\(actual\?\.unit&&actual\.unit===expected\?\.unit\)/);
  assert.match(api, /item\.actualTons=actual\?\.amount\?\?null/);
  assert.match(component, /No existe plan mensual vigente/);
  assert.match(component, /fuente atrasada/);
  assert.match(component, /Déficit/);
  assert.match(component, /P\{index\+1\}/);
  assert.match(component, /Actualizar .* antes de usarlo como evidencia actual/);
  assert.match(api, /ageDays:daysBetween\(asOfToday,statsThrough\)/);
  assert.match(component, /extraction\.ageDays/);
});


test('mine exceptions expose accountable owner, hold state and source-based closure', async () => {
  const component = await readFile(new URL('../components/production/mine-sector-intelligence.tsx', import.meta.url), 'utf8');
  assert.match(component, /owner:'JEFE ING\. PLA MINA'/);
  assert.match(component, /source\.key==='extraction'\?'JEFE ING\. PLA MINA':'Gerente de Operaciones'/);
  assert.match(component, /JEFE MINA DON JAIME/);
  assert.match(component, /JEFE MINA PEUMO/);
  assert.match(component, /status:'HOLD'/);
  assert.match(component, /Contrastar la referencia reportada con el programa autorizado/);
  assert.match(component, /Responsable:/);
  assert.match(component, /Estado:/);
  assert.match(component, /Cierre:/);
  assert.match(component, /Existe un plan cuyo período contiene el corte operacional/);
});
