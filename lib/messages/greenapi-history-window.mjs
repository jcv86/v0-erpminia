export const HISTORY_LIMIT = 100;
export const HISTORY_RECENT_LIMIT = 50;
export const HISTORY_EXPANDED_LIMIT = 400;
export const HISTORY_EXPANSION_COOLDOWN_MS = 60 * 60 * 1000;
export const HISTORY_JOURNAL_LAG_MS = 2 * 60 * 1000;

export function shouldExpandHistory({ fetched, requested, anchorId, rows, expandedAt, manual = false, now = Date.now() }) {
  const hasAnchor = Boolean(anchorId && rows.some(row => row.provider_message_id === anchorId));
  const last = Date.parse(expandedAt || '');
  return fetched >= requested && requested < HISTORY_EXPANDED_LIMIT && !hasAnchor &&
    (manual || !Number.isFinite(last) || now - last >= HISTORY_EXPANSION_COOLDOWN_MS);
}

export function historyCheckpoint({ rows, anchorId, established, now = Date.now() }) {
  const found = Boolean(anchorId && rows.some(row => row.provider_message_id === anchorId));
  if (anchorId && !found) return { coverage: 'gap_possible', anchorId };
  const stable = rows.filter(row => {
    const time = Date.parse(row.occurred_at);
    return Number.isFinite(time) && time <= now - HISTORY_JOURNAL_LAG_MS;
  }).sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || a.provider_message_id.localeCompare(b.provider_message_id));
  return { coverage: established && found ? 'overlap' : 'baseline', anchorId: stable[0]?.provider_message_id || anchorId || null };
}

export function mergeHistoryWindows(windows) {
  const rows = new Map();
  let fetched = 0, skipped = 0;
  for (const window of windows) {
    fetched += window.fetched;
    skipped += window.skipped;
    for (const row of window.rows) rows.set(row.provider_message_id, row);
  }
  return { rows: [...rows.values()], fetched, skipped, duplicateOccurrences: fetched - skipped - rows.size };
}
