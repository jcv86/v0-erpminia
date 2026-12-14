// Read-only summary of staged daily evidence. Identity coverage is not availability.
export const REVIEW_MINES = ['Don Jaime', 'Peumo', 'Raíz del Cobre', 'San Pedro'];
export const AVAILABILITY_EXCEPTION_LABELS = {
  identity: 'Identidad', location: 'Ubicación', missing_base: 'No informado', duplicate_identity: 'Identidad repetida',
  source_conflict: 'Versiones en conflicto', source_unlinked: 'Fuente sin respaldo', status_review: 'Estado por validar',
};

export function eligibleReviewSources(sources, today) {
  return sources.filter(s => REVIEW_MINES.includes(s.mine)
    && typeof s.reported_date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(s.reported_date)
    && s.reported_date <= today
    && (s.status === 'review_required' || (s.status === 'official_source' && s.is_current === true)));
}

export function selectReviewCutoff(sources, today) {
  const eligible = eligibleReviewSources(sources, today);
  const cutoff = eligible.map(s => s.reported_date).sort().at(-1) ?? null;
  return { cutoff, sources: eligible.filter(s => s.reported_date === cutoff) };
}

export function unavailableReview() {
  return { status: 'unavailable', cutoff: null, publicationAllowed: false, totals: null, mines: [], exceptions: [], exceptionCount: null };
}

function isLocationReview(row) {
  return row.source_payload?.location_review_required === true || row.source_payload?.location_review_required === 'true';
}

function hasIdentity(row) {
  return Boolean(row.canonical_asset_id) && row.reconciliation_status === 'matched';
}

export function originalMessageUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://mail.google.com' && !url.username && !url.password
      && url.pathname.startsWith('/mail/') && url.hash) return url.href;
  } catch {
    return null;
  }
  return null;
}

function sourceReference(source, row) {
  return {
    file: source.source_file,
    sheet: row?.source_sheet ?? source.source_sheet ?? null,
    row: row?.source_row ?? null,
    messageUrl: originalMessageUrl(source.source_url),
  };
}

export function summarizeAvailabilityReview(sources, rows, today) {
  const selection = selectReviewCutoff(sources, today);
  const { cutoff } = selection;
  const selected = selection.sources;
  const latestReportByMine = new Map();
  for (const source of eligibleReviewSources(sources, today)) {
    const previousDate = latestReportByMine.get(source.mine);
    if (!previousDate || source.reported_date > previousDate) {
      latestReportByMine.set(source.mine, source.reported_date);
    }
  }
  const sourceMap = new Map(selected.map(s => [s.id, s]));
  if (sourceMap.size !== selected.length) return unavailableReview();
  const scopedRows = rows.filter(r => sourceMap.has(r.source_id));
  if (new Set(scopedRows.map(r => r.id)).size !== scopedRows.length) return unavailableReview();
  const activeRows = scopedRows.filter(r => r.validation_status !== 'rejected');
  const repeated = new Map();
  for (const row of activeRows) {
    if (row.evidence_role === 'reported' && hasIdentity(row)) {
      repeated.set(row.canonical_asset_id, (repeated.get(row.canonical_asset_id) || 0) + 1);
    }
  }
  const exceptions = [];
  const mines = REVIEW_MINES.map(mine => {
    const candidates = selected.filter(s => s.mine === mine);
    const empty = { mine, sourceDate: candidates.length ? cutoff : null, latestReportDate: latestReportByMine.get(mine) ?? null,
      sourceCount: candidates.length, state: 'no_source', reported: null,
      matched: null, identityPending: null, locationPending: null, missingBase: null, reviewPending: null,
      reportedAvailable: null, reportedUnavailable: null, standby: null, unknown: null, rejected: null };
    if (!candidates.length) return empty;
    const sourceEvidence = candidates.filter(candidate => candidate.source_file).map(candidate => sourceReference(candidate));
    if (candidates.length !== 1) {
      exceptions.push({ mine, assetName: 'Versiones del reporte', reason: 'source_conflict',
        ...(sourceEvidence.length && { evidence: sourceEvidence }) });
      return { ...empty, state: 'source_conflict' };
    }
    const source = candidates[0];
    const all = scopedRows.filter(r => r.source_id === source.id);
    const usable = all.filter(r => r.validation_status !== 'rejected');
    const reported = usable.filter(r => r.evidence_role === 'reported');
    const missing = usable.filter(r => r.evidence_role === 'expected_missing');
    const identityOk = r => hasIdentity(r) && repeated.get(r.canonical_asset_id) === 1;
    const identityPending = reported.filter(r => !identityOk(r));
    const locationPending = reported.filter(isLocationReview);
    const reviewPending = usable.filter(r => r.validation_status !== 'valid'
      || r.availability_classification === 'review_required'
      || (r.evidence_role === 'reported' && (!identityOk(r) || isLocationReview(r))));
    const addRowException = (row, reason) => {
      const assetName = String(row.raw_asset_name || 'Equipo sin nombre');
      exceptions.push({
        mine, assetName: source.source_file ? assetName : assetName.slice(0, 100), reason,
        ...(source.source_file && { evidence: [sourceReference(source, row)] }),
        ...(reason === 'status_review' && row.decisionReceipt && { decisionReceipt: row.decisionReceipt }),
        ...(['identity', 'duplicate_identity'].includes(reason) && row.row_hash && row.updated_at
          && row.reconciliation_method !== 'manual_identity_v1'
          && { target: { rowId: row.id, sourceId: source.id, rowHash: row.row_hash, revision: row.updated_at } }),
      });
    };
    for (const row of identityPending) addRowException(row, hasIdentity(row) ? 'duplicate_identity' : 'identity');
    for (const row of locationPending) addRowException(row, 'location');
    for (const row of reported.filter(r => r.reconciliation_method === 'manual_identity_v1'
      && r.availability_classification === 'review_required')) addRowException(row, 'status_review');
    for (const row of missing) addRowException(row, 'missing_base');
    if (!source.source_manifest_id) exceptions.push({ mine, assetName: 'Reporte sin respaldo vinculado', reason: 'source_unlinked',
      ...(sourceEvidence.length && { evidence: sourceEvidence }) });
    const rejected = all.length - usable.length;
    const approved = source.status === 'official_source' && source.is_current === true && Boolean(source.source_manifest_id)
      && reported.length > 0 && missing.length === 0 && reviewPending.length === 0 && rejected === 0
      && reported.every(r => r.availability_classification === 'available' || r.availability_classification === 'unavailable' || r.availability_classification === 'excluded');
    return { ...empty, state: !reported.length ? 'empty' : approved ? 'approved' : 'review_required',
      reported: reported.length, matched: reported.length - identityPending.length, identityPending: identityPending.length,
      locationPending: locationPending.length, missingBase: missing.length, reviewPending: reviewPending.length,
      reportedAvailable: reported.filter(r => r.normalized_state === 'available').length,
      reportedUnavailable: reported.filter(r => r.normalized_state === 'unavailable').length,
      standby: reported.filter(r => r.normalized_state === 'standby').length,
      unknown: reported.filter(r => !['available', 'unavailable', 'standby'].includes(r.normalized_state)).length,
      rejected };
  });
  const usableMines = mines.filter(m => m.reported !== null);
  const totals = usableMines.length === REVIEW_MINES.length ? Object.fromEntries(
    ['reported', 'matched', 'identityPending', 'locationPending', 'missingBase', 'reviewPending', 'rejected'].map(key =>
      [key, usableMines.reduce((sum, mine) => sum + mine[key], 0)])) : null;
  const publicationAllowed = cutoff === today && mines.every(m => m.state === 'approved');
  return { status: !cutoff ? 'no_data' : cutoff !== today ? 'stale' : publicationAllowed ? 'approved' : 'review_required',
    cutoff, publicationAllowed, totals, mines, exceptions, exceptionCount: exceptions.length };
}
