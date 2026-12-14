// Historical opening-balance policy approved on 2026-12-10.
// A supervisor declaration is not an individual verified warehouse movement.
// Never apply the opening-balance treatment to new consumption, partial
// installations, other tenants, or a source without the approved stock cut.
export const HISTORICAL_LAUDUS_CUT = '2026-12-10';
const boundary = Date.parse('2026-12-10T03:00:00.000Z');

/**
 * @param {{organizationSlug?: string|null, authorityState?: string|null, stockDate?: string|null,
 * orderStatus?: string|null, requirementStatus?: string|null, reconciliationStatus?: string|null,
 * requiredQuantity?: number|string|null, installedQuantity?: number|string|null,
 * confirmedAt?: string|null}} row
 */
export function isHistoricalLaudusConsumption(row) {
  const required = Number(row.requiredQuantity);
  const installed = Number(row.installedQuantity);
  const confirmed = typeof row.confirmedAt === 'string' ? Date.parse(row.confirmedAt) : NaN;
  return row.organizationSlug === 'n3uralia'
    && row.authorityState === 'laudus_primary'
    && typeof row.stockDate === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(row.stockDate)
    && row.stockDate >= HISTORICAL_LAUDUS_CUT
    && ['completed','closed'].includes(String(row.orderStatus ?? '').toLowerCase())
    && row.requirementStatus !== 'cancelled'
    && row.reconciliationStatus === 'pending'
    && Number.isFinite(required) && required > 0
    && Number.isFinite(installed) && installed >= required
    && Number.isFinite(confirmed) && confirmed < boundary;
}
