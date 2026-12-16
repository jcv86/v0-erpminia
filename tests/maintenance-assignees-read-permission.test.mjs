import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const api = await readFile(new URL('../app/api/maintenance/assignees/route.ts', import.meta.url), 'utf8');
const workshopScope = await readFile(new URL('../lib/maintenance/workshop-site-scope.ts', import.meta.url), 'utf8');
const workOrder = await readFile(new URL('../app/api/maintenance/work-orders/[id]/route.ts', import.meta.url), 'utf8');
const timer = await readFile(new URL('../app/api/maintenance/work-orders/[id]/timer/route.ts', import.meta.url), 'utf8');

test('maintenance assignee lookup requires operational read access before querying people', () => {
  assert.match(api, /MODULE_KEYS, requireModuleAccess/);
  assert.match(api, /requireModuleAccess\(request, MODULE_KEYS\.MANT_OPERACIONES\)/);
  assert.match(api, /if \(!access\.authorized\) return access\.response/);
  assert.match(api, /from\('people'\)/);
  assert.match(api, /getOrganizationContext\(request\)/);
});

test('assignee lookup is scoped for workshop heads without inventing mine labels', () => {
  assert.match(api, /filterAssigneesForWorkshop/);
  assert.match(api, /resolveWorkshopHeadScope/);
  assert.match(workOrder, /filterAssigneesForWorkshop/);
  assert.match(workshopScope, /workshopHeadCanAccessAssignee/);
  assert.match(workshopScope, /if \(!scope\.personId\) return false/);
  assert.match(workshopScope, /return !assigneeSite \|\| assigneeSite === scope\.site/);
});

test('timer GET keeps module readers and assigned executors readable while preserving edit authority', () => {
  assert.match(timer, /const canReadModule = accessLevel === 'ED' \|\| accessLevel === 'LEC'/);
  assert.match(timer, /if \(!canReadModule && !assignedExecution\.ok\)/);
  assert.match(timer, /canEdit: Boolean\(workOrder\.created_by\) && \(assignedExecution\.ok \|\| \(accessLevel === 'ED' && context\.role !== 'tecnico'\)\)/);
  assert.match(timer, /total_timer_seconds/);
});
