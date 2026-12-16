import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseTraceReview } from '../lib/finance/purchase-trace-review.mjs';

const order = (currency = 'USD', total = 100, paid = total, outstanding = 0, amounts = [paid]) => ({
  receipts: [{}], currency, invoices: [{currency, total_amount: total,
    matching: [{match_status: 'matched', line_count: 1, matched_line_count: 1, pending_receipt_line_count: 0, exception_line_count: 0}],
    payables: [{currency, approved_amount: total, paid_amount: paid, outstanding_amount: outstanding,
      payments: amounts.map(amount => ({currency, amount, payment_date: '2026-01-01', reconciled_at: '2026-01-02'}))}]}],
});
const domains = [
  ...['line_count', 'matched_line_count', 'pending_receipt_line_count', 'exception_line_count'].map(key => ({key, kind: 'count', expected: 'match_review', target: o => o.invoices[0].matching[0]})),
  {key: 'total_amount', kind: 'amount', expected: 'match_review', target: o => o.invoices[0]},
  ...['approved_amount', 'paid_amount', 'outstanding_amount'].map(key => ({key, kind: 'amount', expected: 'payable_review', target: o => o.invoices[0].payables[0]})),
  {key: 'amount', kind: 'amount', expected: 'payment_review', target: o => o.invoices[0].payables[0].payments[0]},
];
const invalid = [
  ['missing', undefined], ['null', null], ['true', true], ['false', false],
  ['empty string', ''], ['whitespace', '  '], ['array', []], ['numeric array', [1]],
  ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity],
  ['negative', -1], ['negative string', '-1'], ['hexadecimal', '0x1'], ['binary', '0b1'],
  ['octal', '0o1'], ['exponent string', '1e0'], ['plus sign', '+1'], ['locale decimal', '1,0'],
  ['unsafe integer number', Number.MAX_SAFE_INTEGER + 1], ['oversized decimal string', '9'.repeat(65)],
];
for (const domain of domains) {
  const extra = domain.kind === 'count' ? [['fraction', 0.5], ['fraction string', '0.5'], ['decimal spelling', '1.0'], ['unsafe integer string', '9007199254740992']] : [['excess precision', 0.001], ['excess precision string', '0.001']];
  for (const [label, value] of [...invalid, ...extra]) {
    test(domain.key + " rejects " + label, () => {
      const o = order();
      domain.target(o)[domain.key] = value;
      assert.equal(purchaseTraceReview(o), domain.expected);
    });
  }
}
test('matching rejects boolean pair, zero lines, inconsistent counts and outstanding exceptions', () => {
  for (const values of [
    {line_count: true, matched_line_count: true},
    {line_count: 0, matched_line_count: 0},
    {line_count: 2, matched_line_count: 1},
    {line_count: 1, matched_line_count: 2},
    {pending_receipt_line_count: 1}, {exception_line_count: 1},
  ]) {
    const o = order();
    Object.assign(o.invoices[0].matching[0], values);
    assert.equal(purchaseTraceReview(o), 'match_review');
  }
});
test('valid database integer strings, zero counts and safe boundaries remain accepted', () => {
  for (const [lines, matched, zero] of [[1, 1, 0], ['2', '002', '0'], [Number.MAX_SAFE_INTEGER, '9007199254740991', 0]]) {
    const o = order();
    Object.assign(o.invoices[0].matching[0], {line_count: lines, matched_line_count: matched, pending_receipt_line_count: zero, exception_line_count: zero});
    assert.equal(purchaseTraceReview(o), 'closing_review');
  }
});
test('currency-specific precision and exact decimal strings preserve valid evidence', () => {
  for (const o of [order('USD', '0.30', '0.3', '0.000', [0.1, 0.2]), order('CLP', '1.00', '1', 0, [1]), order('CLF', '0.1234', '0.1234', 0, ['0.1234']), order('USD', '100000000000000000.01', '100000000000000000.01', 0, ['100000000000000000.00', '0.01'])]) {
    assert.equal(purchaseTraceReview(o), 'closing_review');
  }
  assert.equal(purchaseTraceReview(order('CLP', '1', '1', 0, ['0.5', '0.5'])), 'payment_review');
  assert.equal(purchaseTraceReview(order('CLF', '1', '1', 0, ['0.99999', '0.00001'])), 'payment_review');
  assert.equal(purchaseTraceReview(order('ZZZ')), 'match_review');
  assert.equal(purchaseTraceReview(order('USD', 100, 100, 0, [0, 100])), 'payment_review');
});
test('retained ambiguity guard rejects large binary numbers without rejecting exact strings', () => {
  const ambiguous = order('USD', '100000000000000.02', 100000000000000.02, 0, ['100000000000000.02']);
  ambiguous.invoices[0].payables[0].approved_amount = 100000000000000.02;
  assert.equal(purchaseTraceReview(ambiguous), 'payable_review');
  assert.equal(purchaseTraceReview(order('USD', '100000000000000.02', '100000000000000.02', 0, ['100000000000000.02'])), 'closing_review');
});
