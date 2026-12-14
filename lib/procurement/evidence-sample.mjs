// One bounded source sample and its exact count. Never infer cross-source links.
/**
 * @template T
 * @param {{count:number|null,data:T[]|null,error:{message:string}|null}} page
 * @param {(row:T)=>boolean} matches
 */
export function readEvidenceSample(page, matches) {
  if (page.error || typeof page.count !== 'number' || !Number.isSafeInteger(page.count) || page.count < 0 || !Array.isArray(page.data)) {
    throw new Error('Unconfirmed evidence coverage');
  }
  if (page.data.length !== Math.min(page.count, 1) || page.data.some(row => !matches(row))) {
    throw new Error('Inconsistent evidence sample');
  }
  return { count: page.count, row: page.data[0] ?? null };
}
/** @param {{invoice_id:string,invoice_number:string|null,order_id:string|null,order_number:string|null,match_status:string,exception_line_count:number|null,pending_receipt_line_count:number|null}} row
 * @param {{id:string,order_id:string,receipt_number:string|null,received_at:string|null}|null} receipt */
export function projectOperationalSample(row, receipt) {
  if (!row.invoice_id || (receipt && (!receipt.id || !row.order_id || receipt.order_id !== row.order_id))) {
    throw new Error('Inconsistent operational identity');
  }
  return {
    invoiceId: row.invoice_id, invoiceNumber: row.invoice_number, orderId: row.order_id, orderNumber: row.order_number,
    status: row.match_status, exceptionLines: row.exception_line_count, pendingReceiptLines: row.pending_receipt_line_count,
    receipt: receipt ? { id: receipt.id, number: receipt.receipt_number, receivedAt: receipt.received_at } : null,
    receiptEvidence: !row.order_id ? 'order_missing' : receipt ? 'recorded_for_order' : 'not_found',
    paymentLinkage: 'not_verified',
  };
}
/** @param {{purchase_invoice_external_id:string,doc_number:string|null,payment_status:string,currency:string|null}} row */
export function projectLaudusSample(row) {
  if (!row.purchase_invoice_external_id) throw new Error('Missing source invoice identity');
  return {
    sourceInvoiceId: row.purchase_invoice_external_id, documentNumber: row.doc_number, status: row.payment_status,
    currency: row.currency, isCreditAdjustment: row.payment_status === 'credit_adjustment',
    operationalLinkage: 'not_verified',
  };
}
