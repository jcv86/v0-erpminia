const families = [
  ['laudus:cxp_inconsistente:', 'accounts_payable_inconsistency'],
  ['laudus-ap-missing-supplier:', 'accounts_payable_inconsistency'],
  ['laudus-ap-document-type-conflict:', 'accounts_payable_inconsistency'],
  ['laudus:purchase_order_unresolved:', 'purchase_order_reconciliation'],
  ['laudus:cost_center_pending:', 'cost_center_reconciliation'],
  ['laudus:open_invoice_trace_once:', 'invoice_trace'],
  ['laudus:invoice_discrepancy:', 'invoice_trace'],
];

export const financeReviewFilter = families.map(([prefix]) => `issue_key.like.${prefix}%`).join(',');

/** @param {unknown} issueKey */
export function reviewKind(issueKey) {
  return typeof issueKey === 'string' ? families.find(([prefix]) => issueKey.startsWith(prefix))?.[1] ?? null : null;
}

/** @param {string} issueKey @param {unknown} note */
export function reviewPriority(issueKey, note) {
  const text = String(note ?? '').trim().toLowerCase();
  if (issueKey.startsWith('laudus-ap-document-type-conflict:') || text.includes('conflict')) return 'conflict';
  if (text.includes('alta confianza')) return 'high_confidence';
  return 'review';
}

/** @param {string} priority */
export function reviewPriorityRank(priority) {
  return priority === 'high_confidence' ? 0 : priority === 'conflict' ? 1 : 2;
}
