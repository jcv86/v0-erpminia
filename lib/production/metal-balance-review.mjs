// Read-only reconciliation. A matching subtotal checks arithmetic, not authority.
const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const blank = v => v == null || String(v).trim() === '';
const numeric = v => {
  const s = String(v ?? '').trim();
  return /^\d+(?:[.,]\d+)?$/.test(s) && Number.isFinite(Number(s.replace(',', '.'))) ? Number(s.replace(',', '.')) : null;
};
const milli = v => { const n = numeric(v); return n !== null && Number.isSafeInteger(Math.round(n * 1000)) && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6 ? Math.round(n * 1000) : null; };
const fields = ['treatedTms', 'headGrade', 'concentrateGrade', 'tailGrade', 'reportedRecovery'];
const formulaError = v => /#\s*[¡!]?(?:DIV\/0|REF|VALUE|VALOR|N\/A|NUM|NAME|NOMBRE|NULL|NULO)/i.test(String(v ?? ''));
function recovery(v) {
  const { headGrade: h, concentrateGrade: c, tailGrade: t } = v;
  if (h === null || c === null || t === null || !(0 <= t && t < h && h < c && c <= 100)) return null;
  return Math.round(10000 * (h - t) * c / (h * (c - t))) / 100;
}
// Require unique physical column roles. Never guess a missing subcolumn from
// surrounding values, or silently pick the first of duplicated headings.
function columnMap(h) {
  const unique = predicate => {
    const matches = h.map((value,index)=>predicate(value)?index:-1).filter(index=>index>=0);
    return matches.length===1?matches[0]:-1;
  };
  const ix={date:unique(v=>v==='fecha'),day:unique(v=>v==='dia'),shift:unique(v=>/^turnos?$/.test(v)),treatedTms:unique(v=>/tratado/.test(v)&&/tms/.test(v)),headGrade:unique(v=>/ley cabeza/.test(v)),concentrateGrade:unique(v=>/ley concent/.test(v)),tailGrade:unique(v=>/ley rel[ae]ve/.test(v)),reportedRecovery:unique(v=>/recup.*teor/.test(v))};
  const required=[ix.date,ix.shift,...fields.map(f=>ix[f])];
  return required.some(index=>index<0)||new Set(required).size!==required.length?null:ix;
}
function combinedShift(r,h,ix) {
  const shift=norm(r[ix.shift]).toUpperCase();
  const next=norm(r[ix.shift+1]).toUpperCase();
  const nextHeader=h[ix.shift+1]??'';
  return /^(?:A\s*[/+&-]?\s*B|B\s*[/+&-]?\s*A)$/.test(shift) ||
    (['A','B'].includes(shift)&&['A','B'].includes(next)&&shift!==next&&(!nextHeader||/humedad/.test(nextHeader)));
}
function dateOK(v) {
  return typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v+'T00:00:00Z').toISOString().slice(0,10) === v;
}
export function reconcileMetalBalance(documents, month) {
  const groups = new Map(), checks = [], unresolved = [];
  const seen = new Set();
  const ordered = [...documents].sort((a,b)=>String(a.sentAt).localeCompare(String(b.sentAt)) || a.messageId-b.messageId || String(a.id).localeCompare(String(b.id)));
  for (const doc of ordered) {
    if (!doc.sourceGroup || !doc.sha256 || !dateOK(doc.sentDate)) continue;
    const sourceKey = JSON.stringify([doc.sourceGroup,doc.sha256]);
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    for (const table of doc.tables.filter(t=>t.kind==='balance')) {
      const h=table.headers.map(norm);
      const ix=columnMap(h);
      const ref = row => ({attachmentId:doc.id,messageId:doc.messageId,sentAt:doc.sentAt,tableIndex:table.tableIndex,rowIndex:row.rowIndex});
      if (!ix) { unresolved.push({...ref({rowIndex:-1}),reason:'estructura sin columnas inequívocas'}); continue; }
      const truncated=doc.partialDueToLimits===true;
      let previous=null, section=0, sums=[], incomplete=truncated;
      for (const row of table.rows) {
        const r=row.cells, shift=norm(r[ix.shift]).toUpperCase(), exact=r.length===h.length;
        // A row with the wrong physical width is never read by positional
        // indices, including a subtotal. Keep the source row for review.
        if (!exact || combinedShift(r,h,ix)) {
          if (!r.every(blank)) {
            unresolved.push({...ref(row),reason:!exact?'columnas desplazadas':'turnos A/B combinados en una fila'});
            incomplete=true;
          }
          previous=null;
          continue;
        }
        const tons=milli(r[ix.treatedTms]);
        if (!['A','B'].includes(shift)) {
          if (tons!==null && blank(r[ix.shift])) {
            const sum=sums.reduce((a,b)=>a+b,0), delta=sum-tons;
            checks.push({...ref(row),section,reportedTms:tons/1000,sumTms:sums.length?sum/1000:null,deltaTms:sums.length?delta/1000:null,status:!blank(r[ix.date])?'role_review':incomplete||!sums.length||r.some(formulaError)?'coverage_review':delta===0?'arithmetic_match':'mismatch'});
            sums=[];incomplete=truncated;section++;
          } else if (!r.every(blank)) incomplete=true;
          previous=null; continue;
        }
        const values=Object.fromEntries(fields.map(f=>[f,numeric(r[ix[f]])]));
        const populated=fields.some(f=>!blank(r[ix[f]]));
        if (!fields.some(f=>values[f]!==null)) {
          // A formatted future/empty shift or formula-only row is not
          // evidence of measured production, even when its date is in range.
          if (populated||r.some(formulaError)) {
            unresolved.push({...ref(row),reason:r.some(formulaError)?'plantilla con error de fórmula sin mediciones':'fila sin mediciones numéricas'});
            incomplete=true;
          }
          previous=null;
          continue;
        }
        const explicit=dateOK(row.candidateDate)&&!blank(r[ix.date])?row.candidateDate:null;
        const paired=!explicit && exact && shift==='B' && blank(r[ix.date]) && (ix.day<0||blank(r[ix.day])) && previous?.shift==='A' && previous.explicit && previous.exact && previous.rowIndex+1===row.rowIndex;
        const date=explicit || (paired?previous.explicit:null);
        const pairConflict=shift==='B'&&explicit&&previous?.shift==='A'&&previous.explicit&&previous.rowIndex+1===row.rowIndex&&explicit!==previous.explicit;
        previous={shift,explicit,exact,rowIndex:row.rowIndex};
        if (tons!==null && exact) sums.push(tons); else if(populated) incomplete=true;
        if (!populated) continue; // template placeholders do not prove a zero or a shift.
        if (!date || date>doc.sentDate || !exact) { unresolved.push({...ref(row),reason:!exact?'columnas desplazadas':!date?'fecha de turno no resuelta':'fecha posterior al envío'}); continue; }
        if (date.slice(0,7)!==month) continue;
        const derivedRecovery=recovery(values), issues=[];
        if (truncated) issues.push('extracción parcial por límites');
        if (paired) issues.push('fecha compartida candidata');
        if (pairConflict) issues.push('fecha A/B contradictoria');
        if (fields.some(f=>values[f]===null)) issues.push('medición incompleta');
        if (r.some(formulaError)) issues.push('error de fórmula');
        if (derivedRecovery===null || values.treatedTms===null) issues.push('base de cálculo incompleta o inválida');
        if (derivedRecovery!==null && values.reportedRecovery!==null && Math.abs(derivedRecovery-values.reportedRecovery)>0.02) issues.push('recuperación no coincide');
        const key=JSON.stringify([doc.sourceGroup,date,shift]);
        if(!groups.has(key))groups.set(key,{date,shift,sourceGroup:doc.sourceGroup,versions:[]});
        groups.get(key).versions.push({...ref(row),values,derivedRecovery,issues});
      }
    }
  }
  const turns=[...groups.values()].map(g=>{
    const versions=g.versions, latest=versions.at(-1), issues=[...latest.issues];
    if(fields.some(f=>new Set(versions.map(v=>v.values[f]).filter(v=>v!==null)).size>1))issues.push('versiones con diferencias');
    if(new Set(versions.map(v=>v.attachmentId)).size<versions.length)issues.push('filas repetidas en la misma fuente');
    return {...g,latest,issues};
  });
  const signatures=new Map();
  for(const turn of turns){const v=turn.latest.values;if(fields.slice(0,4).some(f=>v[f]===null))continue;const key=JSON.stringify([turn.sourceGroup,...fields.slice(0,4).map(f=>v[f])]);if(!signatures.has(key))signatures.set(key,[]);signatures.get(key).push(turn);}
  for(const repeats of signatures.values())if(repeats.length>1)for(const t of repeats)t.issues.push('misma medición en otro turno');
  // Missing counterpart stays visible; do not invent days outside observed report dates.
  const observed=new Map(turns.map(t=>[JSON.stringify([t.sourceGroup,t.date]),t]));
  for(const t of observed.values())for(const shift of ['A','B'])if(!groups.has(JSON.stringify([t.sourceGroup,t.date,shift])))turns.push({sourceGroup:t.sourceGroup,date:t.date,shift,versions:[],latest:null,issues:['sin medición atribuible']});
  const streamIds=new Map();
  const result=turns.sort((a,b)=>a.date.localeCompare(b.date)||a.shift.localeCompare(b.shift)||a.sourceGroup.localeCompare(b.sourceGroup)).map(({sourceGroup,...t})=>{if(!streamIds.has(sourceGroup))streamIds.set(sourceGroup,streamIds.size+1);return {...t,sourceSeries:streamIds.get(sourceGroup)};});
  return {turns:result,checks,unresolved,publicationAllowed:false};
}
