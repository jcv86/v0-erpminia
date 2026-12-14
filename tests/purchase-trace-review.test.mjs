import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseTraceReview } from '../lib/finance/purchase-trace-review.mjs';
const fixture = () => ({currency:'CLP', receipts:[{}], invoices:[{currency:'CLP',total_amount:100,
  matching:[{match_status:'matched',line_count:1,matched_line_count:1,pending_receipt_line_count:0,exception_line_count:0}],
  payables:[{currency:'CLP',approved_amount:100,paid_amount:100,outstanding_amount:0,
    payments:[{currency:'CLP',amount:100,payment_date:'2026-12-10',reconciled_at:'2026-12-10'}]}]}]});
test('closed operational order cannot imply an invoice or payable',()=>{
  assert.equal(purchaseTraceReview({...fixture(),status:'closed',invoices:[]}),'invoice_missing');
  assert.equal(purchaseTraceReview({...fixture(),receipts:[]}),'receipt_missing');
});
test('match requires actual matching status, complete lines and documented currency',()=>{
  for(const change of [{match_status:'exception'},{line_count:0},{exception_line_count:null},{matched_line_count:0}]){
    const row=fixture();Object.assign(row.invoices[0].matching[0],change);
    assert.equal(purchaseTraceReview(row),'match_review');
  }
  const row=fixture();row.invoices[0].currency=null;
  assert.equal(purchaseTraceReview(row),'match_review');
});
test('missing or ambiguous obligations do not become payment evidence',()=>{
  const row=fixture();row.invoices[0].payables=[];
  assert.equal(purchaseTraceReview(row),'payable_review');
  const invalid=fixture();invalid.invoices[0].payables[0].outstanding_amount=null;
  assert.equal(purchaseTraceReview(invalid),'payable_review');
});
test('payment evidence, open balance and closure review remain distinct',()=>{
  const pending=fixture();pending.invoices[0].payables[0].payments[0].reconciled_at=null;
  assert.equal(purchaseTraceReview(pending),'payment_review');
  const balance=fixture();balance.invoices[0].payables[0].outstanding_amount=50;
  assert.equal(purchaseTraceReview(balance),'balance_review');
  assert.equal(purchaseTraceReview(fixture()),'closing_review');
});
