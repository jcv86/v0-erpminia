// Read-only reconciliation of one canonical weekly stock source.
// Consumption is signed in the source. A balanced workbook is not independent receipt evidence.
export const MINE_STOCK_TYPES = [
  { key: 'peumo', name: 'Peumo', recordType: 'stock_week_extraction_peumo' },
  { key: 'don_jaime', name: 'Don Jaime', recordType: 'stock_week_extraction_don_jaime' },
];
export const STOCK_RECORD_TYPES = [
  ...MINE_STOCK_TYPES.map(mine => mine.recordType),
  'stock_week_transport_total', 'stock_week_consumption_plant',
  'stock_week_net_change', 'stock_plant_balance_snapshot', 'stock_week_initial_balance_source',
];
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const nonnegative = value => value !== null && value >= 0 ? value : null;
export const isCalendarDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const previousDate = date => new Date(Date.parse(date + 'T12:00:00Z') - 86400000).toISOString().slice(0,10);
const round = value => { const rounded = Math.round(value * 1000) / 1000; return Object.is(rounded,-0) ? 0 : rounded; };
const difference = (a, b) => a === null || b === null ? null : round(a - b);
/** @param {string | null} [requestedDate] */
function reconcileWeek(rows, document, requestedDate = null) {
  const cutoff = document?.period_end ?? null;
  const start = document?.period_start ?? null;
  const weekEnd = isCalendarDate(start) ? new Date(Date.parse(start + 'T12:00:00Z') + 6 * 86400000).toISOString().slice(0, 10) : null;
  const inPeriod = date => isCalendarDate(date) && isCalendarDate(cutoff) && date <= cutoff && (!start || date >= start) && (!weekEnd || date <= weekEnd);
  const unique = type => {
    const matches = rows.filter(row => row.record_type === type);
    if (matches.length !== 1) return null;
    const row = matches[0], v = record(row.normalized_values);
    return v.unit === 't' && v.cutoff === cutoff && (!v.week_start || v.week_start === start) ? row : null;
  };
  const dailyMap = type => record(record(unique(type)?.normalized_values).daily_actual_through_cutoff);
  const daily = (type, date) => date && inPeriod(date) ? number(dailyMap(type)[date]) : null;
  const dates = [...new Set(MINE_STOCK_TYPES.flatMap(mine => Object.keys(dailyMap(mine.recordType)))
    .concat(Object.keys(dailyMap('stock_plant_balance_snapshot'))))]
    .filter(date => inPeriod(date) && (MINE_STOCK_TYPES.some(m => daily(m.recordType,date) !== null) || daily('stock_plant_balance_snapshot',date) !== null))
    .sort();
  const date = requestedDate ?? dates.at(-1) ?? null;
  const source = type => {
    const row = unique(type);
    return row && document ? {
      file: document.source_file, sha256: document.source_file_sha256,
      sheet: row.source_sheet ?? null, row: row.source_row ?? null, cutoff,
    } : null;
  };
  const mines = MINE_STOCK_TYPES.map(mine => ({
    ...mine, dailyTons: nonnegative(daily(mine.recordType,date)), source: source(mine.recordType),
  }));
  const transport = nonnegative(daily('stock_week_transport_total', date));
  const signedConsumption = daily('stock_week_consumption_plant', date);
  const consumption = signedConsumption !== null && signedConsumption <= 0 ? -signedConsumption : null;
  const closingReported = nonnegative(daily('stock_plant_balance_snapshot',date));
  const initial = record(unique('stock_week_initial_balance_source')?.normalized_values);
  const opening = date && inPeriod(date) ? (
    date === start && initial.week_start === start
      ? nonnegative(number(initial.value))
      : nonnegative(daily('stock_plant_balance_snapshot',previousDate(date)))
  ) : null;
  const openingSource = date && date === start ? source('stock_week_initial_balance_source') : source('stock_plant_balance_snapshot');
  const calculatedChange = transport === null || consumption === null ? null : round(transport - consumption);
  const reportedChange = daily('stock_week_net_change',date);
  const closingCalculated = opening === null || calculatedChange === null ? null : round(opening + calculatedChange);
  const mineTotal = mines.every(mine => mine.dailyTons !== null) ? round(mines.reduce((sum,mine)=>sum+mine.dailyTons,0)) : null;
  const deltas = {
    transport: difference(transport,mineTotal),
    change: difference(calculatedChange,reportedChange),
    stock: difference(closingCalculated,closingReported),
  };
  const status = Object.values(deltas).some(value => value !== null && value !== 0)
    ? 'difference' : Object.values(deltas).every(value => value === 0) ? 'source_balanced' : 'pending_evidence';
  return { date, dates, mines, balance: {
    status, opening, transport, consumption, reportedChange, calculatedChange, closingCalculated, closingReported, deltas,
    sources: {
      opening: opening === null ? null : openingSource, transport: source('stock_week_transport_total'),
      consumption: source('stock_week_consumption_plant'), change: source('stock_week_net_change'),
      closing: source('stock_plant_balance_snapshot'),
    },
    scope: 'PLANTA', independentReceiptVerified: false,
  }};
}

/** Reuse the same weekly reconciliation for each sheet of an immutable source.
 *  An overlap is ambiguous, not an invitation to pick a favorable result.
 *  Expose opening adjustments separately from daily operating flows.
 *  @param {string | null} [requestedDate] */
export function reconcileStockDay(rows, document, requestedDate = null) {
  const bySheet = new Map();
  for (const row of rows) {
    if (!row.source_sheet) continue;
    const group = bySheet.get(row.source_sheet) ?? [];
    group.push(row);
    bySheet.set(row.source_sheet, group);
  }
  const groups = [];
  for (const group of bySheet.values()) {
    const opening = group.filter(row => row.record_type === 'stock_week_initial_balance_source');
    const explicitStarts = [...new Set(group.map(row => record(row.normalized_values).week_start).filter(Boolean))];
    if (explicitStarts.length > 1 || opening.length > 1) continue;
    const start = explicitStarts[0] ?? document?.period_start ?? null;
    if (!isCalendarDate(start)) continue;
    const weeklyDocument = { ...document, period_start: start };
    const preview = reconcileWeek(group, weeklyDocument);
    groups.push({ group, document: weeklyDocument, dates: preview.dates });
  }
  const dates = [...new Set(groups.flatMap(group => group.dates))]
    .filter(date => !document?.period_start || date >= document.period_start).sort();
  const date = requestedDate ?? dates.at(-1) ?? null;
  const validDate = isCalendarDate(date) && (!document?.period_start || date >= document.period_start) && date <= document?.period_end;
  const matches = groups.filter(group => group.dates.includes(date) || (requestedDate && date === group.document.period_start));
  if (!validDate || matches.length !== 1) {
    const missing = reconcileWeek([], document, date);
    return { ...missing, dates, balance: { ...missing.balance, continuity: null } };
  }
  const match = matches[0];
  const result = reconcileWeek(match.group, match.document, date);
  const previous = previousDate(date);
  const previousGroups = groups.filter(group => group.dates.includes(previous));
  const previousClose = previousGroups.length === 1
    ? reconcileWeek(previousGroups[0].group, previousGroups[0].document, previous).balance.closingReported
    : null;
  const adjustment = difference(result.balance.opening, previousClose);
  const continuity = adjustment === null ? null : {
    previousClosing: previousClose,
    currentOpening: result.balance.opening,
    adjustment,
    requiresReview: adjustment !== 0,
  };
  return { ...result, dates, balance: { ...result.balance, continuity } };
}

/** A navigation index derived from the existing balance; no independent stock calculation.
 * @param {string[]} dates
 * @returns {{date:string,peumoTons:number|null,donJaimeTons:number|null,closingTons:number|null,status:'source_balanced'|'difference'|'pending_evidence',adjustment:number|null,needsReview:boolean}[]}
 */
export function buildDailyClosureHistory(rows, document, dates) {
  return dates.map(date => {
    const day = reconcileStockDay(rows, document, date);
    const balance = day.balance;
    const continuity = balance.continuity;
    const needsReview = balance.status !== 'source_balanced' || Boolean(continuity?.requiresReview);
    return {
      date,
      peumoTons: day.mines.find(mine => mine.key === 'peumo')?.dailyTons ?? null,
      donJaimeTons: day.mines.find(mine => mine.key === 'don_jaime')?.dailyTons ?? null,
      closingTons: balance.closingReported,
      status: balance.status,
      adjustment: continuity?.adjustment ?? null,
      needsReview,
    };
  });
}

// Calendar-bounded rollup over the SAME daily reconciler. No summing weekly totals,
// no replacement of a blank source cell with zero, no inferred receipt.
export function summarizeStockPeriod(rows, document) {
  const start = document?.period_start ?? null, end = document?.period_end ?? null;
  const dates = [];
  if (isCalendarDate(start) && isCalendarDate(end) && start <= end) {
    const span = Math.round((Date.parse(end+'T12:00:00Z')-Date.parse(start+'T12:00:00Z'))/86400000)+1;
    if(span <= 366) for(let i=0;i<span;i++) dates.push(new Date(Date.parse(start+'T12:00:00Z')+i*86400000).toISOString().slice(0,10));
  }
  const daily = dates.map(date => {
    const result = reconcileStockDay(rows,document,date), b=result.balance;
    return {date,peumoTons:result.mines[0]?.dailyTons??null,donJaimeTons:result.mines[1]?.dailyTons??null,
      transportedTons:b.transport,consumptionTons:b.consumption,openingTons:b.opening,plantStockTons:b.closingReported,
      adjustmentTons:b.continuity?.adjustment??null,status:b.status,stockDelta:b.deltas.stock,
      independentReceiptVerified:false};
  });
  const sum = (key, input=daily) => input.length && input.every(row=>number(row[key])!==null)
    ? round(input.reduce((total,row)=>total+row[key],0)) : null;
  const openingTons=daily[0]?.openingTons??null, closingTons=daily.at(-1)?.plantStockTons??null;
  const transportTons=sum('transportedTons'), consumptionTons=sum('consumptionTons');
  const adjustmentsTons=daily.length===1?0:sum('adjustmentTons',daily.slice(1));
  const residualTons=[openingTons,closingTons,transportTons,consumptionTons,adjustmentsTons].every(v=>v!==null)
    ? round(closingTons-openingTons-transportTons+consumptionTons-adjustmentsTons) : null;
  return {start,end,daily,expectedDays:dates.length,balancedDays:daily.filter(row=>row.status==='source_balanced').length,
    peumoTons:sum('peumoTons'),donJaimeTons:sum('donJaimeTons'),transportTons,consumptionTons,openingTons,closingTons,
    adjustmentsTons,residualTons,exceptions:daily.filter(row=>row.status!=='source_balanced'||(row.adjustmentTons!==null&&row.adjustmentTons!==0)).map(row=>({date:row.date,status:row.status,adjustmentTons:row.adjustmentTons})),
    source:document?.source_file??null,independentReceiptVerified:false};
}
