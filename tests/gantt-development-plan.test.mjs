import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { developmentTasksForUnit, ganttDevelopmentPlan } from '../lib/gerencia/gantt-development-plan.mjs';

const units = ['mantenimiento', 'bodega', 'minas', 'compras', 'planta', 'finanzas', 'laboratorio', 'geologia', 'despacho', 'hse', 'rrhh', 'legal', 'ingenieria', 'gerencia'];

test('every original department has a sourced, testable programming plan', () => {
  assert.equal(ganttDevelopmentPlan.length, 31);
  assert.deepEqual([...new Set(ganttDevelopmentPlan.map(task => task.unit))].sort(), [...units].sort());
  for (const unit of units) {
    assert.ok(developmentTasksForUnit(unit).length >= 2, unit);
  }
  for (const task of ganttDevelopmentPlan) {
    assert.match(task.key, /^[A-Z]{2,4}-\d{2}$/);
    assert.match(task.priority, /^P[0-3]$/);
    assert.ok(task.source && task.criterion && task.title);
    assert.ok(['metadata', 'por_confirmar'].includes(task.sourceState));
  }
});

test('dependencies are unique, exist and never form a cycle', () => {
  const byKey = new Map(ganttDevelopmentPlan.map(task => [task.key, task]));
  assert.equal(byKey.size, ganttDevelopmentPlan.length);
  const visited = new Set();
  const active = new Set();
  function visit(key) {
    assert.ok(byKey.has(key), `Unknown dependency ${key}`);
    assert.ok(!active.has(key), `Dependency cycle at ${key}`);
    if (visited.has(key)) return;
    active.add(key);
    for (const dependency of byKey.get(key).dependsOn) visit(dependency);
    active.delete(key);
    visited.add(key);
  }
  for (const task of ganttDevelopmentPlan) visit(task.key);
});

test('the Gantt displays proposals separately from accepted Minas milestones', async () => {
  const page = await readFile(new URL('../app/dashboard/gerencia/avance-gantt/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /developmentTasksForUnit\(unit\.key\)/);
  assert.match(page, /Plan de programación · \{unit\.name\}/);
  assert.match(page, /no acredita avance, aceptación ni autoriza al worker autónomo/);
  assert.match(page, /reviewableUnitKeys\.includes\(unit\.key\)/);
});
