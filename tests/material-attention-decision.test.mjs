import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeMaterialAttention, canReviewMaterialAttention } from '../lib/maintenance/material-attention.mjs';

const order = (id, extra = {}) => ({ id, work_order_number: 'OT-' + id, title: 'Revisión', status: 'open', priority: 'normal', scheduled_date: null, ...extra });
test('explicit material decisions remove resolved orders from the review queue, but do not hide conflicts', () => {
  const day = '2026-12-10T20:00:00Z';
  const summary = summarizeMaterialAttention([
    order('pending'), order('pending-with-lines'), order('no', { materials_required: false, materials_reviewed_at: day }),
    order('planned', { materials_required: true, materials_reviewed_at: day }),
    order('unplanned', { materials_required: true, materials_reviewed_at: day }),
    order('conflict', { materials_required: false, materials_reviewed_at: day }),
    order('unconfirmed', { materials_required: false }),
  ], new Set(['planned', 'conflict', 'pending-with-lines']), 100);
  assert.equal(summary.activeOrdersReviewed, 7);
  assert.equal(summary.pendingReviewOrders, 3);
  assert.equal(summary.notRequiredOrders, 1);
  assert.equal(summary.requiredUnplannedOrders, 1);
  assert.equal(summary.conflictOrders, 1);
  assert.equal(summary.reviewedRegisteredOrders, 1);
  assert.equal(summary.attentionOrders, 5);
  assert.deepEqual(summary.reviewCandidates.map(row => row.workOrderId).sort(), ['conflict','pending','pending-with-lines','unconfirmed','unplanned']);
  assert.equal(summary.reviewCandidates.find(row => row.workOrderId === 'pending-with-lines').hasRequirements, true);
});
test('declaration remains restricted to planning and leadership edit authority', () => {
  assert.equal(canReviewMaterialAttention('planning', 'ED'), true);
  assert.equal(canReviewMaterialAttention('leadership', 'ED'), true);
  for (const [mode, access] of [['execution','ED'],['planning','LEC'],['oversight','ED'],['general','ED']]) {
    assert.equal(canReviewMaterialAttention(mode, access), false);
  }
});
test('declaration uses the existing audited RPC through a locked active-order guard', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261210233000_guard_active_material_declaration.sql', import.meta.url), 'utf8');
  assert.match(sql, /organization_id = p_organization_id[\s\S]*for update;/);
  assert.match(sql, /v_wo\.status::text not in/);
  assert.match(sql, /sr\.status = 'approved'/);
  assert.match(sql, /p_requires_materials is false and exists/);
  assert.match(sql, /is not distinct from p_requires_materials/);
  assert.match(sql, /return public\.declare_work_order_materials_v1/);
  assert.match(sql, /from public, anon, authenticated/);
  assert.match(sql, /to service_role/);
  assert.doesNotMatch(sql, /update public\.warehouse_stock|insert into public\.stock_movements|insert into public\.procurement/);
  const api = readFileSync(new URL('../app/api/maintenance/materials-attention/route.ts', import.meta.url), 'utf8');
  assert.match(api, /requireModuleAccess\(request, MODULE_KEYS\.MANT_OPERACIONES, true\)/);
  assert.match(api, /access\.organizationId !== context\.organizationId/);
  assert.match(api, /typeof body\.requiresMaterials !== 'boolean'/);
  assert.match(api, /rpc\('declare_active_work_order_materials_v2'/);
});
