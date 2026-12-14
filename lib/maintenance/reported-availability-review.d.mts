export const REVIEW_MINES: string[];
export type ReviewReason = 'identity' | 'location' | 'missing_base' | 'duplicate_identity' | 'source_conflict' | 'source_unlinked' | 'status_review';
export const AVAILABILITY_EXCEPTION_LABELS: Record<ReviewReason, string>;
export type ReviewEvidence = { file: string; sheet: string | null; row: number | null; messageUrl: string | null };
export type ReviewSource = {
  id: string; mine: string; reported_date: string; status: string; is_current: boolean; source_manifest_id: string | null;
  source_file?: string; source_sheet?: string; source_url?: string | null;
};
export type IdentityMatchField = { field: 'Código' | 'Nombre' | 'Patente'; value: string; terms: string[] };
export type IdentitySourceReference = {
  mine: string; reportedDate: string; file: string | null; sheet: string | null;
  row: number | null; messageUrl: string | null; manifestId: string | null;
};
export type IdentityDecisionReceipt = {
  id: string; actorId: string; actorName: string; reason: string;
  matchedFields: IdentityMatchField[]; decidedAt: string;
  reportedAssetName: string; sourceReference: IdentitySourceReference;
};
export type ReviewRow = {
  id: string; source_id: string; evidence_role: string; canonical_asset_id: string | null;
  raw_asset_name: string; normalized_state: string; reconciliation_status: string;
  availability_classification: string; validation_status: string;
  source_payload: { location_review_required?: boolean | string } | null;
  source_sheet?: string; source_row?: number; row_hash?: string; updated_at?: string; reconciliation_method?: string | null;
  decisionReceipt?: IdentityDecisionReceipt | null;
};
export type ReviewMine = {
  mine: string; sourceDate: string | null; latestReportDate: string | null; sourceCount: number;
  state: 'no_source' | 'source_conflict' | 'empty' | 'approved' | 'review_required';
  reported: number | null; matched: number | null; identityPending: number | null; locationPending: number | null;
  missingBase: number | null; reviewPending: number | null; reportedAvailable: number | null; reportedUnavailable: number | null;
  standby: number | null; unknown: number | null; rejected: number | null;
};
export type ReviewSummary = {
  status: 'unavailable' | 'no_data' | 'stale' | 'approved' | 'review_required';
  cutoff: string | null;
  publicationAllowed: boolean;
  totals: Pick<ReviewMine,'reported'|'matched'|'identityPending'|'locationPending'|'missingBase'|'reviewPending'|'rejected'> | null;
  mines: ReviewMine[];
  exceptions: { mine: string; assetName: string; reason: ReviewReason; evidence?: ReviewEvidence[]; target?: { rowId: string; sourceId: string; rowHash: string; revision: string }; decisionReceipt?: IdentityDecisionReceipt }[];
  exceptionCount: number | null;
};
export function selectReviewCutoff(sources: ReviewSource[], today: string): {cutoff: string|null; sources: ReviewSource[]};
export function eligibleReviewSources(sources: ReviewSource[], today: string): ReviewSource[];
export function unavailableReview(): ReviewSummary;
export function summarizeAvailabilityReview(sources: ReviewSource[], rows: ReviewRow[], today: string): ReviewSummary;
export function originalMessageUrl(value: string | null | undefined): string | null;
