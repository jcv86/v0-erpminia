import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/migrations/20261130162000_motil_count_photo_evidence_v1.sql', 'utf8');
const api = readFileSync('app/api/bodega/motil-counts/route.ts', 'utf8');
const page = readFileSync('app/dashboard/bodega/conteo-motil/page.tsx', 'utf8');

test('Laudus quantities narrow the count queue as reference data, never become physical counts', () => {
  assert.match(api, /laudusOnly/);
  assert.match(api, /\.eq\('product_reconciliation_status', 'matched'\)\.gt\('laudus_stock', 0\)/);
  assert.match(api, /laudus_quantity: source\.laudus_stock/);
  assert.match(page, /Mostrar primero solo materiales con saldo en Laudus/);
  assert.match(page, /Laudus Central · Referencia/);
  assert.match(page, /Cantidad física observada/);
  assert.match(page, /Laudus no se copia al saldo de MOTIL/);
});

test('count photos are private, organization scoped, and retrievable only by assigned Bodega users', () => {
  assert.match(migration, /evidence_storage_path text/);
  assert.match(migration, /'motil-stock-count-evidence',[\s\S]*?false,[\s\S]*?4194304/);
  assert.match(migration, /with \(security_invoker = true\)/);
  assert.match(api, /EVIDENCE_BUCKET = 'motil-stock-count-evidence'/);
  assert.match(api, /evidencePhoto\.size > MAX_EVIDENCE_BYTES/);
  assert.match(api, /createSignedUrl\(row\.evidence_storage_path, 600\)/);
  assert.match(api, /if \(!canReview\) return \{ \.\.\.row, evidence_url: null \}/);
  assert.match(page, /Tomar foto de evidencia/);
  assert.match(page, /Ver foto de evidencia/);
});
