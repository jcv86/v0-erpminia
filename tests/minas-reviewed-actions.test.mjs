import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const loaderUrl=new URL('../lib/geology/reviewed-role-actions.ts',import.meta.url);
const inboxUrl=new URL('../app/api/actions/inbox/route.ts',import.meta.url);
const uiUrl=new URL('../components/actions/actions-inbox.tsx',import.meta.url);

test('reviewed mine actions are cargo-scoped and read-only',async()=>{
  const source=await readFile(loaderUrl,'utf8');
  assert.match(source,/JEFE ING\. PLA MINA/);
  assert.match(source,/JEFE MINA DON JAIME/);
  assert.match(source,/JEFE MINA PEUMO/);
  assert.match(source,/organization_id',organizationId/);
  assert.doesNotMatch(source,/\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/);
});

test('mine deviations are suppressed while extraction evidence is stale',async()=>{
  const source=await readFile(loaderUrl,'utf8');
  assert.match(source,/const today=chileToday\(\)/);
  assert.match(source,/const extractionLag=daysBetween\(today,statsThrough\)/);
  assert.match(source,/if\(!stats\.data\|\|extractionLag===null\|\|extractionLag>7\) return \[\]/);
  assert.match(source,/No inferir una causa geológica sin respaldo/);
});

test('planning lead receives only evidence-backed freshness, plan and immediate geology work',async()=>{
  const source=await readFile(loaderUrl,'utf8');
  assert.match(source,/geology:source_freshness:extraction/);
  assert.match(source,/geology:current_plan:missing/);
  assert.match(source,/production_geology_immediate_tasks_2026_v1/);
  assert.match(source,/\.limit\(100\)/);
  assert.match(source,/No reutilizar un plan histórico como vigente/);
  assert.match(source,/status:'proposed'/);
});

test('personal work inbox merges geology reviewed tasks and routes them to source-owned screens',async()=>{
  const source=await readFile(inboxUrl,'utf8');
  assert.match(source,/loadGeologyReviewedRoleTasks/);
  assert.match(source,/\.\.\.geologyReviewedTasks/);
  assert.match(source,/geology.*source_freshness/s);
  assert.match(source,/\/dashboard\/produccion\/actualizar-fuentes\/extraccion/);
  assert.match(source,/\/dashboard\/produccion\/geologia\?tab=holes&hole=/);
  assert.match(source,/\/dashboard\/produccion\/inteligencia/);
});

test('geology source failure cannot render false all-clear in Mi trabajo',async()=>{
  const api=await readFile(inboxUrl,'utf8');
  const ui=await readFile(uiUrl,'utf8');
  assert.match(api,/coverageWarnings: geologyTaskSourceError/);
  assert.match(ui,/Cobertura parcial/);
  assert.match(ui,/no representa un “todo al día”/);
  assert.match(ui,/tasks\.length === 0 && hasCoverageWarnings \? null/);
});


test('planning assistant receives planning inbox but not mine-head deviation ownership',async()=>{
  const source=await readFile(loaderUrl,'utf8');
  const branch=source.split("if(planningCargos.has(cargo))")[1]?.split('// Mine-head deviation tasks')[0]||'';
  assert.match(source,/ASISTENTE INGENIERIA Y PLANIFICACION MINAS/);
  assert.match(branch,/production_geology_immediate_tasks_2026_v1/);
  assert.match(branch,/geology:source_freshness:extraction/);
  assert.match(branch,/geology:current_plan:missing/);
  assert.match(source,/if\(!stats\.data\|\|extractionLag===null\|\|extractionLag>7\) return \[\]/);
});
