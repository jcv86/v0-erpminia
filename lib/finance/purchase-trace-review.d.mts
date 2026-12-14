type Numeric = number|string|null;
export type PurchaseTraceReview = 'receipt_missing'|'invoice_missing'|'match_review'|'payable_review'|'payment_review'|'balance_review'|'closing_review';
type OrderEvidence = {
  currency:string|null;
  receipts:readonly unknown[];
  invoices:readonly {
    currency:string|null;total_amount:Numeric;
    matching:readonly {match_status:string|null;line_count:Numeric;matched_line_count:Numeric;pending_receipt_line_count:Numeric;exception_line_count:Numeric}[];
    payables:readonly {currency:string|null;approved_amount:Numeric;paid_amount:Numeric;outstanding_amount:Numeric;payments:readonly {currency:string|null;amount:Numeric;payment_date:string|null;reconciled_at:string|null}[]}[];
  }[];
};
export function purchaseTraceReview(order:OrderEvidence):PurchaseTraceReview;
