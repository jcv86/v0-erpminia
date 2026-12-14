import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { financeReviewFilter, reviewKind, reviewPriority, reviewPriorityRank } from '../lib/integrations/laudus/finance-review-queue.mjs';

test('finance review list and decisions share all seven allowed families', () => {
  const cases = [
    ['laudus:cxp_inconsistente:1', 'accounts_payable_inconsistency'],
    ['laudus-ap-missing-supplier:1', 'accounts_payable_inconsistency'],
    ['laudus-ap-document-type-conflict:1', 'accounts_payable_inconsistency'],
    ['laudus:purchase_order_unresolved:1', 'purchase_order_reconciliation'],
    ['laudus:cost_center_pending:1', 'cost_center_reconciliation'],
    ['laudus:open_invoice_trace_once:1', 'invoice_trace'],
    ['laudus:invoice_discrepancy:1', 'invoice_trace'],
  ];
  for (const [key, kind] of cases) {
    assert.equal(reviewKind(key), kind);
    assert.ok(financeReviewFilter.includes('issue_key.like.' + key.slice(0, -1) + '%'));
  }
  assert.equal(financeReviewFilter.split(',').length, cases.length);
  for (const key of [null, '', 'laudus:other:1', 'laudus-ap-missing-supplier-other:1']) assert.equal(reviewKind(key), null);
});

test('document conflicts cannot become high-confidence candidates by note', () => {
  assert.equal(reviewPriority('laudus-ap-document-type-conflict:1', 'Alta confianza'), 'conflict');
  assert.equal(reviewPriority('laudus-ap-missing-supplier:1', 'Alta confianza'), 'high_confidence');
  assert.equal(reviewPriority('laudus-ap-missing-supplier:1', 'Conflicto; alta confianza'), 'conflict');
  assert.equal(reviewPriority('laudus:invoice_discrepancy:1', null), 'review');
  assert.deepEqual(['review', 'conflict', 'high_confidence'].sort((a, b) => reviewPriorityRank(a) - reviewPriorityRank(b)), ['high_confidence', 'conflict', 'review']);
});

test('route keeps history and open reads aligned, preserves human authority and original evidence', () => {
  const route = fs.readFileSync('app/api/integrations/laudus/finance-reconciliation-review/route.ts', 'utf8');
  const queue = fs.readFileSync('components/integrations/laudus-finance-reconciliation-queue.tsx', 'utf8');
  assert.equal((route.match(/\.or\(financeReviewFilter\)/g) ?? []).length, 2);
  assert.match(route, /const valid = reviewKind\(review\.issue_key\) !== null/);
  assert.match(route, /!access\.canWrite \|\| !authority\.allowed/);
  assert.match(route, /\.eq\('organization_id', context\.organizationId\)[\s\S]*?\.eq\('id', reviewId\)[\s\S]*?\.eq\('status', 'open'\)/);
  assert.match(route, /review\.resolution_note/);
  assert.match(route, /canonical_mutation=false/);
  assert.match(route, /laudus_mutation=false/);
  assert.match(route, /\.range\(\(page - 1\) \* 25, page \* 25 - 1\)/);
  assert.match(route, /resolutionNote: canDecide \? row\.resolution_note : null/);
  assert.match(queue, /casos cargados/);
  assert.match(queue, /no asigna proveedor/);
  assert.match(queue, /Aceptar evidencia/);
  assert.match(queue, /No adoptar evidencia/);
});
