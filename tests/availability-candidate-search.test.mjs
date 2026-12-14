import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { availabilityCandidateFilter, availabilityCandidateMatchFields, parseAvailabilityCandidateQuery, AVAILABILITY_CANDIDATE_LIMIT } from '../lib/maintenance/availability-candidate-search.mjs';

test('accepts names, codes and plates, preserves accents and normalizes spacing', () => {
  for (const [raw, expected] of [['  Camión  12  ', 'Camión 12'], ['DJ-001', 'DJ-001'], ['ABCD12', 'ABCD12'], ['Ra\u0069\u0301z', 'Raíz']]) {
    assert.equal(parseAvailabilityCandidateQuery(raw), expected);
  }
});

test('rejects empty, excessive or filter-injection queries', () => {
  for (const raw of [null, '', 'a', '   ', '--', 'x'.repeat(81), 'x'.repeat(121), 'a,b', 'a(b)', 'a.b', 'a%b', 'a_b', 'a*b', 'a"b', 'a\\b', 'a:b', 'a/b']) {
    assert.equal(availabilityCandidateFilter(raw), null, String(raw));
  }
});

test('uses only fixed canonical columns and a bounded result', () => {
  assert.equal(availabilityCandidateFilter('DJ-001'), 'asset_code.ilike.%DJ-001%,name.ilike.%DJ-001%,license_plate.ilike.%DJ-001%');
  assert.equal(AVAILABILITY_CANDIDATE_LIMIT, 20);
});

test('route is read-only, organization-scoped and guarded before querying', async () => {
  const route = await readFile(new URL('../app/api/maintenance/availability/review/candidates/route.ts', import.meta.url), 'utf8');
  const query = route.indexOf(".from('canonical_assets_current')");
  assert.ok(query > route.indexOf('if (!access.authorized) return access.response'));
  assert.ok(query > route.indexOf('if (!context.ok) return context.response'));
  assert.ok(query > route.indexOf('access.organizationId !== context.organizationId'));
  assert.match(route, /\.eq\('organization_id', context\.organizationId\)/);
  assert.match(route, /\.eq\('is_active', true\)/);
  assert.match(route, /\.limit\(AVAILABILITY_CANDIDATE_LIMIT \+ 1\)/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)|\.(insert|update|upsert|delete|rpc)\(/);
});

test('picker only submits an explicit versioned decision with server capability', async () => {
  const picker = await readFile(new URL('../components/maintenance/availability-candidate-picker.tsx', import.meta.url), 'utf8');
  const review = await readFile(new URL('../app/api/maintenance/availability/review/route.ts', import.meta.url), 'utf8');
  assert.match(picker, /canConfirmIdentity = false/);
  assert.match(picker, /const canConfirm = canConfirmIdentity && !!target/);
  assert.match(picker, /reason\.trim\(\)\.length >= 10/);
  assert.match(picker, /if \(!canSubmit \|\| !target \|\| busy\.current\) return/);
  assert.match(picker, /disabled=\{!canSubmit\} onClick=\{\(\) => void confirm\(\)\}/);
  assert.match(picker, /pending\.current\?\.key === key/);
  assert.match(picker, /response\.status === 409/);
  assert.match(picker, /setSelected\(''\)/);
  assert.match(review, /access\.canWrite && hasMaintenanceWriteRole\(context\.role\)/);
  assert.match(review, /MOTIL_AVAILABILITY_RECONCILIATION_ENABLED === 'true'/);
});

// Exercise the actual GET handler with mocked module/organization guards and a
// fluent PostgREST client. No production credentials, data, or mutations.
async function routeHarness({ authorized = true, contextOk = true, accessOrg = 'org-a', contextOrg = 'org-a', rows = [], dbError = null } = {}) {
  const { createRequire } = await import('node:module');
  const { runInNewContext } = await import('node:vm');
  const require = createRequire(import.meta.url);
  const ts = require('typescript');
  const code = await readFile(new URL('../app/api/maintenance/availability/review/candidates/route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const response = (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers ?? {} });
  const chain = {};
  for (const method of ['from', 'select', 'eq', 'or', 'order']) chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  chain.limit = async (...args) => { calls.push(['limit', ...args]); return { data: rows, error: dbError }; };
  const exports = {};
  const modules = {
    'next/server': { NextResponse: { json: response } },
    '@/lib/api/module-access': { MODULE_KEYS: { MANT_OPERACIONES: 'mant_operaciones' }, requireModuleAccess: async () => ({ authorized, organizationId: accessOrg, response: response({}, { status: 403 }) }) },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: contextOk, organizationId: contextOrg, supabase: chain, response: response({}, { status: 401 }) }) },
    '@/lib/maintenance/availability-candidate-search.mjs': { AVAILABILITY_CANDIDATE_LIMIT, availabilityCandidateFilter, availabilityCandidateMatchFields },
  };
  runInNewContext(compiled, { exports, require: name => {
    if (!Object.hasOwn(modules, name)) throw new Error(`Unexpected module: ${name}`);
    return modules[name];
  } });
  return { calls, get: q => exports.GET({ nextUrl: { searchParams: new URLSearchParams({ q }) } }) };
}

test('GET denies unauthorized and missing-context requests without touching the master', async () => {
  for (const [options, status] of [[{ authorized: false }, 403], [{ contextOk: false }, 401], [{ accessOrg: 'org-b' }, 403]]) {
    const harness = await routeHarness(options);
    assert.equal((await harness.get('DJ-001')).status, status);
    assert.equal(harness.calls.length, 0);
  }
});

test('GET rejects unsafe input before querying the master', async () => {
  const harness = await routeHarness();
  assert.equal((await harness.get('a,b')).status, 400);
  assert.equal(harness.calls.length, 0);
});

test('GET filters active assets by authorized organization and caps results', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: String(i) }));
  const harness = await routeHarness({ rows });
  const result = await harness.get('DJ-001');
  assert.equal(result.status, 200);
  assert.equal(result.body.candidates.length, 20);
  assert.equal(result.body.truncated, true);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.ok(harness.calls.some(call => call[0] === 'eq' && call[1] === 'organization_id' && call[2] === 'org-a'));
  assert.ok(harness.calls.some(call => call[0] === 'eq' && call[1] === 'is_active' && call[2] === true));
  assert.ok(harness.calls.some(call => call[0] === 'limit' && call[1] === 21));
});

test('GET distinguishes a genuine empty result from unavailable evidence', async () => {
  const empty = await routeHarness();
  const emptyResult = await empty.get('DJ-001');
  assert.equal(emptyResult.status, 200);
  assert.equal(emptyResult.body.candidates.length, 0);
  assert.equal(emptyResult.body.truncated, false);
  const failed = await routeHarness({ dbError: { message: 'private detail' } });
  const failedResult = await failed.get('DJ-001');
  assert.equal(failedResult.status, 503);
  assert.doesNotMatch(JSON.stringify(failedResult.body), /private detail/);
});


test('worklist prioritizes one equipment review while retaining filters and evidence', async () => {
  const worklist = await readFile(new URL('../components/maintenance/availability-review-worklist.tsx', import.meta.url), 'utf8');
  const picker = await readFile(new URL('../components/maintenance/availability-candidate-picker.tsx', import.meta.url), 'utf8');
  const primary = worklist.slice(worklist.indexOf('aria-label="Filtros principales"'), worklist.indexOf('<details className="text-sm">'));
  assert.match(primary, /Equipo o archivo/);
  assert.match(primary, /Faena/);
  assert.doesNotMatch(primary, /Fecha de corte|Motivo/);
  assert.match(worklist, /Más filtros[\s\S]*Fecha de corte[\s\S]*Motivo/);
  assert.match(worklist, /<ul aria-label="Equipos y reportes por revisar"/);
  assert.doesNotMatch(worklist, /min-w-\[42rem\]|<table/);
  assert.match(worklist, /target=\{item.target\} canConfirmIdentity=\{data\?\.canConfirmIdentity === true\}/);
  assert.match(worklist, /evidence=\{evidence.length \? <EvidenceReferences/);
  assert.match(worklist, /Ver respaldo/);
  assert.match(worklist, /source.messageUrl/);
  assert.match(worklist, /Sin respaldo registrado/);
  assert.match(picker, /<details name="availability-equipment-review"/);
  assert.match(picker, /Revisar equipo/);
  assert.match(picker, /event.preventDefault\(\); void search\(\)/);
  assert.match(picker, /canConfirm && selected && !finished/);
  assert.ok(picker.indexOf('Respaldo del reporte') < picker.lastIndexOf('Confirmar identidad'));
});
