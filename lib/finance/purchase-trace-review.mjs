// Read-only next-action classification of the existing, identity-linked MOTIL chain.
// It does not approve a payable, infer a Laudus link, or certify a payment.
// Parse counts before comparisons: Number(true), Number(null) and Number('')
// must never be accepted as source evidence. Database integer strings are allowed.
const exactCount = value => {
  if (typeof value === 'string') {
    const raw = value.trim();
    if (raw.length > 64 || !/^\d+$/.test(raw)) return null;
    value = Number(raw);
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
};
// Standard currency minor units; unknown currencies go to human review.
const currencyScale = currency => {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  if (currency === 'CLF') return 4;
  if (typeof Intl.supportedValuesOf !== 'function' || !Intl.supportedValuesOf('currency').includes(currency)) return null;
  return new Intl.NumberFormat('en', {style:'currency', currency}).resolvedOptions().maximumFractionDigits;
};
// Accept only explicit nonnegative decimals; preserve exact minor units.
// Reject lossy numeric representations and nonzero excess fractional digits.
const exactAmount = (value, scale) => {
  if (scale === null || (typeof value !== 'number' && typeof value !== 'string')) return null;
  if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || (Number.isInteger(value) && !Number.isSafeInteger(value)))) return null;
  const raw = String(value).trim();
  if (raw.length > 64 || !/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  if (/[1-9]/.test(fraction.slice(scale))) return null;
  return BigInt(whole + fraction.slice(0, scale).padEnd(scale, '0'));
};
export function purchaseTraceReview(order) {
  if (!order.receipts.length) return 'receipt_missing';
  if (!order.invoices.length) return 'invoice_missing';
  const scale = currencyScale(order.currency);
  if (scale === null || order.invoices.some(invoice => {
    const match = invoice.matching[0];
    if (invoice.currency !== order.currency || exactAmount(invoice.total_amount, scale) === null ||
      invoice.matching.length !== 1 || !match || match.match_status !== 'matched') return true;
    const lines = exactCount(match.line_count), matched = exactCount(match.matched_line_count);
    return lines === null || lines <= 0 || matched === null || matched !== lines ||
      exactCount(match.pending_receipt_line_count) !== 0 || exactCount(match.exception_line_count) !== 0;
  })) return 'match_review';
  if (order.invoices.some(invoice => invoice.payables.length !== 1)) return 'payable_review';
  const payables = order.invoices.flatMap(invoice => invoice.payables);
  if (payables.some(payable => payable.currency !== order.currency ||
    exactAmount(payable.approved_amount, scale) === null || exactAmount(payable.paid_amount, scale) === null || exactAmount(payable.outstanding_amount, scale) === null)) return 'payable_review';
  if (order.invoices.some(invoice => exactAmount(invoice.payables[0].approved_amount, scale) !== exactAmount(invoice.total_amount, scale))) return 'payable_review';
  if (payables.some(payable => !payable.payments.length || payable.payments.some(payment =>
    payment.currency !== payable.currency || exactAmount(payment.amount, scale) === null || exactAmount(payment.amount, scale) === 0n || !payment.payment_date ||
    !payment.reconciled_at))) return 'payment_review';
  if (payables.some(payable => payable.payments.reduce((total, payment) => total + exactAmount(payment.amount, scale), 0n) !== exactAmount(payable.paid_amount, scale))) return 'payment_review';
  if (payables.some(payable => exactAmount(payable.outstanding_amount, scale) > 0n ||
    exactAmount(payable.approved_amount, scale) !== exactAmount(payable.paid_amount, scale) + exactAmount(payable.outstanding_amount, scale))) return 'balance_review';
  // Reject ambiguous amounts before returning a closing review. Preserve the
  // actionable discrepancy precedence already covered by the retained cases.
  const ambiguousFrom = 2 ** (53 + Math.floor(Math.log2(10 ** -scale)));
  const precisionAmbiguous = value => typeof value === 'number' && value >= ambiguousFrom;
  if (order.invoices.some(invoice => precisionAmbiguous(invoice.total_amount))) return 'match_review';
  if (payables.some(payable => [payable.approved_amount, payable.paid_amount, payable.outstanding_amount]
    .some(precisionAmbiguous))) return 'payable_review';
  if (payables.some(payable => payable.payments.some(payment => precisionAmbiguous(payment.amount)))) return 'payment_review';
  // Presence and source status are not independent certification of amounts.
  return 'closing_review';
}
