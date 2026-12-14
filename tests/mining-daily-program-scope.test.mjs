import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDailyProgramDates } from '../lib/production/engineering-plan-period.mjs';

test('a November closure retains November while the December operational program stays current', () => {
  assert.deepEqual(resolveDailyProgramDates('2026-11-30','2026-12-04'),{currentDate:'2026-12-04',selectedDate:'2026-11-30'});
});
test('December selection and an absent closure do not backfill November', () => {
  assert.equal(resolveDailyProgramDates('2026-12-01','2026-12-04').selectedDate,'2026-12-01');
  assert.equal(resolveDailyProgramDates(null,'2026-12-04').selectedDate,'2026-12-04');
});
test('invalid calendar or closure dates fail closed', () => {
  assert.throws(()=>resolveDailyProgramDates('2026-11-31','2026-12-04'));
  assert.throws(()=>resolveDailyProgramDates(null,'2026-02-30'));
});
