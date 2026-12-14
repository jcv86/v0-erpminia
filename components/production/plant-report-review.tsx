'use client';
import {Fragment,useState} from 'react';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {chileDate} from '@/lib/production/plant-report-review.mjs';
import type {PlantReviewProjection,PlantReviewScope,PlantReviewDocument} from '@/lib/production/plant-report-review.mjs';
import type {BalanceReview} from '@/lib/production/metal-balance-review.mjs';

type Data=PlantReviewProjection & {sourceAvailable:boolean};
const fetcher=async(url:string):Promise<Data>=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const payload=await response.json().catch(()=>null);
  if(!response.ok||!Array.isArray(payload?.documents)||payload.publicationAllowed!==false)
    throw Error(response.status===403?'Sin acceso a los documentos operacionales de Planta.':payload?.error||'No fue posible consultar los reportes.');
  return payload;
};
const format=(n:number)=>n.toLocaleString('es-CL');
const date=(d:string|null)=>d?d.split('-').reverse().join('-'):'Sin fecha resuelta';
function ReportDetail({document}:{document:PlantReviewDocument}){
  return <div className="space-y-4 border-t py-3">
    <p className="text-xs text-muted-foreground">Fuente #{document.messageId} · {document.duplicate?'Original repetido; conservar evidencia, no sumar.':'Clasificación candidata, pendiente de cotejo con la fotografía.'}</p>
    {document.partialDueToLimits?<p className="text-xs text-destructive">Extracción parcial: abrir el original para verificar las filas y columnas restantes.</p>:null}
    {document.tables.map(table=>{
      const width=Math.max(table.headers.length,...table.rows.map(row=>row.cells.length),1);
      return <div key={table.tableIndex} className="space-y-1">
        <p className="text-xs font-medium">Tabla {table.tableIndex+1}{table.kind==='balance'?' · Balance metalúrgico':table.kind==='leyes'?' · Leyes':''}</p>
        <div className="overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label={'Tabla fuente '+(table.tableIndex+1)}>
          <table className="w-full text-xs"><thead className="bg-muted/30"><tr><th className="px-2 py-2 text-left">Fila fuente</th>{Array.from({length:width},(_,i)=><th key={i} className="px-2 py-2 text-left">{table.headers[i]||'Columna '+(i+1)}</th>)}<th className="px-2 py-2 text-left">Revisión</th></tr></thead>
          <tbody>{table.rows.map(row=><tr key={row.rowIndex} className="border-t"><td className="px-2 py-2 align-top tabular-nums">{row.rowIndex+1}</td>{Array.from({length:width},(_,i)=><td key={i} className="px-2 py-2 align-top">{row.cells[i]===null||row.cells[i]===undefined||row.cells[i]===''?'—':row.cells[i]}</td>)}<td className="px-2 py-2 align-top">{row.issues.length?row.issues.join(' · '):'Cotejar original'}</td></tr>)}</tbody></table>
        </div>
      </div>;
    })}
    {!document.tables.some(table=>table.rows.length)?<p className="text-sm text-muted-foreground">No hay filas extraídas; revisar la fotografía.</p>:null}
  </div>;
}

function MetalBalanceReview({review,officialCutoff}:{review:BalanceReview;officialCutoff?:string|null}){
  const [showVersions,setShowVersions]=useState<string|null>(null);
  const [onlyExceptions,setOnlyExceptions]=useState(true);
  const value=(n:number|null|undefined,precision=2)=>n==null?'—':n.toLocaleString('es-CL',{minimumFractionDigits:precision,maximumFractionDigits:precision});
  const [afterCutoff,setAfterCutoff]=useState(true);
  const eligible=review.turns.filter(t=>!officialCutoff||!afterCutoff||t.date>officialCutoff);
  const rows=eligible.filter(t=>!onlyExceptions||t.issues.length>0);
  if(!review.turns.length&&!review.checks.length&&!review.unresolved.length)return null;
  const statuses={role_review:'Revisar si es subtotal',coverage_review:'Cobertura insuficiente',arithmetic_match:'Cuadra aritméticamente',mismatch:'Diferencia'};
  const src=(id:string)=>'/api/produccion/whatsapp-evidence/'+encodeURIComponent(id)+'?mode=plant';
  return <div className="space-y-3 border-y py-3">
    <div className="flex flex-wrap justify-between items-center gap-2"><div><h3 className="font-medium">Balance por fecha y turno</h3><p className="text-xs text-muted-foreground">{format(eligible.length)} posiciones candidatas {officialCutoff&&afterCutoff?'posteriores al corte oficial':''} · {format(eligible.filter(t=>t.issues.length>0).length)} con observaciones. No son turnos oficiales ni se suman al cierre.</p></div>
      {officialCutoff?<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={afterCutoff} onChange={e=>setAfterCutoff(e.target.checked)}/> Posteriores al {date(officialCutoff)}</label>:null}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onlyExceptions} onChange={e=>setOnlyExceptions(e.target.checked)}/> Solo excepciones</label></div>
    <div className="overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label="Conciliación de turnos">
      <table className="w-full text-xs"><thead className="bg-muted/30"><tr>{['Fecha / turno','Tratado (TMS)','Cabeza (%)','Conc. (%)','Relave (%)','Recup. informada / cálculo (%)','Revisión'].map(h=><th key={h} className="px-2 py-2 text-left">{h}</th>)}</tr></thead>
      <tbody>{rows.map(t=>{const k=t.sourceSeries+'-'+t.date+'-'+t.shift;const v=t.latest;return <Fragment key={k}>
        <tr className="border-t"><td className="px-2 py-2">{date(t.date)} · {t.shift}{review.turns.some(x=>x.sourceSeries!==t.sourceSeries)?' · Fuente '+t.sourceSeries:''}</td><td className="px-2 py-2 tabular-nums">{value(v?.values.treatedTms,3)}</td><td className="px-2 py-2">{value(v?.values.headGrade)}</td><td className="px-2 py-2">{value(v?.values.concentrateGrade)}</td><td className="px-2 py-2">{value(v?.values.tailGrade)}</td><td className="px-2 py-2">{value(v?.values.reportedRecovery)} / {value(v?.derivedRecovery)}</td><td className="px-2 py-2"><p>{t.issues.length?t.issues.join(' · '):'Cotejar original'}</p>{v?<Button size="sm" variant="ghost" aria-expanded={showVersions===k} onClick={()=>setShowVersions(showVersions===k?null:k)}>{t.versions.length} versiones</Button>:null}</td></tr>
        {showVersions===k?<tr><td colSpan={7} className="bg-muted/20 p-3 space-y-2">{t.versions.map((version,i)=><div key={version.attachmentId+'-'+version.tableIndex+'-'+version.rowIndex+'-'+i} className="flex flex-wrap justify-between gap-2"><span>#{version.messageId} · Tabla {version.tableIndex+1}, fila {version.rowIndex+1} · {value(version.values.treatedTms,3)} TMS · {value(version.values.reportedRecovery)}% · {version.issues.join(' · ')||'sin diferencia detectada'}</span><a className="underline" href={src(version.attachmentId)} target="_blank" rel="noopener noreferrer">Original</a></div>)}</td></tr>:null}
      </Fragment>})}</tbody></table>
    </div>
    {review.checks.length?<details className="text-xs"><summary className="cursor-pointer font-medium py-2">Control de subtotales · {review.checks.length}</summary><div className="space-y-2">{review.checks.map((c,i)=><div key={c.attachmentId+'-'+c.tableIndex+'-'+c.rowIndex+'-'+i} className="flex flex-wrap justify-between gap-2 border-b py-2"><span>#{c.messageId} · {statuses[c.status]} · Informado {value(c.reportedTms,3)} / suma {value(c.sumTms,3)} TMS · Diferencia {value(c.deltaTms,3)}</span><a className="underline" href={src(c.attachmentId)} target="_blank" rel="noopener noreferrer">Original</a></div>)}</div></details>:null}
    {review.unresolved.length?<details className="text-xs"><summary className="cursor-pointer font-medium py-2">{review.unresolved.length} filas o estructuras sin atribución inequívoca</summary>{review.unresolved.map((r,i)=><div className="flex flex-wrap justify-between gap-2 border-b py-2" key={r.attachmentId+'-'+r.tableIndex+'-'+r.rowIndex+'-'+i}><span>#{r.messageId} · Tabla {r.tableIndex+1}{r.rowIndex>=0?', fila '+(r.rowIndex+1):''} · {r.reason}</span><a className="underline" href={src(r.attachmentId)} target="_blank" rel="noopener noreferrer">Original</a></div>)}</details>:null}
  </div>;
}

export function PlantReportReview({scope='plant',officialCutoff}:{scope?:PlantReviewScope;officialCutoff?:string|null}){
  const [month,setMonth]=useState(()=>chileDate(new Date().toISOString())?.slice(0,7)||'');
  const [family,setFamily]=useState('Leyes y balance');
  const [selected,setSelected]=useState<string|null>(null);
  const [expanded,setExpanded]=useState(false);
  const {data,error,isLoading,mutate}=useSWR<Data>(month?'/api/produccion/whatsapp-activity?mode=plant&review=documents&scope='+scope+'&month='+encodeURIComponent(month):null,fetcher,{revalidateOnFocus:false,refreshInterval:0});
  const filtered=(data?.documents||[]).filter(d=>d.family===family);
  const visible=expanded?filtered:filtered.slice(0,8);
  const currentMonth=chileDate(new Date().toISOString())?.slice(0,7)||'';
  const months:string[]=[];
  if(officialCutoff&&/^20\d\d-\d\d-\d\d$/.test(officialCutoff)&&currentMonth){
    const start=new Date(officialCutoff.slice(0,7)+'-01T12:00:00Z');
    const end=new Date(currentMonth+'-01T12:00:00Z');
    for(let index=0;index<12&&end>=start;index++){
      months.unshift(end.toISOString().slice(0,7));
      end.setUTCMonth(end.getUTCMonth()-1);
    }
  }
  return <section id="reportes-planta" className="space-y-3 border-y py-4 scroll-mt-20" aria-label="Reportes de Planta por revisar">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-semibold">Reportes de Planta por revisar</h2><p className="text-xs text-muted-foreground">Fotografías y filas extraídas · evidencia no aprobada. No reemplazan el cierre oficial ni los indicadores.</p></div>
      <Button size="sm" variant="outline" disabled={isLoading||!month} onClick={()=>void mutate()}>Actualizar</Button>
    </div>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">Mes <input type="month" value={month} onChange={e=>{setMonth(e.target.value);setSelected(null);setExpanded(false)}} className="h-9 rounded-md border bg-background px-2"/></label>
      {scope==='plant'?<label className="flex items-center gap-2">Área <select value={family} onChange={e=>{setFamily(e.target.value);setSelected(null);setExpanded(false)}} className="h-9 rounded-md border bg-background px-2">{['Leyes y balance','Chancado','Molienda','Flotación','Relaves','Filtrado y secado','Cruce de familias'].map(f=><option key={f}>{f}</option>)}</select></label>:null}
    </div>
    {months.length>0?<div className="space-y-2"><p className="text-xs text-muted-foreground">Recuperación desde el corte oficial {date(officialCutoff??null)}. Meses a consultar, no cobertura confirmada; el selector permite revisar períodos anteriores.</p><div className="flex flex-wrap gap-2">{months.map(value=><Button key={value} size="sm" variant={month===value?'default':'outline'} aria-pressed={month===value} onClick={()=>{setMonth(value);setSelected(null);setExpanded(false)}}>{new Intl.DateTimeFormat('es-CL',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01T12:00:00Z'))}</Button>)}</div></div>:null}
    {isLoading?<p role="status" className="text-sm text-muted-foreground">Consultando reportes originales…</p>:null}
    {error?<p role="alert" className="text-sm text-destructive">{error.message}</p>:null}
    {!error&&data?<><p className="text-sm"><strong>{format(data.documents.length)}</strong> documentos candidatos · <strong>{format(data.rows)}</strong> filas extraídas{scope==='plant'?<span className="text-muted-foreground"> · {format(data.counts.unclassified)} fotografías sin clasificación de reporte · {format(data.counts.manual)} pendientes de extracción · {format(data.counts.unavailableMedia)} otros adjuntos no recuperados</span>:null}</p>
      {!data.sourceAvailable?<p className="text-sm text-muted-foreground">No hay una fuente de Planta habilitada.</p>:null}
      {family==='Leyes y balance'&&data.balanceReview?<MetalBalanceReview review={data.balanceReview} officialCutoff={officialCutoff}/>:null}
      {filtered.length?<div className="divide-y border-y">{visible.map(document=><div key={document.id} className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0"><p className="text-sm font-medium">{document.family} · {format(document.rows)} filas</p><p className="text-xs text-muted-foreground">Envío {date(document.sentDate)} · Fecha en encabezado: {date(document.documentDateCandidate)}</p></div>
          <div className="flex items-center gap-3 text-sm"><a className="underline underline-offset-2" target="_blank" rel="noopener noreferrer" href={'/api/produccion/whatsapp-evidence/'+encodeURIComponent(document.id)+'?mode=plant'}>Original</a><Button size="sm" variant="ghost" aria-expanded={selected===document.id} onClick={()=>setSelected(selected===document.id?null:document.id)}>{selected===document.id?'Ocultar filas':'Revisar filas'}</Button></div>
        </div>
        {selected===document.id?<ReportDetail document={document}/>:null}
      </div>)}</div>:data.sourceAvailable?<p className="text-sm text-muted-foreground">No se identificaron candidatos de esta familia en el mes consultado. Esto no certifica ausencia de reportes.</p>:null}
      {filtered.length>8?<Button size="sm" variant="outline" onClick={()=>setExpanded(v=>!v)}>{expanded?'Mostrar menos':'Ver '+format(filtered.length)+' documentos'}</Button>:null}
    </>:null}
  </section>;
}
