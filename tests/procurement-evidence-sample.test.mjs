import test from 'node:test';
import assert from 'node:assert/strict';
import { readEvidenceSample, projectOperationalSample, projectLaudusSample } from '../lib/procurement/evidence-sample.mjs';

const invoice = { invoice_id: 'i-1', invoice_number: 'F-1', order_id: 'o-1', order_number: 'OC-1', match_status: 'exception', exception_line_count: 2, pending_receipt_line_count: 1 };
const receipt = { id: 'r-1', order_id: 'o-1', receipt_number: 'R-1', received_at: '2026-11-30T10:00:00Z' };
const page = (count, data, error = null) => ({ count, data, error });
const matches = row => row.match_status === 'exception' && Boolean(row.invoice_id);

test('exact status count and bounded sample preserve a real empty state', () => {
  assert.deepEqual(readEvidenceSample(page(0, []), matches), { count: 0, row: null });
  assert.deepEqual(readEvidenceSample(page(12, [invoice]), matches), { count: 12, row: invoice });
});
test('unknown count, inconsistent sample and source errors fail closed', () => {
  for (const p of [page(null, []), page(2, []), page(1, [invoice, invoice]), page(1, [{ ...invoice, match_status: 'matched' }]), page(1, [invoice], { message: 'unavailable' })]) {
    assert.throws(() => readEvidenceSample(p, matches));
  }
});
test('an operational receipt is linked by order and does not establish payment or clear discrepancies', () => {
  const sample = projectOperationalSample(invoice, receipt);
  assert.equal(sample.receipt.id, 'r-1');
  assert.equal(sample.receiptEvidence, 'recorded_for_order');
  assert.equal(sample.exceptionLines, 2);
  assert.equal(sample.pendingReceiptLines, 1);
  assert.equal(sample.paymentLinkage, 'not_verified');
  assert.throws(() => projectOperationalSample(invoice, { ...receipt, order_id: 'other' }));
});
test('missing order and missing receipt remain different evidence gaps', () => {
  assert.equal(projectOperationalSample({ ...invoice, order_id: null, order_number: null }, null).receiptEvidence, 'order_missing');
  const sample = projectOperationalSample(invoice, null);
  assert.equal(sample.receiptEvidence, 'not_found');
  assert.equal(sample.receipt, null);
  assert.equal(sample.paymentLinkage, 'not_verified');
});
test('Laudus credit adjustment is not inferred to pay an operational invoice even with matching folio', () => {
  const row = { purchase_invoice_external_id: 'l-1', doc_number: invoice.invoice_number, payment_status: 'credit_adjustment', currency: 'CLP' };
  const credit = projectLaudusSample(row);
  assert.equal(credit.isCreditAdjustment, true);
  assert.equal(credit.operationalLinkage, 'not_verified');
  assert.equal(projectLaudusSample({ ...row, payment_status: 'paid' }).isCreditAdjustment, false);
  assert.throws(() => projectLaudusSample({ ...row, purchase_invoice_external_id: '' }));
});
