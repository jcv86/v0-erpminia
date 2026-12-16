/**
 * Aggregate operational procurement by canonical intake request, never by joins
 * or amounts. Missing/truncated/conflicting evidence must not turn into zeros.
 * @param {Array<{intake_request_id?: string|null, pipeline_status?: string|null}>|null} rows
 * @param {number|null} count
 * @param {unknown} error
 */
export function summarizeGanttPurchases(rows, count, error) {
  const unavailable = { state: 'unavailable', total: null, stages: [] };
  if (error || !Array.isArray(rows) || count !== rows.length || rows.length > 500) return unavailable;
  /** @type {Map<string,string>} */
  const requests = new Map();
  for (const row of rows) {
    if (!row.intake_request_id || !row.pipeline_status) return { ...unavailable, state: 'conflict' };
    const previous = requests.get(row.intake_request_id);
    if (previous && previous !== row.pipeline_status) return { ...unavailable, state: 'conflict' };
    requests.set(row.intake_request_id, row.pipeline_status);
  }
  /** @type {Map<string,number>} */
  const counts = new Map();
  for (const status of requests.values()) counts.set(status, (counts.get(status) ?? 0) + 1);
  return { state: 'available', total: requests.size, stages: Array.from(counts, ([status, count]) => ({ status, count })).sort((a,b) => a.status.localeCompare(b.status)) };
}

/**
 * A source cutoff proves which period is available, not that the current day
 * was closed or the plan was accepted.
 * @param {Array<{source_file:string|null,period_start:string|null,period_end:string|null}>|null} rows
 * @param {unknown} error
 */
export function summarizeGanttSource(rows, error, cutoff = '') {
  const empty = { file: null, start: null, end: null };
  if (error || !Array.isArray(rows)) return { state: 'unavailable', ...empty };
  if (!rows.length) return { state: 'missing', ...empty };
  const first = rows[0];
  if (!first.source_file || !first.period_start || !first.period_end || first.period_start > first.period_end ||
      (cutoff !== '' && first.period_end > cutoff) ||
      (rows.length > 1 && rows[1].period_end === first.period_end)) return { state: 'conflict', ...empty };
  return { state: 'available', file: first.source_file, start: first.period_start, end: first.period_end };
}

/** @param {string|undefined|null} level */
export function canReadGanttEvidence(level) {
  return level === 'ED' || level === 'LEC';
}

/**
 * Aggregate unique reported shifts only within the month of the observed cutoff.
 * @param {Array<{plant_shift_id?:string|null,operation_date?:string|null,metallurgy_state?:string|null}>|null} rows
 * @param {number|null} count
 * @param {unknown} error
 * @param {string|null} cutoff
 */
export function summarizeGanttPlant(rows,count,error,cutoff) {
  const empty = {state:'unavailable',cutoff,days:null,shifts:null,assayed:null};
  if(error || !Array.isArray(rows) || count !== rows.length || rows.length>500) return empty;
  if(!cutoff && rows.length===0) return {...empty,state:'missing'};
  if(!cutoff || !rows.length) return {...empty,state:'conflict'};
  /** @type {Map<string,string>} */
  const byShift=new Map();
  for(const row of rows){
    if(!row.plant_shift_id || !row.operation_date || row.operation_date>cutoff ||
       row.operation_date.slice(0,7)!==cutoff.slice(0,7) || !row.metallurgy_state) return {...empty,state:'conflict'};
    const key=row.operation_date+'|'+row.metallurgy_state;
    if(byShift.has(row.plant_shift_id) && byShift.get(row.plant_shift_id)!==key) return {...empty,state:'conflict'};
    byShift.set(row.plant_shift_id,key);
  }
  if(!rows.some(row=>row.operation_date===cutoff))return {...empty,state:'conflict'};
  return {state:'available',cutoff,days:new Set(rows.map(row=>row.operation_date)).size,shifts:byShift.size,
    assayed:[...byShift.values()].filter(value=>value.endsWith('|assayed')).length};
}

/** @param {number|null} count @param {unknown} error */
export function summarizeObservedPayables(count,error){
  return !error && typeof count==='number' && Number.isSafeInteger(count) && count>=0
    ? {state:'available',observedRows:count} : {state:'unavailable',observedRows:null};
}

/**
 * Require affirmative scope for every intake identity. Generated order numbers
 * do not distinguish historical UAT from operational evidence.
 * @param {Array<{intake_request_id?:string|null,pipeline_status?:string|null}>|null} rows
 * @param {number|null} count
 * @param {unknown} error
 * @param {Array<{id?:string|null,evidence_scope?:string|null}>|null} scopes
 */
export function summarizeScopedGanttPurchases(rows,count,error,scopes) {
  const unavailable={...summarizeGanttPurchases(null,null,true),excludedUatRequests:null};
  if(error||!Array.isArray(rows)||count!==rows.length||rows.length>500||!Array.isArray(scopes))return unavailable;
  /** @type {Map<string,string>} */
  const scopeMap=new Map();
  for(const scope of scopes){
    if(!scope.id||!scope.evidence_scope||!['uat','operational'].includes(scope.evidence_scope)||scopeMap.has(scope.id))return unavailable;
    scopeMap.set(scope.id,scope.evidence_scope);
  }
  const ids=new Set(rows.map(row=>row.intake_request_id));
  if(scopeMap.size!==ids.size||rows.some(row=>!row.intake_request_id||!scopeMap.has(row.intake_request_id)))return unavailable;
  const eligible=rows.filter(row=>row.intake_request_id&&scopeMap.get(row.intake_request_id)==='operational');
  const result=summarizeGanttPurchases(eligible,eligible.length,null);
  return {...result,excludedUatRequests:[...scopeMap.values()].filter(scope=>scope==='uat').length};
}
