'use client';

import useSWR from 'swr';
import { useState } from 'react';
import { AlertTriangle, Beaker, CheckCircle2, Link2, Microscope } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
import { PlantReportReview } from '@/components/production/plant-report-review';

type Range={min:number;max:number;avg:number};
type Pending={plantShiftId:string;operationDate:string;shiftCode:string|null;state:string;sourceFile:string|null;sourceRow:number|null};
type Recent={id:string;plant_shift_id:string;head_grade:number|null;concentrate_grade:number|null;tailings_grade:number|null;recovery_reported:number|null;analysis_status:string|null;validation_status:string|null;validation_notes:string|null;source_file:string|null;source_sheet:string|null;source_row:number|null;updated_at:string};
type Canonical={samples:number;results:number;holes_with_samples:number;sectors_with_samples:number;sample_review_rows:number;result_review_rows:number};
type ChemistrySector={mineName:string;sectorRaw:string|null;samples:number;results:number;firstSampleDate:string|null;lastSampleDate:string|null;avgCuPct:number|null;minCuPct:number|null;maxCuPct:number|null;linkedHoles:number;linkedCanonicalSectors:number;resolutionState:string};
type ChemistryMine={mineName:string;results:number;rawLocations:number;avgCuPct:number|null;minCuPct:number|null;maxCuPct:number|null;firstSampleDate:string|null;lastSampleDate:string|null;sectorLinkedResults:number;holeLinkedResults:number};
type LineageCheck={check_key:string;expected_value:number;actual_value:number;status:string};
type Data={period:null|{periodStart:string;dataThrough:string;totalShifts:number;assayed:number;pending:number;coveragePct:number;headGrade:Range|null;concentrateGrade:Range|null;tailingsGrade:Range|null;recovery:Range|null};pending:Pending[];recent:Recent[];canonical:Canonical;chemistrySectors:ChemistrySector[];chemistryMines:ChemistryMine[];lineageChecks:LineageCheck[];scope:{canonicalChemistryAvailable:boolean;currentProjection:string;limitations:string};lineage:{processAssays:string;canonicalSamples:string;targetLineage:string;note:string}};
type ViewKey='process'|'historical';

const fetcher=async(url:string):Promise<Data>=>{const r=await fetch(url,{credentials:'include'});const d=await r.json();if(!r.ok)throw new Error(d.error||'No fue posible cargar Química');return d};
const pct=(v:number|null|undefined,d=2)=>v==null?'—':`${v.toLocaleString('es-CL',{maximumFractionDigits:d})}%`;
const n=(v:number)=>v.toLocaleString('es-CL');
const date=(v:string|null)=>v?new Intl.DateTimeFormat('es-CL',{dateStyle:'medium'}).format(new Date(`${v}T12:00:00`)):'—';

export function ChemistryDashboard(){
  const {data,error,isLoading,mutate}=useSWR<Data>('/api/produccion/quimica',fetcher);
  const [view,setView]=useState<ViewKey>('process');
  const p=data?.period;
  const canonical=data?.canonical;
  const sourceSectors=data?.chemistrySectors||[];
  const sourceSectorCount=new Set(sourceSectors.filter(x=>x.mineName!=='Sin mina'&&x.sectorRaw).map(x=>`${x.mineName}|${x.sectorRaw}`)).size;
  const lineagePass=(data?.lineageChecks||[]).filter(x=>x.status==='PASS').length;
  const cards=[
    {label:'Cobertura analítica',value:p?pct(p.coveragePct,1):'—',detail:p?`${p.assayed} de ${p.totalShifts} turnos`:'—',icon:CheckCircle2},
    {label:'Turnos ensayados',value:p?n(p.assayed):'—',detail:p?`${n(p.totalShifts)} turnos en el período`:'—',icon:Beaker},
    {label:'Sin ensayo',value:p?n(p.pending):'—',detail:'Evidencia analítica pendiente; no se imputa',icon:AlertTriangle},
    {label:'Último dato',value:p?date(p.dataThrough):'—',detail:'Fecha máxima de evidencia de proceso',icon:Microscope},
  ];

  return <div className="space-y-6">
    <PageHeader><PageHeaderContent><PageHeaderEyebrow>Producción · Química</PageHeaderEyebrow><PageHeaderTitle>Química</PageHeaderTitle><PageHeaderDescription>Dos contextos analíticos separados: ensayos operacionales de Planta/Metalurgia y muestras especiales históricas de mina. No se mezclan para interpretar ley.</PageHeaderDescription></PageHeaderContent></PageHeader>
    {error?<StatePanel tone="error" title="No fue posible cargar Química" description={error.message} actions={<Button variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}/>:null}

    <section className="border-b pb-3" aria-label="Contexto de Química">
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Vista de Química">
        <Button size="sm" variant="ghost" role="tab" aria-selected={view==='process'} onClick={()=>setView('process')} className={`h-8 px-2.5 text-xs ${view==='process'?'bg-muted text-foreground':'text-muted-foreground'}`}>Proceso</Button>
        <Button size="sm" variant="ghost" role="tab" aria-selected={view==='historical'} onClick={()=>setView('historical')} className={`h-8 px-2.5 text-xs ${view==='historical'?'bg-muted text-foreground':'text-muted-foreground'}`}>Mina histórica</Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{view==='process'?(p?`Evidencia analítica de Planta/Metalurgia disponible hasta ${date(p.dataThrough)}.`:'Ensayos de proceso de Planta/Metalurgia.'):'Muestras especiales 2016–2017 · contexto histórico; no son ensayes de sondaje ni ley representativa del plan 2026.'}</p>
    </section>

    {view==='process'?<>
      <PlantReportReview scope="chemistry"/>
      <section className="rounded-lg border bg-muted/20 px-4 py-3 text-sm"><p className="font-medium">Química controla la evidencia analítica</p><p className="mt-1 text-muted-foreground">Ley cabeza, recuperación, fino Cu y plan vs ejecución se consolidan en Planta / Metalurgia. Aquí se controla cobertura de ensayos, faltantes, validación y procedencia de resultados.</p></section>

      <section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-4" aria-label="Control analítico de proceso">{cards.map(c=>{const Icon=c.icon;return <div key={c.label} className="bg-card px-5 py-4"><div className="flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{c.label}</p><Icon className="h-4 w-4 text-muted-foreground"/></div><p className="mt-2 text-2xl font-semibold tracking-tight">{isLoading?'—':c.value}</p><p className="mt-1 text-xs text-muted-foreground">{c.detail}</p></div>})}</section>

      {data?.pending?.length?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Ensayos de proceso pendientes</h2><p className="mt-1 text-xs text-muted-foreground">Turnos con evidencia incompleta; no se imputan valores.</p></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-3 font-medium">Fecha</th><th className="px-4 py-3 font-medium">Turno</th><th className="px-4 py-3 font-medium">Estado</th><th className="px-4 py-3 font-medium">Fuente</th></tr></thead><tbody>{data.pending.map(r=><tr key={r.plantShiftId} className="border-b last:border-0"><td className="px-4 py-3">{date(r.operationDate)}</td><td className="px-4 py-3">{r.shiftCode||'—'}</td><td className="px-4 py-3">{r.state}</td><td className="px-4 py-3 text-muted-foreground">{r.sourceFile||'—'}{r.sourceRow?` · fila ${r.sourceRow}`:''}</td></tr>)}</tbody></table></div></section>:data&&!isLoading?<StatePanel title="Sin ensayos de proceso pendientes" description="No hay turnos abiertos por falta de evidencia analítica en el período disponible." className="min-h-0 py-5"/>:null}

      {data?.recent?.length?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Resultados analíticos recientes</h2><p className="mt-1 text-xs text-muted-foreground">Resultados fuente de Planta/Metalurgia. Su lectura operacional consolidada vive en Planta / Metalurgia; aquí se conserva la evidencia y validación.</p></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-3 font-medium">Cabeza</th><th className="px-4 py-3 font-medium">Concentrado</th><th className="px-4 py-3 font-medium">Relave</th><th className="px-4 py-3 font-medium">Recuperación reportada</th><th className="px-4 py-3 font-medium">Validación</th><th className="px-4 py-3 font-medium">Fuente</th></tr></thead><tbody>{data.recent.map(r=><tr key={r.id} className="border-b last:border-0"><td className="px-4 py-3">{pct(r.head_grade,3)}</td><td className="px-4 py-3">{pct(r.concentrate_grade,2)}</td><td className="px-4 py-3">{pct(r.tailings_grade,3)}</td><td className="px-4 py-3">{pct(r.recovery_reported,2)}</td><td className="px-4 py-3">{r.validation_status||r.analysis_status||'—'}</td><td className="px-4 py-3 text-muted-foreground">{r.source_file||'—'}{r.source_row?` · fila ${r.source_row}`:''}</td></tr>)}</tbody></table></div></section>:data&&!isLoading?<StatePanel title="Sin resultados de proceso en el período" description="No se muestran valores estimados ni se sustituyen ensayos faltantes con química histórica." className="min-h-0 py-5"/>:null}

      {data?.lineage?<div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground"><Link2 className="mt-0.5 h-4 w-4 shrink-0"/><div><strong className="font-medium text-foreground">Linaje de proceso:</strong> {data.lineage.processAssays}</div></div>:null}
    </>:null}

    {view==='historical'?<>
      <section className="rounded-lg border bg-muted/20 px-4 py-3 text-sm"><p className="font-medium">Contexto histórico, no ley operacional actual</p><p className="mt-1 text-muted-foreground">Muestras especiales 2016–2017 provenientes de `LEY (1).xlsx`. No son ensayes de sondaje, no representan la ley del plan 2026 y no completan automáticamente relaciones muestra → pozo → intervalo.</p></section>

      <section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-5" aria-label="Química histórica de mina">
        <Metric label="Muestras especiales" value={canonical?n(canonical.samples):'—'} detail="Con Cu explícito en fuente"/>
        <Metric label="Resultados Cu" value={canonical?n(canonical.results):'—'} detail="Sin imputaciones"/>
        <Metric label="Ubicaciones fuente" value={n(sourceSectorCount)} detail="Mina + texto original"/>
        <Metric label="Pozos vinculados" value={canonical?n(canonical.holes_with_samples):'—'} detail="Sólo vínculo demostrable"/>
        <Metric label="Gate linaje" value={`${lineagePass}/${data?.lineageChecks?.length||0}`} detail="Sin enlaces forzados"/>
      </section>

      {data?.chemistryMines?.length?<section className="rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Contexto histórico por Mina</h2><p className="mt-1 text-xs text-muted-foreground">Muestras puntuales 2016–2017. Contexto histórico, no ley representativa del plan 2026.</p></div><div className="grid gap-px bg-border md:grid-cols-3">{data.chemistryMines.map(m=><div key={m.mineName} className="bg-card px-5 py-4"><p className="font-medium">{m.mineName}</p><p className="mt-2 text-2xl font-semibold tracking-tight">{pct(m.avgCuPct,3)}</p><p className="mt-1 text-xs text-muted-foreground">{m.results} resultados · {m.rawLocations} ubicaciones · rango {pct(m.minCuPct,2)}–{pct(m.maxCuPct,2)}</p><p className="mt-2 text-xs text-muted-foreground">{date(m.firstSampleDate)} → {date(m.lastSampleDate)}</p></div>)}</div></section>:null}

      {sourceSectors.length?<section className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b px-4 py-3"><h2 className="font-medium">Química por Mina / Sector fuente</h2><p className="mt-1 text-xs text-muted-foreground">Valores Cu extraídos de observaciones explícitas de `LEY (1).xlsx`. El nombre del sector se conserva tal como aparece en la fuente.</p></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-3 font-medium">Mina</th><th className="px-4 py-3 font-medium">Sector / ubicación</th><th className="px-4 py-3 text-right font-medium">Muestras</th><th className="px-4 py-3 text-right font-medium">Cu medio</th><th className="px-4 py-3 text-right font-medium">Rango Cu</th><th className="px-4 py-3 font-medium">Fecha</th><th className="px-4 py-3 font-medium">Linaje</th></tr></thead><tbody>{sourceSectors.map((r,i)=><tr key={`${r.mineName}-${r.sectorRaw}-${i}`} className="border-b last:border-0"><td className="px-4 py-3 font-medium">{r.mineName}</td><td className="px-4 py-3">{r.sectorRaw||'Sin ubicación explícita'}</td><td className="px-4 py-3 text-right">{n(r.samples)}</td><td className="px-4 py-3 text-right">{pct(r.avgCuPct,3)}</td><td className="px-4 py-3 text-right">{r.minCuPct==null?'—':`${pct(r.minCuPct,2)} – ${pct(r.maxCuPct,2)}`}</td><td className="px-4 py-3">{date(r.lastSampleDate)}</td><td className="px-4 py-3 text-muted-foreground">{r.linkedHoles>0?`${r.linkedHoles} pozo(s)`:'Mina acreditada · Sector RAW · Pozo no acreditado'}</td></tr>)}</tbody></table></div>
      </section>:data&&!isLoading?<StatePanel title="Sin química histórica sectorizada" description="No se inventan sectores, pozos ni valores para completar cobertura." className="min-h-0 py-5"/>:null}

      <div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-4 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/><div><p className="font-medium">Sector/Pozo no se fuerzan</p><p className="mt-1 text-muted-foreground">{data?.scope?.limitations||'Sin evidencia suficiente para relacionar muestras con un sector canónico o pozo.'}</p></div></div>

      {data?.lineage?<div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground"><Link2 className="mt-0.5 h-4 w-4 shrink-0"/><div><strong className="font-medium text-foreground">Linaje histórico:</strong> {data.lineage.targetLineage}. <span>{data.lineage.note}</span></div></div>:null}
    </>:null}
  </div>;
}

function Metric({label,value,detail}:{label:string;value:string;detail:string}){return <div className="bg-card px-5 py-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>}
