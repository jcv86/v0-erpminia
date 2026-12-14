'use client';

import useSWR from 'swr';
import { Activity, AlertTriangle, Factory, Gauge, Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
import { WhatsappOperationalUpdates } from '@/components/production/whatsapp-operational-updates';
import { PlantSourceCutoff } from '@/components/production/plant-source-cutoff';
import { PlantReportReview } from '@/components/production/plant-report-review';

type Row = { plant_shift_id:string; operation_date:string; shift_code:string|null; treated_metric_tons:number|null; mineral_moisture_pct:number|null; head_grade:number|null; concentrate_grade:number|null; tailings_grade:number|null; recovery_reported:number|null; recovery_by_grades_pct:number|null; metallurgy_state:string; source_file:string|null; source_row:number|null };
type Data = {
  period:null|{periodStart:string;dataThrough:string;shifts:number;movements:number;manualMovementDays:number;movementSourceCutoff:string|null;movementCoverageState:string;transportedTons:number;comparableTreatedTons:number;treatedTons:number;transportTreatmentDeltaTons:number;flowReconciliationState:string;dryTons:number;mineralMoisturePct:number|null;headGradePct:number|null;concentrateGradePct:number|null;tailingsGradePct:number|null;recoveryPct:number|null;recoveredFineCuTons:number;containedFeedCuTons:number;containedCuPlanProgressPct:number|null;wetTonsWithoutFine:number;fineCoverageState:string;fineRuleVersion:string;fineMetalReportedTons:number;concentrateWetTons:number;dispatchedConcentrateTons:number;shipmentRows:number;reviewShipmentRows:number;assayed:number;partial:number;noAssay:number;assayCoveragePct:number};
  plan:null|{plan_code:string;period_start:string;period_end:string;total_mineral_to_plant_tons:number|null;target_cu_grade_pct:number|null;plannedContainedCuTons:number|null;containedCuPlanState:string;plannedFineSemantic:string;sourceReference:string;targetRecoveryPct:number|null;plannedRecoveredFineCuTons:null;recoveredFinePlanState:string};
  daily:Array<{operationDate:string;shifts:number;movements:number|null;movementSourceState:string;movementSourceCutoff:string|null;transportedTons:number|null;treatedTons:number;transportTreatmentDeltaTons:number|null;flowState:string;headGradePct:number|null;concentrateGradePct:number|null;tailingsGradePct:number|null;recoveryPct:number|null;containedCuTons:number|null;fineCuTons:number|null;fineCoverageState:string;shipmentRows:number;validShipmentRows:number;reviewShipmentRows:number;dispatchedConcentrateTons:number|null;assayed:number;noAssay:number}>;
  recent:Row[];
  historical:null|{rows:number;minDate:string|null;maxDate:string;assayed:number;partial:number;noAssay:number};
  sourceFidelity?:{checks:Array<{check_key:string;expected_value:string;actual_value:string;status:string}>;rule:string};
  lineage:{source:string;model:string;note:string};
};
const fetcher=async(url:string):Promise<Data>=>{const r=await fetch(url,{credentials:'include'});const d=await r.json();if(!r.ok)throw new Error(d.error||'No fue posible cargar Planta / Metalurgia');return d};
const pct=(v:number|null|undefined,d=2)=>v==null?'—':`${v.toLocaleString('es-CL',{maximumFractionDigits:d})}%`;
const tons=(v:number|null|undefined,d=1)=>v==null?'—':`${v.toLocaleString('es-CL',{maximumFractionDigits:d})} t`;
const signedTons=(v:number|null|undefined,d=1)=>v==null?'—':`${v>0?'+':''}${v.toLocaleString('es-CL',{maximumFractionDigits:d})} t`;
const date=(v:string|null|undefined)=>v?new Intl.DateTimeFormat('es-CL',{dateStyle:'medium'}).format(new Date(`${v}T12:00:00`)):'—';

export function PlantMetallurgyDashboard(){
  const {data,error,isLoading,mutate}=useSWR('/api/produccion/planta-metalurgia',fetcher);
  const p=data?.period;
  const validShipmentRows=data?.daily?.reduce((sum,row)=>sum+row.validShipmentRows,0)??0;
  const metrics=[
    {label:'Mineral tratado',value:p?tons(p.treatedTons):'—',detail:`${p?.shifts??0} turnos`,icon:Factory},
    {label:'Ley cabeza Cu',value:pct(p?.headGradePct,3),detail:'Ley promedio',icon:Gauge},
    {label:'Recuperación',value:pct(p?.recoveryPct,2),detail:'Resultado de planta',icon:Activity},
  ];
  const secondaryMetrics=[
    {label:'Cobre fino',value:p?tons(p.recoveredFineCuTons,3):'—',detail:'Sólo turnos con análisis'},
    {label:'Turnos con análisis',value:pct(p?.assayCoveragePct,1),detail:p?.fineCoverageState==='complete'?'Completa':'Con brechas'},
  ];
  const attention=[
    p?.movementCoverageState==='partial_source_window'
      ? {title:'Faltan datos de transporte',detail:`Fuente histórica hasta ${date(p.movementSourceCutoff)}`} : null,
    p?.flowReconciliationState==='inventory_or_timing_required'
      ? {title:'Diferencia entre transporte y tratamiento',detail:`${signedTons(p.transportTreatmentDeltaTons,1)} por revisar`} : null,
    p&&p.wetTonsWithoutFine>0
      ? {title:'Falta análisis para calcular cobre fino',detail:`${tons(p.wetTonsWithoutFine,1)} sin cálculo de cobre fino`} : null,
    data?.plan?.recoveredFinePlanState==='missing_target_recovery'
      ? {title:'Falta meta de recuperación',detail:'No se puede comparar el cobre fino con ese plan'} : null,
  ].filter(Boolean) as Array<{title:string;detail:string}>;
  return <div className="space-y-6">
    <PageHeader><PageHeaderContent><PageHeaderEyebrow>Producción · Planta</PageHeaderEyebrow><PageHeaderTitle>Planta</PageHeaderTitle><PageHeaderDescription>{p?`Histórico de planta hasta ${date(p.dataThrough)}. La extracción y el stock más recientes se muestran aparte.`:'Tratamiento, ley, recuperación y cobre fino.'}</PageHeaderDescription></PageHeaderContent></PageHeader>
    <PlantReportReview officialCutoff={p?.dataThrough}/>
    <details className="border-t"><summary className="cursor-pointer py-3 text-sm font-medium">Ver novedades de Planta</summary><WhatsappOperationalUpdates mode="plant"/></details>
    <PlantSourceCutoff/>
    {error?<StatePanel tone="error" title="No fue posible cargar Planta" description={error.message} actions={<Button variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}/>:null}
    <section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3" aria-label="Indicadores de producción fino">{metrics.map(m=>{const Icon=m.icon;return <div key={m.label} className="bg-card px-5 py-4"><div className="flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{m.label}</p><Icon className="h-4 w-4 text-muted-foreground"/></div><p className="mt-2 text-2xl font-semibold tracking-tight">{isLoading?'—':m.value}</p><p className="mt-1 text-xs text-muted-foreground">{m.detail}</p></div>})}</section>
    <section className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div><h2 className="font-medium">Qué requiere atención</h2><p className="mt-1 text-xs text-muted-foreground">Sólo mostramos lo que necesita atención.</p></div>
        <span className="text-sm font-medium">{attention.length}</span>
      </div>
      {attention.length?<div className="divide-y">{attention.slice(0,3).map(item=><div key={item.title} className="flex gap-3 px-4 py-3"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/><div><p className="text-sm font-medium">{item.title}</p><p className="mt-1 text-xs text-muted-foreground">{item.detail}</p></div></div>)}</div>:<div className="px-4 py-4 text-sm text-muted-foreground">{error?'No se pudo evaluar las excepciones.':!p?'Sin turnos para evaluar excepciones.':'Sin excepciones detectadas en los registros disponibles.'}</div>}
    </section>

    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver cobre fino</summary>
      <div className="grid gap-px border-t bg-border sm:grid-cols-2">
        {secondaryMetrics.map(metric=><div key={metric.label} className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">{metric.label}</p><p className="mt-1 text-lg font-semibold">{metric.value}</p><p className="mt-1 text-xs text-muted-foreground">{metric.detail}</p></div>)}
      </div>
    </details>
    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver transporte y despachos</summary>
      <div className="space-y-4 border-t p-4">
        {p?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><div className="flex items-center gap-2"><Factory className="h-4 w-4 text-muted-foreground"/><h2 className="font-medium">Transporte y tratamiento</h2></div></div><div className="grid gap-px bg-border md:grid-cols-4"><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Mineral transportado</p><p className="mt-2 text-xl font-semibold">{tons(p.transportedTons,1)}</p><p className="mt-1 text-xs text-muted-foreground">{p.movements} movimientos · {p.manualMovementDays} día(s) con evidencia manual</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Tratado en el mismo período</p><p className="mt-2 text-xl font-semibold">{tons(p.comparableTreatedTons,1)}</p><p className="mt-1 text-xs text-muted-foreground">Datos del mismo período</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Diferencia</p><p className="mt-2 text-xl font-semibold">{signedTons(p.transportTreatmentDeltaTons,1)}</p><p className="mt-1 text-xs text-muted-foreground">No significa pérdida</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Detalle de transporte hasta</p><p className="mt-2 text-xl font-semibold">{date(p.movementSourceCutoff)}</p><p className="mt-1 text-xs text-muted-foreground">Los ingresos manuales no cambian esa fecha</p></div></div></section>:null}
        {p?<section className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-3"><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Concentrado despachado</p><p className="mt-2 text-xl font-semibold">{tons(p.dispatchedConcentrateTons,3)}</p><p className="mt-1 text-xs text-muted-foreground">LEY (1) · cantidad fuente normalizada</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Despachos</p><p className="mt-2 text-xl font-semibold">{p.shipmentRows}</p><p className="mt-1 text-xs text-muted-foreground">{validShipmentRows} válidos + {p.reviewShipmentRows} en revisión</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Fino Cu recuperado</p><p className="mt-2 text-xl font-semibold">{tons(p.recoveredFineCuTons,3)}</p><p className="mt-1 text-xs text-muted-foreground">Resultado de planta, no despacho</p></div></section>:null}
        {p?<section className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-4"><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Cobre contenido</p><p className="mt-2 text-xl font-semibold">{tons(p.containedFeedCuTons,3)}</p><p className="mt-1 text-xs text-muted-foreground">Antes de recuperación</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Plan de cobre</p><p className="mt-2 text-xl font-semibold">{data?.plan?.plannedContainedCuTons==null?'—':tons(data.plan.plannedContainedCuTons,2)}</p><p className="mt-1 text-xs text-muted-foreground">Plan antes de recuperación</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Avance del cobre</p><p className="mt-2 text-xl font-semibold">{pct(p.containedCuPlanProgressPct,1)}</p><p className="mt-1 text-xs text-muted-foreground">Real / plan del mes</p></div><div className="bg-card px-4 py-4"><p className="text-xs text-muted-foreground">Tratado sin cálculo de cobre fino</p><p className="mt-2 text-xl font-semibold">{tons(p.wetTonsWithoutFine,1)}</p><p className="mt-1 text-xs text-muted-foreground">Falta análisis</p></div></section>:null}

        <p className="text-xs leading-5 text-muted-foreground">
          Los ingresos manuales no cambian esa fecha: sólo los días con ingreso manual registrado muestran transporte comparable.
          Si falta información, mostramos “sin dato”, no cero.
        </p>
      </div>
    </details>
    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver histórico y fuente</summary>
      <div className="space-y-4 border-t p-4">
        {data?.daily?.length?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><div className="flex items-center gap-2"><Layers3 className="h-4 w-4 text-muted-foreground"/><h2 className="font-medium">Producción diaria · histórico de planta</h2><p className="mt-1 text-xs text-muted-foreground">Último dato de tratamiento y análisis: {date(p?.dataThrough)}. No se confunde con la extracción minera de octubre.</p></div></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-3 font-medium">Fecha</th><th className="px-4 py-3 font-medium">Transportado</th><th className="px-4 py-3 font-medium">Tratado</th><th className="px-4 py-3 font-medium">Ley cabeza</th><th className="px-4 py-3 font-medium">Cu contenido</th><th className="px-4 py-3 font-medium">Recuperación</th><th className="px-4 py-3 font-medium">Fino Cu</th><th className="px-4 py-3 font-medium">Despacho</th></tr></thead><tbody>{[...data.daily].sort((a,b)=>b.operationDate.localeCompare(a.operationDate)).map(r=><tr key={r.operationDate} className="border-b last:border-0"><td className="px-4 py-3">{date(r.operationDate)}</td><td className="px-4 py-3">{r.movementSourceState==='outside_source_window'?<span className="text-muted-foreground">Sin fuente TM</span>:<span>{tons(r.transportedTons)}{r.movementSourceState.includes('manual')?<span className="text-xs text-muted-foreground"> · manual</span>:null}</span>}</td><td className="px-4 py-3">{tons(r.treatedTons)}</td><td className="px-4 py-3">{pct(r.headGradePct,3)}</td><td className="px-4 py-3">{r.containedCuTons==null?'—':tons(r.containedCuTons,3)}</td><td className="px-4 py-3">{pct(r.recoveryPct,2)}</td><td className="px-4 py-3 font-medium">{r.fineCuTons==null?'—':tons(r.fineCuTons,3)}</td><td className="px-4 py-3">{r.shipmentRows?`${r.shipmentRows} · ${tons(r.dispatchedConcentrateTons,2)}`:'—'}</td></tr>)}</tbody></table></div></section>:null}
        {data?.recent?.length?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Últimos turnos metalúrgicos registrados</h2><p className="mt-1 text-xs text-muted-foreground">Último turno disponible: {date(p?.dataThrough)}. Aún no hay turnos posteriores en esta fuente.</p></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-3 font-medium">Fecha</th><th className="px-4 py-3 font-medium">Turno</th><th className="px-4 py-3 font-medium">Tratado</th><th className="px-4 py-3 font-medium">Cabeza</th><th className="px-4 py-3 font-medium">Recuperación</th><th className="px-4 py-3 font-medium">Estado</th></tr></thead><tbody>{data.recent.map(r=><tr key={r.plant_shift_id} className="border-b last:border-0"><td className="px-4 py-3">{date(r.operation_date)}</td><td className="px-4 py-3">{r.shift_code||'—'}</td><td className="px-4 py-3">{tons(r.treated_metric_tons)}</td><td className="px-4 py-3">{pct(r.head_grade,3)}</td><td className="px-4 py-3">{pct(r.recovery_reported??r.recovery_by_grades_pct,2)}</td><td className="px-4 py-3">{r.metallurgy_state}</td></tr>)}</tbody></table></div></section>:null}
        {data?.sourceFidelity?.checks?.length?<div className="rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground"><strong className="font-medium text-foreground">Control de fuente:</strong> {data.sourceFidelity.checks.filter(c=>c.status==='PASS').length}/{data.sourceFidelity.checks.length} controles correctos.</div>:null}
        {data?.lineage?<div className="rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground"><strong className="font-medium text-foreground">Fuente:</strong> {data.lineage.source}. {data.lineage.note}</div>:null}

      </div>
    </details>
  </div>;
}