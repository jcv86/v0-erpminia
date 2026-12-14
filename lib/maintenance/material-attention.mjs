/**
 * Material coordination is a planner/maintenance-lead read, never a mechanic's
 * broad cross-OT endpoint even if the mechanic has ED for their own OT.
 * @param {string} mode
 * @param {string} accessLevel
 */
export function canReviewMaterialAttention(mode, accessLevel) {
  return (mode === 'planning' || mode === 'leadership') && accessLevel === 'ED';
}

/**
 * Prioritize a human review of material needs without treating an empty
 * requirement as a shortage or an operational closure blocker.
 *
 * @typedef {{id: string, work_order_number: string | null, title: string | null,
 * priority: string | null, status: string | null, scheduled_date: string | null, materials_required?: boolean|null, materials_reviewed_at?: string|null}} ActiveOrder
 * @param {ActiveOrder[]} orders
 * @param {Set<string>} registeredOrderIds
 * @param {number} [limit]
 */
export function summarizeMaterialAttention(orders, registeredOrderIds, limit = 5) {
  const priorityRank = {
    critical: 0, urgent: 0, emergency: 0,
    high: 1, medium: 2, normal: 2, low: 3,
  };
  const without = orders.filter((order) => !registeredOrderIds.has(order.id));
  const classified = orders.map(order => {
    const hasRequirements = registeredOrderIds.has(order.id);
    const reviewed = typeof order.materials_required === 'boolean' && Boolean(order.materials_reviewed_at);
    const disposition = !reviewed ? 'pending_review'
      : order.materials_required === false ? (hasRequirements ? 'conflict' : 'not_required')
      : hasRequirements ? 'registered' : 'required_unplanned';
    return { ...order, hasRequirements, disposition };
  });
  const candidates = classified.filter(order => ['pending_review','conflict','required_unplanned'].includes(order.disposition));
  candidates.sort((a, b) => {
    const aPriority = priorityRank[/** @type {keyof typeof priorityRank} */ (String(a.priority || '').toLowerCase())] ?? 4;
    const bPriority = priorityRank[/** @type {keyof typeof priorityRank} */ (String(b.priority || '').toLowerCase())] ?? 4;
    if (aPriority !== bPriority) return aPriority - bPriority;
    const aDate = String(a.scheduled_date || '9999');
    const bDate = String(b.scheduled_date || '9999');
    return aDate.localeCompare(bDate)
      || String(a.work_order_number || a.id).localeCompare(String(b.work_order_number || b.id));
  });
  return {
    activeOrdersReviewed: orders.length,
    requirementsRegisteredOrders: orders.length - without.length,
    withoutRegisteredRequirements: without.length,
    pendingReviewOrders: classified.filter(order => order.disposition === 'pending_review').length,
    notRequiredOrders: classified.filter(order => order.disposition === 'not_required').length,
    requiredUnplannedOrders: classified.filter(order => order.disposition === 'required_unplanned').length,
    conflictOrders: classified.filter(order => order.disposition === 'conflict').length,
    reviewedRegisteredOrders: classified.filter(order => order.disposition === 'registered').length,
    attentionOrders: candidates.length,
    reviewCandidates: candidates.slice(0, limit).map((order) => ({
      disposition: order.disposition,
      hasRequirements: order.hasRequirements,
      workOrderId: order.id,
      workOrderNumber: order.work_order_number,
      title: order.title,
      priority: order.priority,
      status: order.status,
      scheduledDate: order.scheduled_date,
    })),
  };
}
