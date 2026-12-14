// Align existing stock days and reconciled OCR shift evidence. No canonical writes.
const finite=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
const number=v=>{
  if(typeof v!=='string'||!/^\d+(?:[.,]\d+)?$/.test(v.trim()))return null;
  const n=Number(v.trim().replace(',','.'));
  return Number.isFinite(n)?n:null;
};
const round=v=>Math.round(v*1000)/1000;
const calendar=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const observed=r=>r.sourceRefs?.some(s=>number(s.treatedTmsRaw)!==null||number(s.headGradeRaw)!==null)===true;
const hasConflict=(r,f)=>r.conflictingFields?.includes(f)||r.ocrDisagreementFields?.includes(f);
function readShift(r){
  if(!r||r.structureReview||r.magnitudeAnomaly||r.originalUnit!=='TMS'||hasConflict(r,'treatedTms'))return null;
  const t=number(r.treatedTmsRaw);
  if(t===null||!r.sourceRefs?.some(s=>s.sha256&&number(s.treatedTmsRaw)===t))return null;
  const g=number(r.headGradeRaw);
  const grade=g!==null&&g<=100&&!hasConflict(r,'headGrade')&&r.sourceRefs.some(s=>s.sha256&&number(s.treatedTmsRaw)===t&&number(s.headGradeRaw)===g)?g:null;
  return {tons:t,grade};
}
/** @param {{state:string,revision?:string|null,document?:{source_file:string,source_file_sha256:string,period_start:string|null,period_end:string|null}|null}} stock */
export function buildPlantStockAlignment(stock,summary,evidence,canonicalRows=[]){
  const available=stock.state==='available'&&stock.document&&calendar(summary?.start)&&calendar(summary?.end)&&summary.start<=summary.end&&summary.start===stock.document.period_start&&summary.end===stock.document.period_end;
  const stockDays=new Map();
  if(available)for(const r of summary.daily??[])if(calendar(r.date)&&r.date>=summary.start&&r.date<=summary.end)stockDays.set(r.date,r);
  const byDay=new Map();
  for(const r of evidence?.items??[]){
    if(!calendar(r.operationDate)||!['A','B'].includes(r.shift)||!observed(r))continue;
    const rows=byDay.get(r.operationDate)??[];rows.push(r);byDay.set(r.operationDate,rows);
  }
  const registered=new Map();
  for(const r of canonicalRows){
    const shift=String(r.shift_code??'').trim().toUpperCase();
    if(!calendar(r.operation_date)||!['A','B'].includes(shift))continue;
    const set=registered.get(r.operation_date)??new Set();set.add(shift);registered.set(r.operation_date,set);
  }
  const dates=[...new Set([...stockDays.keys(),...byDay.keys(),...registered.keys()])].sort();
  const daily=dates.map(date=>{
    const s=stockDays.get(date),rows=byDay.get(date)??[];
    const shifts=['A','B'].map(code=>{
      const matches=rows.filter(r=>r.shift===code);return matches.length===1?readShift(matches[0]):null;
    });
    const usable=shifts.filter(v=>v!==null&&v.tons>0),complete=usable.length===2;
    const treatedTms=complete?round(usable.reduce((n,v)=>n+v.tons,0)):null;
    const total=complete?usable.reduce((n,v)=>n+v.tons,0):0;
    const headGradePct=complete&&total>0&&usable.every(v=>v.grade!==null)?round(usable.reduce((n,v)=>n+v.tons*v.grade,0)/total):null;
    const consumptionTons=finite(s?.consumptionTons);
    const observedShifts=new Set(rows.map(r=>r.shift)).size;
    return {date,openingTons:finite(s?.openingTons),transportedTons:finite(s?.transportedTons),consumptionTons,
      closingTons:finite(s?.plantStockTons),adjustmentTons:finite(s?.adjustmentTons),stockResidualTons:finite(s?.stockDelta),stockStatus:s?.status??null,
      observedShifts,usableShifts:usable.length,registeredShifts:registered.get(date)?.size??0,treatedTms,headGradePct,
      state:!available?'stock_unavailable':!s?'outside_stock_period':consumptionTons===null?'stock_missing':observedShifts===0?'evidence_missing':!complete?'review_required':'same_day_unverified',
      treatmentDeltaTons:null,stockUnit:'t',treatmentUnit:'TMS',independentReceiptVerified:false};
  });
  const overlap=daily.filter(r=>r.consumptionTons!==null&&r.observedShifts>0);
  return {stockState:stock.state,stockStart:available?summary.start:null,stockThrough:available?summary.end:null,stockSource:available?stock.document.source_file:null,stockRevision:available?stock.revision??null:null,
    evidenceThrough:[...byDay.keys()].sort().at(-1)??null,stockDays:stockDays.size,overlapDays:overlap.length,completeCandidateDays:overlap.filter(r=>r.usableShifts===2).length,
    selectedDate:overlap.at(-1)?.date??daily.at(-1)?.date??null,daily,
    // The current stock workbook declares t, not a verified dry-mass basis.
    // Never subtract unvalidated OCR TMS from consumption in this projection.
    comparisonBasis:'unverified_stock_mass_basis_and_ocr',approvedForCanonicalImport:false};
}
