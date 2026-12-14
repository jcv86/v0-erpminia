export function closureCaseKind(day) {
  if (!day?.needsReview) return null;
  if(day.status==='difference') return 'difference';
  if(day.status==='pending_evidence') return 'missing_evidence';
  return day.status==='source_balanced'&&typeof day.adjustment==='number'&&Number.isFinite(day.adjustment)&&day.adjustment!==0?'opening_adjustment':null;
}
export function closureReviewActions(role,canWrite,kind,state) {
  if(!canWrite||!kind)return [];
  if(role==='mining_planning_support'&&['pending','returned'].includes(state))return ['submit'];
  if(role==='mining_planning_lead'&&state==='submitted')return kind==='opening_adjustment'?['acknowledge','return']:['return'];
  return [];
}
export function closureWorkflow(day,current) {
  const kind=closureCaseKind(day);
  const state=!kind?null:current?.case_kind!==kind?'pending':current.state==='acknowledged'&&kind!=='opening_adjustment'?'pending':current.state;
  return {kind,state,workflowPending:Boolean(kind&&state!=='acknowledged')};
}
