// Read-only next-action classification of the existing, identity-linked MOTIL chain.
// It does not approve a payable, infer a Laudus link, or certify a payment.
const isAmount = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value)) && Number(value) >= 0;
const isCurrency = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
export function purchaseTraceReview(order) {
  if (!order.receipts.length) return 'receipt_missing';
  if (!order.invoices.length) return 'invoice_missing';
  if (!isCurrency(order.currency) || order.invoices.some(invoice => {
    const match = invoice.matching[0];
    return invoice.currency !== order.currency || !isAmount(invoice.total_amount) ||
      invoice.matching.length !== 1 || match.match_status !== 'matched' ||
      !Number.isSafeInteger(Number(match.line_count)) || Number(match.line_count) <= 0 ||
      Number(match.matched_line_count) !== Number(match.line_count) ||
      !isAmount(match.pending_receipt_line_count) || Number(match.pending_receipt_line_count) !== 0 ||
      !isAmount(match.exception_line_count) || Number(match.exception_line_count) !== 0;
  })) return 'match_review';
  if (order.invoices.some(invoice => invoice.payables.length !== 1)) return 'payable_review';
  const payables = order.invoices.flatMap(invoice => invoice.payables);
  if (payables.some(payable => payable.currency !== order.currency ||
    !isAmount(payable.approved_amount) || !isAmount(payable.paid_amount) || !isAmount(payable.outstanding_amount))) return 'payable_review';
  if (payables.some(payable => !payable.payments.length || payable.payments.some(payment =>
    payment.currency !== payable.currency || !isAmount(payment.amount) || !payment.payment_date ||
    !payment.reconciled_at))) return 'payment_review';
  if (payables.some(payable => Number(payable.outstanding_amount) > 0)) return 'balance_review';
  // Presence and source status are not independent certification of amounts.
  return 'closing_review';
}
