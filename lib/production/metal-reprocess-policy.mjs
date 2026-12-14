import {createHash} from 'node:crypto';

export const REPROCESS_ORG='2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
export const REPROCESS_PROJECT='ttlptyheuqeotadtcbaw';
export const REPROCESS_REVISION='c3ffd750987ec523cbbba80cda886076df79e3fc';
export const REPROCESS_DIGEST='f581a91091dc2c616e602c49103290f6';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fail=()=>{throw new Error('manifest_invalid')};
export function reprocessDigest(entries) {
  return createHash('md5').update([...entries].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(e=>e.id+'|'+e.message_id+'|'+e.sha256).join('\n')).digest('hex');
}
export function verifyReprocessManifest(raw,org) {
  if(org!==REPROCESS_ORG||!object(raw)||raw.project!==REPROCESS_PROJECT||raw.organization_id!==org||
     raw.group!=='Planta Patagua'||raw.extractor_revision!==REPROCESS_REVISION||raw.original_scan_model!=='gpt-4o'||
     raw.manifest_md5!==REPROCESS_DIGEST||!Array.isArray(raw.attachments)||raw.attachments.length!==62)fail();
  const ids=new Set(),hashes=new Set();let bytes=0;
  const entries=raw.attachments.map(e=>{
    if(!object(e)||!UUID.test(e.id)||!HASH.test(e.sha256)||ids.has(e.id)||hashes.has(e.sha256)||
       !Number.isSafeInteger(e.message_id)||e.message_id<=0||e.scan_schema_version!==1||
       !Number.isSafeInteger(e.size_bytes)||e.size_bytes<12||e.size_bytes>6*1024*1024||
       typeof e.scanned_at!=='string'||!Number.isFinite(Date.parse(e.scanned_at))||
       typeof e.sent_date!=='string'||!/^2026-(?:10|11|12)-\d\d$/.test(e.sent_date)||e.sent_date>'2026-12-10')fail();
    ids.add(e.id);hashes.add(e.sha256);bytes+=e.size_bytes;
    return {id:e.id,message_id:e.message_id,sha256:e.sha256,size_bytes:e.size_bytes,scan_schema_version:e.scan_schema_version,scanned_at:e.scanned_at,sent_date:e.sent_date};
  });
  if(bytes!==11884370||reprocessDigest(entries)!==REPROCESS_DIGEST)fail();
  return entries.sort((a,b)=>b.sent_date.localeCompare(a.sent_date)||b.message_id-a.message_id);
}
// Recover the fixed historical cohort from source templates, not from a
// client-side upload. This selector is deliberately narrow: the complete
// baseline digest below is the authority, not a template match alone.
const LAW_HEADER_VARIANTS=[
  ['Ley Cu Total','Ley Cu Soluble','Observaciones'],
  ['Ley Cu° Total','Ley Cu Soluble','Observaciones'],
  ['Ley Cu* Total','Ley Cu Soluble','Observaciones'],
  ['Ley Cu° Total','Ley Cu Solu','Observaciones'],
  ['Ley Cu Total','Ley Cu Sol','Observaciones'],
  ['Ley Cu Total'],
  ['Ley Cu Total','Ley Soluble','Observaciones'],
  ['Ley Cu Total','Ley Cu Soluble'],
  ['Ley Cu Total','Ley Sol Total'],
  ['Ley Cu* Total','Ley Cu Solu','Observaciones'],
  ['Ley Cu°','Ley Cu Solu','Observaciones'],
  ['Ley Cu Total','Observaciones'],
].map(tail=>['Mina','N° Sacos','Nombre','Día',...tail]);
LAW_HEADER_VARIANTS.push(['Mina','Nº Sacos','Nombre','Día','Ley Cu* Total','Ley Cu Soluble','Observaciones']);
const LAW_HEADERS=new Set(LAW_HEADER_VARIANTS.map(h=>JSON.stringify(h)));
export const REPROCESS_BASELINE_DIGEST='cc50c6515c87768db57e1b9e9872d697cfcf3f8613ddeea4508a9e9ba96bb24a';
export function isRecoveryHeader(headers) {
  if(!Array.isArray(headers))return false;
  const text=JSON.stringify(headers).toLowerCase();
  return (text.includes('ley cabeza')&&text.includes('tratado'))||LAW_HEADERS.has(JSON.stringify(headers));
}
export function reprocessBaselineDigest(entries) {
  return createHash('sha256').update([...entries].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(e=>[e.id,e.message_id,e.sha256,e.size_bytes,Date.parse(e.scanned_at),e.scan_schema_version,e.sent_date].join('|')).join('\n')).digest('hex');
}
export function verifyRecoveredManifest(raw,org) {
  const entries=verifyReprocessManifest(raw,org);
  if(reprocessBaselineDigest(entries)!==REPROCESS_BASELINE_DIGEST)throw Error('manifest_recovery_conflict');
  return entries;
}
export function isBaselineMatch(row,entry,org,groupId) {
  return org===REPROCESS_ORG&&row?.organization_id===org&&row.group_id===groupId&&row.id===entry.id&&row.message_id===entry.message_id&&
    row.sha256===entry.sha256&&row.size_bytes===entry.size_bytes&&row.scan_model==='gpt-4o'&&
    row.scan_schema_version===entry.scan_schema_version&&Date.parse(row.scanned_at)===Date.parse(entry.scanned_at)&&
    row.download_status==='stored'&&row.scan_status==='review_ready'&&/^image\/(jpeg|png|webp)$/.test(row.mime_type)&&
    object(row.extraction_json)&&typeof row.storage_path==='string'&&row.storage_path.startsWith(org+'/'+groupId+'/')&&
    !row.storage_path.includes('..');
}
// A lock is never removed or retried. An abandoned attempt becomes an explicit
// review exception after a grace period longer than the 90s function limit.
export const REPROCESS_LOCK_GRACE_MS=5*60*1000;
export function reprocessProgress(entries,receipts,locks,lockCreatedAt={},nowMs=Date.now()) {
  const ids=new Set(entries.map(e=>e.id));
  if(new Set(receipts).size!==receipts.length||new Set(locks).size!==locks.length||
    receipts.some(id=>!ids.has(id)||!locks.includes(id))||locks.some(id=>!ids.has(id)))throw new Error('receipt_inventory_conflict');
  const done=new Set(receipts),claimed=new Set(locks);
  const unfinished=locks.filter(id=>!done.has(id));
  const quarantinedIds=unfinished.filter(id=>{
    const created=Date.parse(lockCreatedAt[id]??'');
    return Number.isFinite(created)&&Number.isFinite(nowMs)&&nowMs-created>=REPROCESS_LOCK_GRACE_MS;
  });
  const quarantined=new Set(quarantinedIds);
  const active=unfinished.filter(id=>!quarantined.has(id));
  const pending=entries.filter(e=>!claimed.has(e.id));
  return {total:entries.length,completed:done.size,completedIds:[...done],pendingCount:pending.length,quarantinedIds,blocked:active.length>0,blockedIds:active,next:active.length?null:pending[0]??null};
}
const arr=x=>Array.isArray(x)?x:[];
const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export function extractionMetrics(x) {
  let rows=0,widthErrors=0,formulaRows=0,mergedShiftRows=0;
  for(const t of arr(x?.tables)){
    const h=arr(t?.headers).map(norm),i=h.findIndex(v=>/^turnos?$/.test(v));
    for(const row of arr(t?.rows)){
      rows++;
      if(!Array.isArray(row)||row.length!==h.length)widthErrors++;
      if(arr(row).some(v=>/#\s*[¡!]?(?:DIV\/0|REF|VALUE|VALOR|N\/A|NUM|NAME|NOMBRE|NULL|NULO)/i.test(String(v??''))))formulaRows++;
      if(i>=0){const a=norm(row?.[i]).toUpperCase(),b=norm(row?.[i+1]).toUpperCase();
        if(/^(?:A\s*[/+&-]?\s*B|B\s*[/+&-]?\s*A)$/.test(a)||(['A','B'].includes(a)&&['A','B'].includes(b)&&a!==b&&(!h[i+1]||/humedad/.test(h[i+1]))))mergedShiftRows++;
      }
    }
  }
  return {rows,widthErrors,formulaRows,mergedShiftRows,partial:x?.partial_due_to_limits===true};
}
export function compareExtractions(before,after) {
  const a=arr(before?.tables),b=arr(after?.tables),tables=[];
  for(let i=0;i<Math.max(a.length,b.length);i++){
    const l=a[i],r=b[i];
    const comparable=l&&r&&JSON.stringify(l.headers)===JSON.stringify(r.headers)&&arr(l.rows).length===arr(r.rows).length&&arr(l.rows).every((row,j)=>Array.isArray(row)&&Array.isArray(r.rows[j])&&row.length===r.rows[j].length&&row.length===arr(l.headers).length);
    if(!comparable){tables.push({tableIndex:i,state:'structure_changed',differences:null});continue;}
    const differences=[];
    for(let j=0;j<l.rows.length;j++)for(let k=0;k<l.rows[j].length;k++)if(l.rows[j][k]!==r.rows[j][k])differences.push({rowIndex:j,columnIndex:k,before:l.rows[j][k],after:r.rows[j][k]});
    tables.push({tableIndex:i,state:'positional_only',differences});
  }
  return {before:extractionMetrics(before),after:extractionMetrics(after),tables,publicationAllowed:false};
}
