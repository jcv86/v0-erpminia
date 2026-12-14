// Recovery commitments are human decisions, not canonical availability transitions.
const dayValue = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function recoveryDueState(row, day) {
  if (!dayValue(day) || !dayValue(row.due_date)) return 'unknown';
  if (row.status==='done') return dayValue(row.recovery_return_on) && row.recovery_return_row_id && row.recovery_confirmed_at ? 'confirmed' : 'unknown';
  return row.due_date<day?'overdue':'open';
}
export function summarizeRecoveryCommitments(rows, day) {
  const unavailable={state:'unavailable',open:null,overdue:null,confirmed:null,reprogrammed:null,original:null,current:null,observedDaysMean:null,observedDaysCount:null};
  if(!dayValue(day)||!Array.isArray(rows)||new Set(rows.map(row=>row.id)).size!==rows.length)return unavailable;
  const metrics={state:'available',open:0,overdue:0,confirmed:0,reprogrammed:0,original:{onTime:0,due:0},current:{onTime:0,due:0},observedDaysMean:null,observedDaysCount:0};
  let days=0;
  for(const row of rows){
    const state=recoveryDueState(row,day);
    if(state==='unknown'||!dayValue(row.recovery_original_due_date)||!dayValue(row.recovery_started_on)||!Number.isSafeInteger(row.recovery_reschedules)||row.recovery_reschedules<0)return unavailable;
    if(row.recovery_reschedules>0)metrics.reprogrammed++;
    if(state==='confirmed'){
      if(row.recovery_return_on<row.recovery_started_on||row.recovery_return_on>day)return unavailable;
      metrics.confirmed++;
      days+=(Date.parse(row.recovery_return_on)-Date.parse(row.recovery_started_on))/86400000;
      metrics.observedDaysCount++;
    }else{
      metrics.open++;
      if(state==='overdue')metrics.overdue++;
    }
    for(const [bucket,due] of [[metrics.original,row.recovery_original_due_date],[metrics.current,row.due_date]]){
      if(state==='confirmed'||due<day){bucket.due++;if(state==='confirmed'&&row.recovery_return_on<=due)bucket.onTime++;}
    }
  }
  metrics.observedDaysMean=metrics.observedDaysCount?days/metrics.observedDaysCount:null;
  return metrics;
}
