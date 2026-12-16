/**
 * An active database status is not evidence of calendar validity.
 * Date semantics follow the Chilean operational day.
 * @param {Date} [instant]
 */
export function currentChileDate(instant = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant);
  const value = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** @param {unknown} date */
function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** Separate the operational calendar from the date of the selected closure.
 * @param {string|null|undefined} selectedDate
 * @param {string} currentDate
 * @returns {{currentDate:string,selectedDate:string}}
 */
export function resolveDailyProgramDates(selectedDate, currentDate) {
  if (!validDate(currentDate)) throw new Error('Invalid operational calendar date');
  if (selectedDate != null && !validDate(selectedDate)) throw new Error('Invalid selected closure date');
  return {currentDate, selectedDate:selectedDate ?? currentDate};
}

/**
 * @param {{period_start?: string | null, period_end?: string | null} | null} plan
 * @param {string} today
 * @returns {{status:'current'|'expired'|'upcoming'|'missing'|'invalid', evaluatedDate:string, canUseAsCurrent:boolean}}
 */
export function assessPlanPeriod(plan, today) {
  if (!validDate(today)) return { status: 'invalid', evaluatedDate: today, canUseAsCurrent: false };
  if (!plan) return { status: 'missing', evaluatedDate: today, canUseAsCurrent: false };
  const start = plan.period_start, end = plan.period_end;
  if (!validDate(start) || !validDate(end) || start > end) {
    return { status: 'invalid', evaluatedDate: today, canUseAsCurrent: false };
  }
  if (today < start) return { status: 'upcoming', evaluatedDate: today, canUseAsCurrent: false };
  if (today > end) return { status: 'expired', evaluatedDate: today, canUseAsCurrent: false };
  return { status: 'current', evaluatedDate: today, canUseAsCurrent: true };
}

/** Compare only explicit, identical mass bases; a source total is not an approved schedule.
 * @param {{amount:number,unit:string|null}|null|undefined} actual
 * @param {{amount:number,unit:string|null}|null|undefined} expected
 * @param {{amount:number,unit:string|null}|null|undefined} target
 * @param {{start:string|null,end:string|null,cutoff:string|null}} [period]
 * @returns {{gap:number|null,compliance:number|null,monthProgress:number|null,remaining:number|null,projection:{amount:number,elapsedDays:number,totalDays:number,unit:string,kind:'calendar_pace_scenario'}|null}}
 */
export function compareReportedExtraction(actual, expected, target, period) {
  const amount = (metric) => metric && typeof metric.amount === 'number' && Number.isFinite(metric.amount) && metric.amount >= 0 ? metric.amount : null;
  const basis = (metric) => {
    const unit = typeof metric?.unit === 'string' ? metric.unit.trim().toLocaleUpperCase('es-CL') : '';
    return ['TMH','TMS','TMS ESTÉRIL'].includes(unit) ? unit : null;
  };
  const compatible = (a,b) => amount(a) !== null && amount(b) !== null && basis(a) !== null && basis(a) === basis(b);
  const a = amount(actual), e = amount(expected), t = amount(target);
  const atCutoff = compatible(actual,expected);
  const atMonth = compatible(actual,target);
  const gap = atCutoff ? a-e : null;
  const compliance = atCutoff && e>0 ? a/e*100 : null;
  const monthProgress = atMonth && t>0 ? a/t*100 : null;
  const remaining = atMonth ? Math.max(0,t-a) : null;
  let projection = null;
  const date = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const ts=Date.parse(value+'T12:00:00Z');
    return Number.isFinite(ts)&&new Date(ts).toISOString().slice(0,10)===value?ts:null;
  };
  const start=date(period?.start), end=date(period?.end), cutoff=date(period?.cutoff);
  if(atMonth&&start!==null&&end!==null&&cutoff!==null&&start<=cutoff&&cutoff<end) {
    const elapsed=(cutoff-start)/86400000+1, total=(end-start)/86400000+1;
    if(elapsed>=2&&total>=28&&total<=31&&period.start.endsWith('-01')&&period.start.slice(0,7)===period.end.slice(0,7)&&new Date(end+86400000).getUTCDate()===1) {
      projection={amount:a/elapsed*total,elapsedDays:elapsed,totalDays:total,unit:actual.unit,kind:'calendar_pace_scenario'};
    }
  }
  return {gap,compliance,monthProgress,remaining,projection};
}

/** The calendar end is a scenario horizon, never a daily approved schedule.
 * @param {string|null|undefined} cutoff
 * @returns {string|null}
 */
export function extractionMonthEnd(cutoff) {
  if (!validDate(cutoff)) return null;
  const [year,month]=cutoff.split('-').map(Number);
  return new Date(Date.UTC(year,month,0,12)).toISOString().slice(0,10);
}
