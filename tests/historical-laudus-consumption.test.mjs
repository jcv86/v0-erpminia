import test from 'node:test';
import assert from 'node:assert/strict';
import { isHistoricalLaudusConsumption } from '../lib/maintenance/historical-laudus-consumption.mjs';

const historical = {
  organizationSlug: 'n3uralia', authorityState: 'laudus_primary', stockDate: '2026-12-10',
  orderStatus: 'completed', requirementStatus: 'procurement_needed', reconciliationStatus: 'pending',
  requiredQuantity: '1.25', installedQuantity: '1.25', confirmedAt: '2026-11-20T12:00:00Z',
};
test('full supervisor declaration before the opening balance is historical, not new demand', () => {
  assert.equal(isHistoricalLaudusConsumption(historical), true);
});
test('the policy cannot suppress ongoing, future, partial, canceled or other-tenant obligations', () => {
  for (const overrides of [
    { organizationSlug: 'other' }, { authorityState: 'review' }, { stockDate: '2026-12-09' },
    { stockDate: null }, { orderStatus: 'open' }, { orderStatus: 'cancelled' },
    { requirementStatus: 'cancelled' }, { installedQuantity: '1.24' },
    { requiredQuantity: null }, { confirmedAt: null }, { confirmedAt: '2026-12-10T03:00:00Z' },
    { reconciliationStatus: 'reconciled' },
  ]) assert.equal(isHistoricalLaudusConsumption({ ...historical, ...overrides }), false);
});
