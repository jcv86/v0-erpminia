// Prepare OCR evidence for the existing shift reconciliation. Never promote it.
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9%]+/g,' ').trim();
const str=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const day=v=>{
  const s=str(v),m=s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  const d=m?`${m[3]}-${m[2]}-${m[1]}`:s;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d+'T00:00:00Z')))return null;
  return new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d?d:null;
};
const receiptDay=r=>{
  if(r.whatsapp_sent_date_cl)return day(r.whatsapp_sent_date_cl);
  if(!r.source_occurred_at||!Number.isFinite(Date.parse(r.source_occurred_at)))return null;
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(r.source_occurred_at));
};
const fieldIndex=(h,re)=>{
  const matches=h.flatMap((v,i)=>re.test(v)?[i]:[]);
  return matches.length===1?matches[0]:-1;
};
const sourceKey=r=>`${r.attachment_id}|${r.table_index}|${r.row_index}`;
export function preparePlantSourceRows(rows){
  const unique=new Map();
  for(const r of rows){
    if(!r?.attachment_id||!Number.isSafeInteger(r.table_index)||!Number.isSafeInteger(r.row_index)||!Array.isArray(r.headers)||!Array.isArray(r.source_cells))continue;
    const h=r.headers.map(norm);
    if(!h.some(v=>/^tratado\b/.test(v))||!h.some(v=>/^ley cabeza\b/.test(v)))continue;
    unique.set(sourceKey(r),r);
  }
  const sorted=[...unique.values()].sort((a,b)=>a.attachment_id.localeCompare(b.attachment_id)||a.table_index-b.table_index||a.row_index-b.row_index);
  const previous=new Map();
  return sorted.map(r=>{
    const h=r.headers.map(norm),c=r.source_cells,table=`${r.attachment_id}|${r.table_index}`;
    const prior=previous.get(table);
    const t=fieldIndex(h,/^tratado tms$/),g=fieldIndex(h,/^ley cabeza %$/);
    const aligned=h.length===c.length&&h[0]==='fecha'&&h[1]==='dia'&&['','turno','turnos'].includes(h[2])&&t>=3&&g>=3;
    const shift=aligned?str(c[2]).toUpperCase():'';
    const explicit=aligned?day(c[0]):null;
    const inherited=aligned&&shift==='B'&&!str(c[0])&&prior?.row===r.row_index-1&&prior.shift==='A'?prior.explicit:null;
    const operation=explicit||inherited||null;
    previous.set(table,{row:r.row_index,shift,explicit});
    const received=receiptDay(r),future=Boolean(operation&&received&&operation>received);
    const readable=aligned&&received!==null&&!future;
    const get=re=>{const i=fieldIndex(h,re);return i>=3?str(c[i]):'';};
    const cells=[operation,str(c[1]),shift,...(readable?[
      get(/^humedad(?: %)?$/),str(c[t]),str(c[g]),get(/^ley (?:concent|concentrado|concert) %$/),get(/^ley relave %$/),get(/^recup(?:eracion)? teorica(?: %)?$/),get(/^conc humedo tmh$/),
    ]:Array(7).fill(''))];
    return {...r,source_cells:cells,resolved_sample_date:operation,
      date_resolution:!aligned?'structure_review':future?'future_template':explicit?'explicit_date':inherited?'inherited_from_preceding_dated_row':'unresolved',
      structure_review:!aligned,approved_for_canonical_import:false};
  });
}
