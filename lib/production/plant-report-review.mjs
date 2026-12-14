// Read-only candidate routing of archived extraction; never promotes an operational fact.
import {reconcileMetalBalance} from './metal-balance-review.mjs';
const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const array = x => Array.isArray(x) ? x : [];
export const plantReviewFamilies = ['Chancado','Molienda','Flotación','Leyes y balance','Relaves','Filtrado y secado','Cruce de familias'];
export function classifyPlantReport(extraction) {
  const fields = array(extraction?.fields).filter(f => f && /fecha|turno|molino|chancador|ley cabeza|ley cu|recup|relave|flotaci|filtro/.test(norm(f.label)));
  const title = norm(String(extraction?.document_kind ?? '')+' '+String(extraction?.transcription ?? '').slice(0,450));
  const h = norm(JSON.stringify(array(extraction?.tables).map(t=>t?.headers)))+' '+norm(JSON.stringify(fields.map(f=>f.label)));
  const f=[];
  if ((/chancado terciario|chancador i y ii|chancador i y  ii|chancador primario|chancador secundario/.test(title)&&/polin|lubrica|tolva|horometro|muela/.test(title+' '+h))||(/chancador/.test(h)&&/tolva|polin|lubrica|muela|horometro/.test(h))) f.push('Chancado');
  if ((/control de ciclon|control ciclon|control de ciclones|control de temperatura.*molino|temperatura.*molino/.test(title)&&/hora|psi|solido|reductor/.test(h))||(/molino/.test(h)&&(/psi/.test(h)&&/solido|malla/.test(h)||/temperatura|reductor|munon/.test(h)&&/hora/.test(h)))) f.push('Molienda');
  if ((/entrega.{0,20}turno.{0,35}flotacion|control.{0,25}flotacion/.test(title)&&/celda|reactivo|ph|espuma|aire/.test(title+' '+h))||(/flotacion/.test(h)&&/celda|reactivo|ph|espuma/.test(h))) f.push('Flotación');
  if ((/ley cu total|ley cu solu|ley de cu|ley cabeza|ley relave|ultimas leyes|balance metalurgico|recup(?:eracion)? teorica|tratado tms/.test(h)||/ultimas leyes de planta|balance metalurgico/.test(title))&&(/ley|cu|recup|tratado/.test(h)&&/saco|muestra|solu|total|cabeza|relave|concentrado|tratado|recup/.test(h))) f.push('Leyes y balance');
  if (/informe diario.{0,30}tranque|tranque relave javito/.test(title)&&/solido|rebalse|reblase|descarga|ciclon|sector playa/.test(title+' '+h)||/relave total/.test(h)&&/solido/.test(h)&&/rebalse|reblase|descarga/.test(h)) f.push('Relaves');
  if (/entrega.{0,15}turno.{0,15}filtro|humedades de prueba.*filtro|filtro y secado/.test(title)&&/lona|bomba|humed|motor|rpm|seco/.test(title+' '+h)||/humedo/.test(h)&&/seco/.test(h)&&/humedad/.test(h)&&/filtro/.test(title+' '+h)) f.push('Filtrado y secado');
  return f.length===1?f[0]:f.length>1?'Cruce de familias':null;
}
export function strictReportDate(value) {
  const s=String(value??'').trim();
  const m=/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/.exec(s);
  const d=m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:/^20\d\d-\d\d-\d\d$/.test(s)?s:null;
  return d&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d?d:null;
}
export function chileDate(value) {
  if (!value||!Number.isFinite(Date.parse(value))) return null;
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value)).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function projectPlantReportReview({messages,attachments,organizationId,allowedGroupIds,month,scope='plant'}) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||!['plant','chemistry'].includes(scope)) throw Error('invalid_review_scope');
  const allowed=new Set(allowedGroupIds);
  const source=new Map(messages.filter(m=>m.organization_id===organizationId&&allowed.has(m.group_id)&&chileDate(m.occurred_at)?.startsWith(month+'-')).map(m=>[m.id,m]));
  const counts={images:0,extracted:0,manual:0,unclassified:0,otherMedia:0,unavailableMedia:0};
  const docs=[];const seenHashes=new Set();const seenIds=new Set();
  for (const a of attachments) {
    const m=source.get(a.message_id);
    if (!m||a.organization_id!==organizationId||a.group_id!==m.group_id||seenIds.has(a.id)) continue;
    seenIds.add(a.id);
    if (!/^image\/(jpeg|png|webp)$/.test(a.mime_type||'')) {counts.otherMedia++;if(a.download_status!=='stored')counts.unavailableMedia++;continue;}
    counts.images++;
    if(a.download_status!=='stored'||a.scan_status!=='review_ready'||!a.storage_path?.startsWith(organizationId+'/')||!/^[a-f0-9]{64}$/i.test(a.sha256||'')){counts.manual++;continue;}
    counts.extracted++;
    const x=a.extraction_json;const family=classifyPlantReport(x);
    if(!family){counts.unclassified++;continue;}
    if(scope==='chemistry'&&family!=='Leyes y balance')continue;
    const sentDate=chileDate(m.occurred_at);
    const dates=[...new Set(array(x?.fields).filter(f=>/^(fecha|fecha del reporte|fecha de reporte|fecha de turno|fecha del turno)$/.test(norm(f?.label).trim())).map(f=>strictReportDate(f.value)).filter(Boolean))];
    const headerDate=dates.length===1?dates[0]:null;
    const duplicate=seenHashes.has(a.sha256);seenHashes.add(a.sha256);
    const tables=array(x?.tables).map((t,tableIndex)=>{
      const headers=array(t?.headers).map(v=>String(v??''));const h=headers.map(norm);
      const balance=h.some(v=>v.includes('ley cabeza'))&&h.some(v=>/tratado|ley relave|recup/.test(v));
      const laws=h.some(v=>/ley cu total/.test(v))&&h.some(v=>/ley cu sol/.test(v));
      const dateIndex=h.findIndex(v=>/^(fecha|dia|fecha de muestra)$/.test(v.trim()));
      const shiftIndex=h.findIndex(v=>/^turnos?$/.test(v.trim()));
      const rows=array(t?.rows).map((raw,rowIndex)=>{
        const cells=array(raw).map(v=>v==null?null:String(v));
        const issues=[];if(!Array.isArray(raw)||cells.length!==headers.length||!headers.length)issues.push('columnas');
        if(cells.some(v=>/#(?:DIV\/0!|REF!|VALUE!|N\/A|NUM!|NAME\?|NULL!)/i.test(v??'')))issues.push('formula');
        const candidateDate=dateIndex>=0?strictReportDate(cells[dateIndex]):headerDate;
        if(!candidateDate)issues.push('fecha');else if(candidateDate>sentDate)issues.push('fecha posterior al envío');else if(candidateDate.slice(0,7)!==month)issues.push('otro período');
        if(cells.some(v=>v==null||!v.trim()))issues.push('celdas vacías');
        return {rowIndex,cells,candidateDate,shift:shiftIndex>=0?cells[shiftIndex]??null:null,issues};
      });
      return {tableIndex,kind:balance?'balance':laws?'leyes':'other',headers,rows};
    });
    docs.push({id:a.id,messageId:m.id,family,sentDate,documentDateCandidate:headerDate,duplicate,partialDueToLimits:x?.partial_due_to_limits===true,rows:tables.reduce((n,t)=>n+t.rows.length,0),tables});
  }
  const families=plantReviewFamilies.filter(f=>scope==='plant'||f==='Leyes y balance').map(f=>({family:f,documents:docs.filter(d=>d.family===f).length,rows:docs.filter(d=>d.family===f).reduce((n,d)=>n+d.rows,0)}));
  const hashes=new Map(attachments.filter(a=>a.organization_id===organizationId).map(a=>[a.id,a.sha256]));
  const balanceReview=reconcileMetalBalance(docs.filter(d=>d.family==='Leyes y balance').map(d=>({...d,sourceGroup:source.get(d.messageId)?.group_id,sha256:hashes.get(d.id),sentAt:source.get(d.messageId)?.occurred_at})),month);
  return {month,scope,sourceMessages:source.size,counts,families,documents:docs,rows:docs.reduce((n,d)=>n+d.rows,0),balanceReview,publicationAllowed:false};
}
