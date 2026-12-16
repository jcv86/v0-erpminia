import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import {
  eligibleReviewSources,
  originalMessageUrl,
  REVIEW_MINES,
  summarizeAvailabilityReview,
  unavailableReview,
} from './reported-availability-review.mjs';
import type { ReviewRow, ReviewSource } from './reported-availability-review.mjs';
import type { IdentityDecisionReceipt, IdentityMatchField, IdentitySourceReference } from './reported-availability-review.mjs';

type IdentityDecisionRecord = {
  id: string;
  row_id: string;
  actor_id: string;
  reason: string;
  matched_fields: IdentityMatchField[];
  reported_asset_name: string;
  source_reference: Omit<IdentitySourceReference, 'messageUrl'> & { sourceUrl: string | null };
  decided_at: string;
};

export async function loadAvailabilityReview(
  { supabase, organizationId }: OrganizationSuccessContext,
  { cutoff, includeEvidence = false }: { cutoff?: string; includeEvidence?: boolean } = {},
) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 29);

  const sourceColumns = 'id,mine,reported_date,status,is_current,source_manifest_id';
  const sourceResult = await supabase
    .from('maintenance_reported_availability_sources')
    .select(includeEvidence ? `${sourceColumns},source_file,source_sheet,source_url` : sourceColumns, { count: 'exact' })
    .eq('organization_id', organizationId)
    .in('mine', REVIEW_MINES)
    .gte('reported_date', start.toISOString().slice(0, 10))
    .lte('reported_date', today)
    .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)')
    .order('id')
    .limit(500)
    .overrideTypes<ReviewSource[], { merge: false }>();
  if (sourceResult.error || sourceResult.count !== sourceResult.data?.length) {
    return { review: unavailableReview(), availableCutoffs: [] };
  }
  const sources = eligibleReviewSources(sourceResult.data ?? [], today);
  const availableCutoffs = [...new Set(sources.map(source => source.reported_date))].sort().reverse();
  const selectedDate = cutoff ?? availableCutoffs[0];
  const selected = sources.filter(source => source.reported_date === selectedDate);
  if (!selected.length) {
    return { review: summarizeAvailabilityReview([], [], today), availableCutoffs };
  }

  const rowColumns = 'id,source_id,evidence_role,canonical_asset_id,raw_asset_name,normalized_state,reconciliation_status,availability_classification,validation_status,source_payload,reconciliation_method';
  const rowResult = await supabase
    .from('maintenance_reported_availability_rows')
    .select(includeEvidence ? `${rowColumns},source_sheet,source_row,row_hash,updated_at` : rowColumns, { count: 'exact' })
    .eq('organization_id', organizationId)
    .in('source_id', selected.map(source => source.id))
    .order('source_sheet')
    .order('source_row')
    .order('id')
    .limit(750)
    .overrideTypes<ReviewRow[], { merge: false }>();
  if (rowResult.error || rowResult.count !== rowResult.data?.length) {
    return { review: unavailableReview(), availableCutoffs };
  }

  const decisionReceipts = new Map<string, IdentityDecisionReceipt>();
  if (process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED === 'true') {
    const decisionResult = await supabase
      .from('maintenance_availability_identity_decisions')
      .select('id,row_id,actor_id,reason,matched_fields,reported_asset_name,source_reference,decided_at', { count: 'exact' })
      .eq('organization_id', organizationId)
      .in('source_id', selected.map(source => source.id))
      .order('decided_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(750)
      .overrideTypes<IdentityDecisionRecord[], { merge: false }>();
    if (decisionResult.error || decisionResult.count !== decisionResult.data?.length) {
      return { review: unavailableReview(), availableCutoffs };
    }
    const actorIds = [...new Set((decisionResult.data ?? []).map(decision => decision.actor_id))];
    const actorNames = new Map<string, string>();
    if (actorIds.length) {
      const profileResult = await supabase
        .from('profiles')
        .select('id,full_name,first_name,last_name')
        .in('id', actorIds);
      if (!profileResult.error) {
        for (const profile of profileResult.data ?? []) {
          const name = [profile.full_name, profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
          actorNames.set(profile.id, name || profile.id);
        }
      }
    }
    for (const decision of decisionResult.data ?? []) {
      decisionReceipts.set(decision.row_id, {
        id: decision.id,
        actorId: decision.actor_id,
        actorName: actorNames.get(decision.actor_id) ?? decision.actor_id,
        reason: decision.reason,
        matchedFields: decision.matched_fields,
        decidedAt: decision.decided_at,
        reportedAssetName: decision.reported_asset_name,
        sourceReference: {
          mine: decision.source_reference.mine,
          reportedDate: decision.source_reference.reportedDate,
          file: decision.source_reference.file,
          sheet: decision.source_reference.sheet,
          row: decision.source_reference.row,
          messageUrl: originalMessageUrl(decision.source_reference.sourceUrl),
          manifestId: decision.source_reference.manifestId,
        },
      });
    }
  }

  const visibleSources = sources.filter(source => source.reported_date <= selectedDate);
  const rows = (rowResult.data ?? []).map(row => ({
    ...row,
    decisionReceipt: decisionReceipts.get(row.id) ?? null,
  }));
  return {
    review: summarizeAvailabilityReview(visibleSources, rows, today),
    availableCutoffs,
  };
}
