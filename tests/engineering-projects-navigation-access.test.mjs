import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sidebar = await readFile(new URL('../components/layout/sidebar.tsx', import.meta.url), 'utf8');
const home = await readFile(new URL('../components/dashboard/dashboard-home.tsx', import.meta.url), 'utf8');
const api = await readFile(new URL('../app/api/intelligence/engineering-assistant/route.ts', import.meta.url), 'utf8');
const auth = await readFile(new URL('../app/api/auth/login/route.ts', import.meta.url), 'utf8');

test('projects navigation requires canonical module-access cargo and read capability', () => {
  assert.match(sidebar, /!privileged && item.href==='\/dashboard\/ingenieria\/proyectos' && cargoName!=='JEFE INGENIERIA Y PROYECTOS'/);
  assert.match(sidebar, /moduleKey: 'prod_topografia'/);
  assert.match(sidebar, /href: '\/dashboard\/ingenieria\/proyectos'/);
  assert.match(sidebar, /canView\(item.moduleKey\)/);
  assert.match(sidebar, /Ingeniería y Proyectos/);
});
test('projects leadership home does not claim mine planning as its identity', () => {
  assert.match(home, /isProjectsRole \? 'Ingeniería y Proyectos' : 'Planificación minera'/);
  assert.match(home, /inventario y las aprobaciones todavía requieren validación/);
});
test('verified Supabase password login requires exact profile identity before session', () => {
  assert.match(auth, /auth\.signInWithPassword\(\{ email, password \}\)/);
  assert.match(auth, /identityLink\.profile_id === profile\.id/);
  assert.match(auth, /authData\.user\.email_confirmed_at/);
  assert.match(auth, /signCustomSession/);
});
test('engineering assistant preserves read-only restrictions for projects leadership', () => {
  assert.match(api, /if \(cargoError \|\| !cargo\?\.name \|\| !ENGINEERING_CARGOS\.has\(normalizeCargo\(cargo\.name\)\)\) return \{/);
  assert.match(api, /getModuleAccessLevel\(context\.userId, context\.role, MODULE_KEYS\.PROD_TOPOGRAFIA\)/);
  assert.match(api, /operationalMutationExecuted: false/);
  assert.doesNotMatch(api, /\.(insert|update|upsert|delete|rpc)\(/);
});


test('verified administrators see Engineering and Administration independent of cargo', () => {
  assert.match(sidebar, /const privileged=isAdmin;/);
  assert.match(sidebar, /if\(!privileged && item.href==='\/dashboard\/ingenieria\/proyectos'/);
  // Administration remains accessible, but is collapsed until selected.
  assert.match(sidebar, /\{main:true,areas:false,admin:false,help:false\}/);
  assert.match(sidebar, /href: '\/dashboard\/admin\/roles'.*group: 'admin'.*roles: \['superadmin','admin'\]/);
  assert.match(sidebar, /href: '\/dashboard\/admin\/users'.*group: 'admin'.*roles: \['superadmin','admin'\]/);
  assert.match(sidebar, /if\(activeGroup\)setExpandedGroups/);
  assert.match(sidebar, /aria-expanded=\{expanded\}/);
  assert.match(sidebar, /setExpandedGroups\(\(current\)=>\(\{\.\.\.current,\[group\]:!expanded\}\)\)/);
  assert.match(sidebar, /if\(!role\|\|!ready\)return\[\]/);
  assert.match(sidebar, /if\(enforced&&item.moduleKey\)/);
});
