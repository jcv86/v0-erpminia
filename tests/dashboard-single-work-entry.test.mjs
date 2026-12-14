import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const home = await readFile(new URL('../components/dashboard/dashboard-home.tsx', import.meta.url), 'utf8');

test('dashboard starts from one role-specific work inbox', () => {
  assert.match(home, /Mi trabajo/);
  assert.match(home, /\/dashboard\/acciones/);
  assert.match(home, /const tasks = \(inbox\.data\?\.tasks \|\| \[\]\)\.filter\(task => task\.responsibility === 'owner' \|\| task\.responsibility === 'escalation'\)\.slice\(0, 3\)/);
  assert.match(home, /resolveMode\(inbox\.data\?\.profile\?\.cargoName\)/);
});

test('supplemental KPIs and shortcuts are hidden until explicit expansion', () => {
  const areas=home.indexOf('Accesos de mi área');
  const indicators=home.indexOf('Ver más · Indicadores');
  assert.ok(areas>home.indexOf('tasks.map'));
  assert.ok(indicators>areas);
  const areaDetails=home.lastIndexOf('<details',areas);
  const indicatorDetails=home.lastIndexOf('<details',indicators);
  const areaEnd=home.indexOf('</details>',areas);
  const indicatorEnd=home.indexOf('</details>',indicators);
  assert.ok(areaDetails>0 && areaEnd<indicatorDetails);
  assert.ok(home.indexOf('config.shortcuts.map',areas)<areaEnd);
  assert.ok(home.indexOf('config.metrics.length > 0',indicators)<indicatorEnd);
  assert.ok(home.indexOf('HomeDecisionPriorities',indicators)<indicatorEnd);
  assert.doesNotMatch(home.slice(areaDetails,home.indexOf('>',areaDetails)),/\bopen(?:=|\s)/);
  assert.doesNotMatch(home.slice(indicatorDetails,home.indexOf('>',indicatorDetails)),/\bopen(?:=|\s)/);
  assert.match(home,/moreOpen && Boolean\(inbox\.data\)/);
});

test('missing role data remains an honest warning, not a zero count', () => {
  assert.match(home, /inboxUnavailable/);
  assert.match(home, /StatePanel tone="warning"/);
});
