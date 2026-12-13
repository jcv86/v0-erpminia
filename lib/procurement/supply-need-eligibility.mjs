// Closed work orders preserve their evidence but never create new purchase demand.
export function supplyNeedDisposition(need, order) {
  if (!order || need.work_order_id !== order.id || !need.organization_id || need.organization_id !== order.organization_id) return 'review';
  if (need.procurement_request_id) return 'linked';
  if (order.closed_at || ['completed', 'closed', 'cancelled', 'canceled'].includes(order.status)) return 'historical';
  if (!['open', 'in_progress'].includes(order.status)) return 'review';
  const shortageLines = Number(need.shortage_lines);
  if (need.supply_status !== 'open' || !Number.isFinite(shortageLines) || shortageLines <= 0) return 'review';
  return 'active';
}
export function partitionSupplyNeeds(needs, orders) {
  const byId = new Map();
  for (const order of orders) {
    if (byId.has(order.id)) byId.set(order.id, null);
    else byId.set(order.id, order);
  }
  const result = { needs: [], historicalDebt: [], reviewRequired: [] };
  for (const need of needs) {
    const state = supplyNeedDisposition(need, byId.get(need.work_order_id));
    if (state === 'active') result.needs.push(need);
    else if (state === 'historical') result.historicalDebt.push(need);
    else if (state === 'review') result.reviewRequired.push(need);
  }
  return result;
}
