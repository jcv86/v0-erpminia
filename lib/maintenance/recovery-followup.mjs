// Temporal evidence only. Dates of observations are not downtime or SLA clocks.
export const RECOVERY_LOOKBACK_DAYS = 7;
export const ACTIVITY_REVIEW_HOURS = 48;
export const RECOVERY_EVENT_TYPES = ['work_order_created','status_changed','timer_play','timer_pause','timer_resume','timer_terminate','actual_hours_changed','execution_evidence_added','runtime_evidence_recorded','fluid_closure_declared','fluid_usage_reported'];
const eventTypes = new Set(RECOVERY_EVENT_TYPES);
const dateOnly = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10) === value;
export function shiftRecoveryDay(day, offset) {
  if (!dateOnly(day)) return null;
  return new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
}
const complete = result => !result?.error && Array.isArray(result?.data) && result.count === result.data.length;
export function projectOrderFollowup(order, events, purchases, day, nowMs) {
  const base = { activityState:'unavailable', lastActivityAt:null, lastProgressAt:null, hoursSinceActivity:null, reviewActivity:null,
    timerRunning:order.timerStatus==='running', purchaseState:'unavailable', purchaseCount:null, overdueCount:null, undatedCount:null, commitments:[] };
  const eventRows = complete(events) ? events.data.filter(row=>row.work_order_id===order.id && eventTypes.has(row.event_type)) : null;
  if (eventRows && Number.isFinite(nowMs)) {
    const valid = eventRows.filter(row=>typeof row.event_at==='string' && /(?:Z|[+-]\d\d:\d\d)$/.test(row.event_at) && Number.isFinite(Date.parse(row.event_at)) && Date.parse(row.event_at)<=nowMs);
    if(valid.length===eventRows.length){
      valid.sort((a,b)=>Date.parse(b.event_at)-Date.parse(a.event_at));
      const latest=valid[0]?.event_at??null;
      const hours=latest?Math.floor((nowMs-Date.parse(latest))/3600000):null;
      Object.assign(base,{activityState:latest?'available':'no_evidence',lastActivityAt:latest,
        lastProgressAt:valid.find(row=>row.event_type!=='work_order_created')?.event_at??null,
        hoursSinceActivity:hours,reviewActivity:hours===null?null:hours>=ACTIVITY_REVIEW_HOURS});
    }
  }
  if(complete(purchases)&&dateOnly(day)){
    const rows=purchases.data.filter(row=>row.work_order_id===order.id);
    if(new Set(rows.map(row=>row.id)).size===rows.length){
      const pending=rows.filter(row=>['issued','partially_received'].includes(row.status));
      const commitments=pending.map(row=>({number:row.order_number||null,status:row.status,
        expectedDate:dateOnly(row.expected_delivery_date)?row.expected_delivery_date:null,
        overdue:dateOnly(row.expected_delivery_date)?row.expected_delivery_date<day:null}));
      commitments.sort((a,b)=>Number(b.overdue===true)-Number(a.overdue===true)||(a.expectedDate||'9999-12-31').localeCompare(b.expectedDate||'9999-12-31'));
      Object.assign(base,{purchaseState:order.pendingOrders===null||order.pendingOrders===commitments.length?'available':'partial',purchaseCount:commitments.length,
        overdueCount:commitments.filter(row=>row.overdue===true).length,undatedCount:commitments.filter(row=>row.expectedDate===null).length,commitments:commitments.slice(0,5)});
    }
  }
  return base;
}

// Input: exact linked, non-rejected report observations from downloaded sources.
// A confirmed available snapshot is NOT a physical recovery certificate.
export function projectRecentRecovery(day, rows) {
  const windowStart=shiftRecoveryDay(day,1-RECOVERY_LOOKBACK_DAYS);
  if(!windowStart)return [];
  const byAsset=new Map();
  for(const row of rows){
    if(!row.assetId||!dateOnly(row.date)||row.date<windowStart||row.date>day)continue;
    const dates=byAsset.get(row.assetId)||new Map();
    const observations=dates.get(row.date)||[];
    observations.push(row);dates.set(row.date,observations);byAsset.set(row.assetId,dates);
  }
  const entries=[];
  for(const [assetId,dates] of byAsset){
    const history=[...dates].sort(([a],[b])=>a.localeCompare(b));
    if(!history.some(([,group])=>group.some(row=>row.matched&&row.state==='unavailable')))continue;
    const [latestDay,latest]=history.at(-1);
    const mines=new Set(latest.map(row=>row.mine));
    const mine=mines.size===1?[...mines][0]:null;
    const coherentDown=group=>Boolean(group?.length)&&group.every(row=>row.matched&&row.state==='unavailable'&&row.mine===mine)&&Boolean(mine);
    const stopDays=history.filter(([,group])=>group.some(row=>row.matched&&row.state==='unavailable')).map(([date])=>date);
    const lastStopDay=stopDays.at(-1);
    let observedSince=lastStopDay;
    if(coherentDown(dates.get(lastStopDay))){
      for(let previous=shiftRecoveryDay(observedSince,-1);previous>=windowStart&&coherentDown(dates.get(previous));previous=shiftRecoveryDay(observedSince,-1))observedSince=previous;
    }
    let state='conflict_or_unknown';
    if(latestDay!==day)state='no_update';
    else if(coherentDown(latest))state='still_reported';
    else if(mine&&latest.every(row=>row.matched&&row.state==='available')&&lastStopDay<latestDay){
      state=latest.length===1&&latest[0].confirmed===true?'available_validated':'available_review';
    }
    entries.push({assetId,mine,state,latestDay,lastStopDay,observedSince,
      reportedDays:coherentDown(dates.get(lastStopDay))?Math.round((Date.parse(lastStopDay)-Date.parse(observedSince))/86400000)+1:null});
  }
  return entries.sort((a,b)=>b.lastStopDay.localeCompare(a.lastStopDay)||a.assetId.localeCompare(b.assetId));
}
