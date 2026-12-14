
'use client';
import useSWR from 'swr';
import { useState } from 'react';

type Case={key:string;operationDate:string|null;shift:string|null;status:string;treatedTmsRaw:string|null;
  headGradeRaw:string|null;sourceCount:number;duplicateCount:number;independentSources:number;
  magnitudeAnomaly:boolean;conflictingFields:string[];ocrDisagreementFields:string[];
  hasFormulaError:boolean;structureReview:boolean;
  sourceRefs:Array<{messageId:string;attachmentId:string;rowIndex:number;tableIndex:number;
    treatedTmsRaw:string|null;headGradeRaw:string|null;humidityRaw:string|null;recoveryRaw:string|null;dateResolution:string}>;};
type AlignmentDay={date:string;openingTons:number|null;transportedTons:number|null;consumptionTons:number|null;closingTons:number|null;adjustmentTons:number|null;stockResidualTons:number|null;stockStatus:string|null;observedShifts:number;usableShifts:number;registeredShifts:number;treatedTms:number|null;headGradePct:number|null;state:string};
type Alignment={stockState:string;stockStart:string|null;stockThrough:string|null;stockSource:string|null;evidenceThrough:string|null;stockDays:number;overlapDays:number;completeCandidateDays:number;selectedDate:string|null;daily:AlignmentDay[]};
type Data={summary:{sourceRows:number;reviewCases:number;duplicateCopies:number;conflictingSources:number;
  missingMeasurements:number;missingIdentity:number;magnitudeAnomalies:number;
    ocrDisagreements:number;formulaErrors:number;structureReview:number;
    latestMeasuredDate:string|null;latestCompleteCandidateDate:string|null;latestTemplateDate:string|null};
  items:Case[];canonicalThrough:string|null;stockAlignment?:Alignment;note:string};
const fetcher=async(url:string):Promise<Data>=>{
  const res=await fetch(url,{credentials:'include',cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'No fue posible leer la evidencia');
  return data;
};
const status=(s:string)=>({
  needs_review:'Revisar fuente',missing_identity:'Fecha/turno sin resolver',
  conflicting_sources:'Fuentes contradictorias',missing_measurements:'Faltan mediciones',
  magnitude_anomaly:'Magnitud inusual',ocr_disagreement:'Lectura OCR por comprobar',
  source_formula_error:'Fórmula origen con error',structure_review:'Revisar columnas de origen',
  already_canonical:'Ya registrado',
}[s]||'Por revisar');
const fieldLabels:Record<string,string>={
  treatedTms:'Tratado TMS',headGrade:'Ley de cabeza',concentrateGrade:'Ley concentrado',
  tailGrade:'Ley relave',recoveryTheory:'Recuperación teórica',concentrateWet:'Concentrado húmedo',
  humidity:'Humedad',
};
const fieldNames=(fields:string[])=>fields.map(f=>fieldLabels[f]||f).join(', ');
const amount=(v:number|null)=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('es-CL',{maximumFractionDigits:3}):'Sin dato';
const alignmentStatus:Record<string,string>={
  stock_unavailable:'Stock no disponible o en conflicto',
  outside_stock_period:'Día fuera del corte de stock',
  stock_missing:'Falta consumo informado',
  evidence_missing:'Sin mediciones de turnos',
  review_required:'Turnos incompletos o contradictorios',
  same_day_unverified:'Mismo día · evidencia por validar',
};
function PlantStockAlignment({data}:{data:Alignment}){
  const [selected,setSelected]=useState('');
  const day=data.daily.find(r=>r.date===selected)||data.daily.find(r=>r.date===data.selectedDate);
  return <div className="border-y p-4 space-y-3" aria-label="Cruce diario Minas–Planta">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-medium">Cruce diario Minas–Planta</h3>
        <p className="text-xs text-muted-foreground mt-1">Stock: {data.stockStart&&data.stockThrough?data.stockStart+' al '+data.stockThrough:'Sin fuente disponible'} · Última medición en evidencia: {data.evidenceThrough||'Sin dato'}</p>
        <p className="text-xs text-muted-foreground mt-1">{data.overlapDays} de {data.stockDays} días del período de stock con consumo informado y evidencia de turnos; {data.completeCandidateDays} con TMS candidatas de ambos turnos.</p></div>
      {day?<label className="text-xs">Fecha de operación
        <select className="ml-2 rounded border bg-background p-2 text-sm" value={day.date} onChange={e=>setSelected(e.target.value)}>
          {[...data.daily].reverse().map(r=><option key={r.date} value={r.date}>{r.date}</option>)}
        </select>
      </label>:null}
    </div>
    {day?<><p className="text-sm font-medium">{alignmentStatus[day.state]||'Revisar fuentes'}</p>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left">
        <thead><tr className="border-y text-muted-foreground"><th className="py-2 pr-4">Dato del día</th><th className="py-2 pr-4">Planilla stock (t)</th><th className="py-2">Evidencia Planta (no validada)</th></tr></thead>
        <tbody>
          <tr className="border-b"><td className="py-2 pr-4">Saldo inicial</td><td>{amount(day.openingTons)}</td><td>—</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Transporte informado</td><td>{amount(day.transportedTons)}</td><td>Recepción no acreditada</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Consumo / tratamiento</td><td>{amount(day.consumptionTons)}</td><td>{day.treatedTms===null?'Sin total de ambos turnos':amount(day.treatedTms)+' TMS'} · {day.usableShifts}/2 turnos candidatos</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Ley de cabeza ponderada</td><td>—</td><td>{day.headGradePct===null?'Sin dato':amount(day.headGradePct)+' %'}</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Saldo de cierre</td><td>{amount(day.closingTons)}</td><td>—</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Ajuste de apertura</td><td>{amount(day.adjustmentTons)}</td><td>—</td></tr>
          <tr><td className="py-2 pr-4">Diferencia del balance de stock</td><td>{amount(day.stockResidualTons)}</td><td>Sin diferencia consumo–TMS comparable</td></tr>
        </tbody>
      </table></div>
      <p className="text-xs text-muted-foreground">Turnos registrados: {day.registeredShifts}/2. Las cantidades OCR son candidatas; no se restan de la planilla en t hasta acreditar la misma base de masa y validar las mediciones. El balance de stock no demuestra recepción física.</p>
    </>:<p className="text-sm text-muted-foreground">No hay días con respaldo para cruzar.</p>}
    {data.stockSource?<p className="text-xs text-muted-foreground break-words">Fuente stock: {data.stockSource}.</p>:null}
    <a className="text-xs underline underline-offset-2" href="/dashboard/produccion/minas">Ver cierre diario de Minas</a>
  </div>;
}
export function PlantShiftEvidenceReconciliation(){
  const {data,error,isLoading}=useSWR<Data>('/api/produccion/planta-metalurgia/turnos-por-revisar',fetcher,{revalidateOnFocus:false});
  return <section className="rounded-lg border bg-card" aria-label="Turnos pendientes de conciliación">
    <div className="border-b p-4"><h2 className="font-medium">Turnos por revisar</h2>
      <p className="mt-1 text-xs text-muted-foreground">Evidencia de balances recibida por WhatsApp. Sin cambios en la producción oficial.</p>
    </div>
    {isLoading?<p className="p-4 text-sm text-muted-foreground">Conciliando evidencias…</p>:null}
    {error?<p role="alert" className="p-4 text-sm text-destructive">{error.message}</p>:null}
    {data?<div>
      <div className="grid gap-px bg-border sm:grid-cols-4">
        {[
          ['Casos',data.summary.reviewCases],
          ['Duplicados',data.summary.duplicateCopies],
          ['Conflictos entre fuentes',data.summary.conflictingSources],
          ['Lecturas OCR divergentes',data.summary.ocrDisagreements],
          ['Incompletos',data.summary.missingMeasurements+data.summary.missingIdentity],
          ['Columnas por revisar',data.summary.structureReview],
          ['Magnitudes inusuales',data.summary.magnitudeAnomalies],
        ].map(([name,value])=><div key={name} className="bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{name}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
        </div>)}
      </div>
      <p className="p-4 text-xs leading-5 text-muted-foreground">
        {data.summary.sourceRows} filas fuente. Último turno oficial: {data.canonicalThrough||'Sin dato'}.
        Último turno con tonelaje y ley de cabeza en la fuente: {data.summary.latestCompleteCandidateDate||'Sin dato'}.
        Último dato parcial observado: {data.summary.latestMeasuredDate||'Sin dato'}.
        Las plantillas con filas vacías no actualizan el corte. Las cifras TMS son toneladas secas, no toneladas húmedas.
      </p>
      {data.stockAlignment?<PlantStockAlignment data={data.stockAlignment}/>:null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-y text-muted-foreground">
            <th className="px-4 py-2 font-medium">Fecha</th><th className="px-3 py-2 font-medium">Turno</th>
            <th className="px-3 py-2 font-medium">Tratado (TMS)</th><th className="px-3 py-2 font-medium">Ley cabeza</th>
            <th className="px-3 py-2 font-medium">Fuentes</th><th className="px-4 py-2 font-medium">Revisión</th>
          </tr></thead><tbody>{data.items.map(r=><tr key={r.key} className="border-b last:border-0">
            <td className="px-4 py-2 tabular-nums">{r.operationDate||'—'}</td>
            <td className="px-3 py-2">{r.shift||'—'}</td>
            <td className="px-3 py-2 tabular-nums">{r.treatedTmsRaw??'—'}</td>
            <td className="px-3 py-2 tabular-nums">{r.headGradeRaw??'—'}</td>
            <td className="px-3 py-2">{r.sourceCount}
              {r.duplicateCount>0?' ('+r.duplicateCount+' copias)':''}</td>
            <td className="px-4 py-2">
              <span>{status(r.status)}</span>
              {r.structureReview?<p className="mt-1 text-xs text-muted-foreground">Columnas ambiguas: cotejar imagen original antes de usar cifras.</p>:null}
              {r.hasFormulaError?<p className="mt-1 text-amber-700 dark:text-amber-400">
                La planilla contiene errores de fórmula; revisar la fuente sin convertirlos a cero.
              </p>:null}
              {r.magnitudeAnomaly?<p className="mt-1 text-amber-700 dark:text-amber-400">
                Variación superior a tres veces la mediana de las TMS reconocidas. Verificar imagen.
              </p>:null}
              <details className="mt-2">
                <summary className="cursor-pointer underline underline-offset-2">Revisar evidencias</summary>
                <div className="mt-2 space-y-2">
                  {r.sourceRefs.map((e,i)=><div key={e.attachmentId+'-'+e.rowIndex+'-'+i}
                    className="rounded border p-2">
                    <p>Mensaje #{e.messageId} · Fila {e.rowIndex+1}</p>
                    <p>TMS: {e.treatedTmsRaw||'Sin dato'} · Ley: {e.headGradeRaw||'Sin dato'} · Recup.: {e.recoveryRaw||'Sin dato'}</p>
                    <a href={'/api/produccion/whatsapp-evidence/'+encodeURIComponent(e.attachmentId)+'?mode=overview'}
                      target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                      Ver imagen original
                    </a>
                  </div>)}
                  {r.conflictingFields.length>0?<p>Fuentes distintas: {fieldNames(r.conflictingFields)}.</p>:null}
                  {r.ocrDisagreementFields.length>0?<p>La misma foto tuvo OCR divergente: {fieldNames(r.ocrDisagreementFields)}.</p>:null}
                </div>
              </details>
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="border-t p-4 text-xs leading-5 text-muted-foreground">{data.note}</p>
    </div>:null}
  </section>;
}
