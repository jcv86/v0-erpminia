import test from 'node:test';
import assert from 'node:assert/strict';
import { collectReportedEquipmentExceptions, projectReportedEquipmentExceptions } from '../lib/maintenance/reported-equipment-exceptions.mjs';

const sources = new Map([['p1', 'Peumo'], ['p2', 'Peumo'], ['d1', 'Don Jaime']]);
const row = (source_id, canonical_asset_id, normalized_state, extra = {}) => ({ source_id, canonical_asset_id, normalized_state, reconciliation_status: 'matched', validation_status: 'review', ...extra });
const master = (id, location, extra = {}) => ({ id, name: id, location, organization_id: 'org', is_active: true, ...extra });

test('counts distinct linked equipment, retains competing reports and excludes rejected or unlinked records', () => {
  const candidates = collectReportedEquipmentExceptions([
    row('p1', 'a', 'unavailable'), row('p2', 'a', 'unavailable'), row('p2', 'a', 'available'),
    row('d1', 'b', 'unavailable'), row('d1', 'c', 'standby'),
    row('d1', 'd', 'unavailable', { validation_status: 'rejected' }),
    row('p1', 'e', 'unavailable', { reconciliation_status: 'review_required' }), row('p1', null, 'unavailable'), row('foreign', 'f', 'unavailable'),
  ], sources);
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].conflict, true);
  assert.equal(candidates[1].conflict, false);
  const result = projectReportedEquipmentExceptions(candidates, [master('a', null), master('b', 'Don Jaime')], 'org');
  assert.equal(result.total, 2); assert.equal(result.hiddenCount, 0);
  assert.deepEqual(result.entries.map(entry => entry.assetId), ['a', 'b']);
});

test('workshop scope never returns other mine or unresolved master identity or tenant', () => {
  const candidates = collectReportedEquipmentExceptions([
    row('p1', 'a', 'unavailable'), row('p1', 'b', 'unavailable'), row('p2', 'c', 'unavailable'),
    row('p1', 'e', 'unavailable'), row('p1', 'f', 'unavailable'), row('d1', 'd', 'unavailable'),
  ], sources, 'Peumo');
  const result = projectReportedEquipmentExceptions(candidates, [master('a', 'Mina Peumo'), master('b', null), master('c', 'Don Jaime'), master('d', 'Peumo'), master('e', 'Peumo', { organization_id: 'other' }), master('f', 'Peumo', { is_active: false })], 'org', 'Peumo');
  assert.equal(result.total, 5); assert.equal(result.hiddenCount, 4);
  assert.deepEqual(result.entries.map(entry => entry.assetId), ['a']);
});

test('missing master lookup does not hide the existence of reported exceptions', () => {
  const candidates = collectReportedEquipmentExceptions([row('d1', 'a', 'unavailable'), row('p1', 'a', 'unavailable')], sources);
  assert.equal(candidates.length, 1); assert.equal(candidates[0].mine, null); assert.equal(candidates[0].conflict, true);
  assert.deepEqual(projectReportedEquipmentExceptions(candidates, [], 'org'), { total: 1, hiddenCount: 1, entries: [] });
});
