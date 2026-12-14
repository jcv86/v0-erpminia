'use client';

import Link from 'next/link';
import { MinasClosureReview } from '@/components/production/minas-closure-review';
import type { ClosureReview, ClosureReviewState } from '@/lib/production/minas-closure-review.mjs';
import { DocumentedProgramSummary } from '@/components/production/documented-program';
import type { DocumentedProgram } from '@/lib/production/documented-program';
import type { MiningRestrictions } from '@/lib/production/mining-restrictions';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import useSWR from 'swr';
import { AlertTriangle, ArrowDown, ArrowRight, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/ui/state-panel';
import { cn } from '@/lib/utils';

type Source = { file: string; sha256: string; sheet: string | null; row: number | null; cutoff: string | null };
type Program = { code: string; periodStart: string; periodEnd: string; monthlyMineTons: number | null; approvedBy: string | null; sourceReference: string | null; source: { file: string } | null };
type Mine = { key: string; name: string; extraction: { dailyTons: number | null; source: Source | null }; program: Program | null };
type BalanceStatus = 'source_balanced' | 'difference' | 'pending_evidence';
type Day = { date: string; peumoTons: number | null; donJaimeTons: number | null; closingTons: number | null; status: BalanceStatus; adjustment: number | null; needsReview: boolean; workflowPending?:boolean; workflowState?:ClosureReviewState|null };
type Metric = { amount: number; unit:string; sheet: string | null; row: number | null };
type MonthlyRow = { key: string; name: string; actual: Metric | null; expected: Metric | null; target: Metric | null; gap: number | null; compliance: number | null; monthProgress?:number|null; remaining?:number|null; projection?:{amount:number;unit:string;elapsedDays:number;totalDays:number}|null; closureCoverage?:{through:string|null;days:number;expectedDays:number|null} };
type DailyResponse = {
  receivedProgram?:DocumentedProgram;
  selectedProgram?:DocumentedProgram;
  selectedProgramDate?:string;
  review?:ClosureReview|null;
  restrictions?:MiningRestrictions|null;
  selectedDate: string | null; availableDates: string[]; sourceCutoff: string | null; planDate: string;
  mines: Mine[]; planConflict: boolean; history: Day[];
  monthlySummary: { status: 'reported' | 'missing' | 'conflict' | 'unavailable'; cutoff: string | null; sourceFile: string | null; rows: MonthlyRow[] };
  balance: {
    status: BalanceStatus; opening: number | null; transport: number | null; consumption: number | null;
    calculatedChange: number | null; closingCalculated: number | null; closingReported: number | null;
    deltas: { transport: number | null; change: number | null; stock: number | null };
    sources: Record<string, Source | null>;
    continuity: { previousClosing: number; currentOpening: number; adjustment: number; requiresReview: boolean } | null;
  };
  historicalPlantBalance: { data_status: string; closing_tons: number | null; balance_delta_tons: number | null } | null;
};
const tons = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
const percentages = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });
const quantity = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? tons.format(value) + ' t' : 'Sin dato';
const metricQuantity=(metric:Metric|null|undefined)=>metric?tons.format(metric.amount)+' '+metric.unit:'Sin dato';
const signed = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? (value > 0 ? '+' : '') + quantity(value) : 'Sin dato';
const dayLabel = (value: string | null | undefined, short = false) => value
  ? new Date(value + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: short ? 'short' : 'long', year: 'numeric' })
  : 'Sin fecha';
class ClosureError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const fetcher = async (url: string): Promise<DailyResponse> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new ClosureError(body?.error ?? 'No fue posible cargar el cierre.',response.status);
  return body as DailyResponse;
};
function dayStatus(day: Pick<Day, 'status' | 'adjustment'>) {
  if (day.status === 'difference') return {label:'Diferencia en el cierre',tone:'text-destructive'};
  if (day.status === 'pending_evidence') return {label:'Falta información',tone:'text-primary'};
  if (day.adjustment !== null && day.adjustment !== 0) return {label:'Revisar ajuste de apertura',tone:'text-primary'};
  return {label:'Cuadra con planilla',tone:'text-secondary'};
}
function EvidenceLine({ label, source }: { label: string; source: Source | null | undefined }) {
  return <div className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
    <dt className="font-medium">{label}</dt><dd className="min-w-0 break-words text-muted-foreground">
      {source ? <>{source.file}<span className="block text-xs">Hoja: {source.sheet ?? 'Sin identificar'} · Fila: {source.row ?? 'Sin identificar'}</span></> : 'Sin respaldo identificado'}
    </dd>
  </div>;
}
function FlowMetric({ label, value, prominent = false }: { label: string; value: string; prominent?: boolean }) {
  return <div className="min-w-0">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className={cn('mt-1 break-words font-semibold tabular-nums',prominent?'text-2xl sm:text-3xl':'text-xl')}>{value}</p>
  </div>;
}
function Disclosure({ title, subtitle, children, id, detailsRef }: { title: string; subtitle?: string; children: ReactNode; id?: string; detailsRef?: RefObject<HTMLDetailsElement | null> }) {
  return <details id={id} ref={detailsRef} className="group border-t border-border">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span>{subtitle ? <span className="mt-1 block text-xs text-muted-foreground">{subtitle}</span>:null}</span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
    </summary>
    <div className="pb-5">{children}</div>
  </details>;
}
export default function ProduccionDiariaMinasPage() {
  const [selectedDate, setSelectedDate] = useState('');
  useEffect(()=>{const value=new URLSearchParams(window.location.search).get('date');if(value&&/^\d{4}-\d{2}-\d{2}$/.test(value))setSelectedDate(value);},[]);
  const query = selectedDate ? '?date=' + encodeURIComponent(selectedDate) : '';
  const { data, error, isLoading, isValidating, mutate } = useSWR<DailyResponse,ClosureError>('/api/produccion/minas/daily' + query, fetcher, { revalidateOnFocus: false, keepPreviousData: true });
  const evidenceRef = useRef<HTMLDetailsElement>(null);
  const closeRef = useRef<HTMLElement>(null);
  const history = data?.history ?? [];
  const dates = data?.availableDates ?? [];
  const index = data?.selectedDate ? dates.indexOf(data.selectedDate) : -1;
  const selected = history.find(day => day.date === data?.selectedDate);
  const pending = history.filter(day => day.workflowPending ?? day.needsReview);
  const nextPending = pending.find(day => day.date !== data?.selectedDate) ?? pending[0];
  const balance = data?.balance;
  const changingDay = Boolean(data && selectedDate && data.selectedDate !== selectedDate && isValidating);
  const status = balance && data?.selectedDate ? dayStatus({status:balance.status, adjustment:balance.continuity?.adjustment ?? null}) : null;
  const noAccess = error?.status === 401 || error?.status === 403;
  const chooseDate = (date: string) => { setSelectedDate(date); const url=new URL(window.location.href);url.searchParams.set('date',date);window.history.replaceState(null,'',url);closeRef.current?.scrollIntoView({block:'start',behavior:'instant'}); };
  const showReview = () => { const element=document.getElementById('revision-ingenieria'); if(element){element.scrollIntoView({block:'start',behavior:'instant'}); element.querySelector<HTMLElement>('h2')?.focus({preventScroll:true});} };
  const showEvidence = () => { if(evidenceRef.current){evidenceRef.current.open=true;evidenceRef.current.scrollIntoView({block:'start',behavior:'instant'});evidenceRef.current.querySelector('summary')?.focus({preventScroll:true});} };
  const restrictions = data?.restrictions;
  const dailyMine = (key:string) => data?.mines.find(mine=>mine.key===key)?.extraction.dailyTons ?? null;
  return <div className="min-w-0 space-y-6">
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Producción diaria</h1>
      <p className="text-sm text-muted-foreground">Minas y Planta · Control de extracción, transporte y stock.</p>
    </header>
    {isLoading && !data ? <StatePanel tone="loading" title="Consultando el cierre diario" /> : null}
    {error ? <StatePanel tone="error" role="alert" title={noAccess?'Sin acceso a Producción':'No se pudo consultar el cierre'}
      description={noAccess?'Solicita acceso a tu administrador.':'No utilices los datos anteriores como un cierre actualizado.'}
      actions={noAccess?undefined:<Button onClick={()=>void mutate()}>Volver a intentar</Button>} /> : null}
    {!error && data && balance ? <>
      <section ref={closeRef} id="cierre-diario" aria-label="Cierre diario" className="scroll-mt-20 min-w-0 space-y-4">
        <div className="flex flex-col justify-between gap-3 border-b pb-4 lg:flex-row lg:items-end">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><CalendarDays className="size-4" aria-hidden="true"/> Último corte recibido</p>
            <p className="mt-1 text-lg font-semibold">{dayLabel(data.sourceCutoff)}</p>
            <p className="mt-1 text-xs text-muted-foreground">{history.length ? history.length+' días con información en el archivo' : 'Sin días disponibles'}{data.sourceCutoff !== data.planDate?' · No corresponde necesariamente a la jornada actual':''}</p>
          </div>
          <div className="flex w-full items-end gap-2 lg:w-auto">
            <Button type="button" variant="outline" size="icon" className="size-11 shrink-0" aria-label="Día anterior" disabled={index<=0 || isValidating} onClick={()=>chooseDate(dates[index-1])}><ChevronLeft className="size-4" /></Button>
            <label className="min-w-0 flex-1 text-xs font-medium text-muted-foreground lg:min-w-52">Día a revisar
              <select className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={selectedDate || data.selectedDate || ''} onChange={event=>chooseDate(event.target.value)} disabled={!dates.length || isValidating}>
                {!dates.length?<option value="">Sin fechas cargadas</option>:null}
                {dates.map(date=><option key={date} value={date}>{dayLabel(date,true)}</option>)}
              </select>
            </label>
            <Button type="button" variant="outline" size="icon" className="size-11 shrink-0" aria-label="Día siguiente" disabled={index<0 || index>=dates.length-1 || isValidating} onClick={()=>chooseDate(dates[index+1])}><ChevronRight className="size-4" /></Button>
          </div>
        </div>
        {changingDay ? <StatePanel tone="loading" role="status" title="Consultando el día elegido" /> : !data.selectedDate || !dates.length ? <StatePanel tone="neutral" title="Todavía no hay un cierre diario disponible" description="Se necesita el archivo de stock de Ingeniería y Planificación para conciliar el movimiento del mineral." actions={<Button asChild><Link href="/dashboard/produccion/actualizar-fuentes">Consultar fuentes</Link></Button>} /> : <>
          <div role="status" className="flex flex-col gap-4 border-l-2 border-primary bg-muted/30 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className={cn('flex items-center gap-2 text-sm font-semibold',status?.tone)}>
                {selected?.needsReview || balance.status!=='source_balanced' || balance.continuity?.requiresReview?<AlertTriangle className="size-4 shrink-0" aria-hidden="true"/>:<CheckCircle2 className="size-4 shrink-0" aria-hidden="true"/>}
                {status?.label}{selected?.workflowState==='acknowledged'?' · Ajuste revisado':selected?.workflowState==='submitted'?' · En revisión de jefatura':selected?.workflowState==='returned'?' · Devuelto':''}
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{pending.length ? pending.length+' de '+history.length+' días requieren revisión de diferencias o información.' : 'No hay revisiones pendientes; las cifras y salvedades de origen se conservan.'}</p>
              <p className="mt-1 text-xs text-muted-foreground">La recepción física requiere respaldo independiente del transporte informado.</p>
            </div>
            <Button className="min-h-11 w-full shrink-0 sm:w-auto" onClick={(selected?.workflowPending ?? selected?.needsReview)?(data.review?.available&&data.review.kind?showReview:showEvidence):nextPending?()=>chooseDate(nextPending.date):showEvidence}>
              {(selected?.workflowPending ?? selected?.needsReview)?(data.review?.available&&data.review.kind?'Gestionar revisión':'Revisar respaldo del día'):nextPending?'Revisar día pendiente':'Ver respaldo del cierre'}<ArrowRight className="ml-2 size-4" aria-hidden="true"/>
            </Button>
          </div>
          <section aria-label="Flujo de mineral" className="overflow-hidden border-y">
            <div className="grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] xl:divide-x">
              <div className="space-y-4 px-3 py-5 sm:px-4">
                <p className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><span>01 · Minas</span><ArrowRight className="hidden size-4 xl:block" aria-hidden="true"/><ArrowDown className="size-4 xl:hidden" aria-hidden="true"/></p>
                <div className="space-y-3">
                  <FlowMetric label="Peumo" value={quantity(dailyMine('peumo'))}/>
                  <FlowMetric label="Don Jaime" value={quantity(dailyMine('don_jaime'))}/>
                </div>
              </div>
              <div className="space-y-4 border-t px-3 py-5 sm:border-t-0 sm:border-l sm:px-4 xl:border-l-0">
                <p className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><span>02 · Transporte</span><ArrowRight className="hidden size-4 xl:block" aria-hidden="true"/><ArrowDown className="size-4 xl:hidden" aria-hidden="true"/></p>
                <FlowMetric label="Total informado" value={quantity(balance.transport)} />
                <p className="text-xs text-muted-foreground">Sujeto a confirmación de recepción.</p>
              </div>
              <div className="space-y-4 border-t px-3 py-5 sm:px-4 xl:border-t-0">
                <p className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><span>03 · Planta</span><ArrowRight className="hidden size-4 xl:block" aria-hidden="true"/><ArrowDown className="size-4 xl:hidden" aria-hidden="true"/></p>
                <FlowMetric label="Consumo" value={quantity(balance.consumption)}/>
                <p className="text-sm text-muted-foreground">Saldo inicial <span className="block font-medium text-foreground tabular-nums">{quantity(balance.opening)}</span></p>
              </div>
              <div className="space-y-4 border-t bg-muted/25 px-3 py-5 sm:border-l sm:px-4 xl:border-t-0 xl:border-l-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">04 · Stock de Planta</p>
                <FlowMetric label="Saldo final informado" value={quantity(balance.closingReported)} prominent />
                <p className="text-sm text-muted-foreground">Variación del día <span className="block font-medium text-foreground tabular-nums">{signed(balance.calculatedChange)}</span></p>
              </div>
            </div>
          </section>
          {balance.continuity?.requiresReview ? <div className="border-l-2 border-primary py-2 pl-4 text-sm" role="note"><p className="font-semibold">Ajuste de apertura: {signed(balance.continuity.adjustment)}</p><p className="mt-1 text-muted-foreground">Cierre anterior {quantity(balance.continuity.previousClosing)} · apertura informada {quantity(balance.continuity.currentOpening)}. No corresponde al consumo del día.</p></div>:null}
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-8">
            <section aria-labelledby="balance-heading" className="min-w-0">
              <h2 id="balance-heading" className="text-base font-semibold">Comprobación del cierre</h2>
              <dl className="mt-2 divide-y text-sm">
                <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Saldo final calculado</dt><dd className="text-right font-medium tabular-nums">{quantity(balance.closingCalculated)}</dd></div>
                {([['Transporte frente a extracción',balance.deltas.transport],['Variación del saldo',balance.deltas.change],['Diferencia de stock',balance.deltas.stock]] as const).map(([label,value])=><div key={label} className="flex justify-between gap-3 py-2"><dt>{label}</dt><dd className={cn('text-right font-medium tabular-nums',value===null?'text-muted-foreground':value===0?'text-secondary':'text-destructive')}>{signed(value)}</dd></div>)}
              </dl>
            </section>
            <section aria-labelledby="pending-heading" className="min-w-0">
              <h2 id="pending-heading" className="text-base font-semibold">Días por revisar</h2>
              {pending.length ? <ul className="mt-2 divide-y">{pending.slice(-3).reverse().map(day=><li key={day.date}><button type="button" onClick={()=>chooseDate(day.date)} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0"><span className="block font-medium">{dayLabel(day.date,true)}</span><span className={cn('block text-xs',dayStatus(day).tone)}>{dayStatus(day).label}</span></span><ChevronRight className="size-4 shrink-0" aria-hidden="true"/></button></li>)}</ul>:<p className="mt-3 text-sm text-muted-foreground">No hay revisiones pendientes en los días disponibles. Esto no constituye aprobación operacional.</p>}
              {pending.length>3?<p className="mt-2 text-xs text-muted-foreground">Los demás días se encuentran en el historial.</p>:null}
            </section>
          </div>
          {data.review&&data.selectedDate?<MinasClosureReview key={data.selectedDate+'-'+(data.review.revision??'pending')+'-'+(data.review.latest?.id??'new')} review={data.review} date={data.selectedDate} onRecorded={()=>mutate()}/>:null}
        </>}
      </section>
      {!changingDay ? <>
      <section aria-labelledby="monthly-heading" className="space-y-4 border-t pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 id="monthly-heading" className="text-lg font-semibold">Producción y programa mensual</h2><Link href="/dashboard/produccion/inteligencia" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">Ver Mina / Sector <ArrowRight className="size-4" aria-hidden="true"/></Link></div>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:gap-8">
          <div className="min-w-0 space-y-4">
            <div><h3 className="text-base font-semibold">Avance frente a la referencia informada</h3><p className="mt-1 text-xs text-muted-foreground">{data.monthlySummary.cutoff?dayLabel(data.monthlySummary.cutoff)+' · Estadísticas de extracción del mismo período.':'No hay estadísticas disponibles para el día seleccionado.'}</p></div>
            {data.monthlySummary.status==='reported'?data.monthlySummary.rows.map(row=><div key={row.key} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm"><span className="font-semibold">{row.name}</span><span className={cn('font-semibold tabular-nums',row.compliance===null?'text-muted-foreground':row.compliance>=100?'text-secondary':'text-primary')}>{row.compliance===null?'Sin comparación':percentages.format(row.compliance)+'%'}</span></div>
              {row.compliance!==null?<div role="meter" aria-label={'Cumplimiento al corte '+row.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,Math.max(0,row.compliance))} aria-valuetext={percentages.format(row.compliance)+' por ciento del plan al corte'} className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full',row.compliance>=100?'bg-secondary':'bg-primary')} style={{width:Math.min(100,Math.max(0,row.compliance))+'%'}}/></div>:null}
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm"><span>Real <strong className="tabular-nums">{metricQuantity(row.actual)}</strong></span><span className="text-muted-foreground">Esperado al corte {metricQuantity(row.expected)}</span></div>
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>Meta mensual de la estadística: {metricQuantity(row.target)}</span><span>Desviación: {row.gap===null?'Sin comparación':(row.gap>0?'+':'')+tons.format(row.gap)+' '+(row.actual?.unit??'t')}</span></div>
               {row.monthProgress!=null||row.remaining!=null?<p className="text-xs text-muted-foreground">Avance mensual de referencia: {row.monthProgress==null?'Sin comparación':percentages.format(row.monthProgress)+'%'} · Pendiente: {row.remaining==null?'Sin dato':tons.format(row.remaining)+' '+(row.actual?.unit??'')}</p>:null}
               {row.projection?<p className="text-xs text-muted-foreground">Escenario de cierre al ritmo calendario: {tons.format(row.projection.amount)} {row.projection.unit} ({row.projection.elapsedDays}/{row.projection.totalDays} días). No es un plan aprobado.</p>:null}
               {row.closureCoverage?.expectedDays!=null?<p className="text-xs text-muted-foreground">Cierres diarios con extracción: {row.closureCoverage.days}/{row.closureCoverage.expectedDays} días al {dayLabel(row.closureCoverage.through)}. No se suman nuevamente al acumulado.</p>:null}
            </div>):<p className="text-sm text-muted-foreground">{data.monthlySummary.status==='conflict'?'Hay dos estadísticas del mismo corte. Se necesita identificar la versión vigente.':data.monthlySummary.status==='unavailable'?'No fue posible consultar las estadísticas; el cierre diario sigue disponible.':'Falta una estadística del mismo período con fecha igual o anterior al día elegido.'}</p>}
          </div>
          <div className="min-w-0 space-y-4 border-t pt-4 xl:border-t-0 xl:border-l xl:pl-6 xl:pt-0">
            <p className="text-xs text-muted-foreground">Programa del período del cierre: {dayLabel(data.selectedProgramDate ?? data.selectedDate)}.</p>
            <DocumentedProgramSummary program={data.selectedProgram} mode="mines" showDetails={false}/>
          </div>
        </div>
      </section>
      {restrictions?<section id="restricciones" aria-label="Restricciones del programa" className="space-y-3 border-t pt-5"><div><h2 className="text-lg font-semibold">Restricciones del programa</h2><p className="text-xs text-muted-foreground">{dayLabel(restrictions.periodStart)} a {dayLabel(restrictions.asOf)} · Señales para revisión, no causas acreditadas de desviaciones.</p></div>{restrictions.mines.map(mine=><div key={mine.key} className="space-y-2 border-b pb-3"><h3 className="font-medium">{mine.name}</h3>{data.monthlySummary.cutoff?.slice(0,7)===restrictions.periodStart.slice(0,7)?(()=>{const row=data.monthlySummary.rows.find(r=>r.key===mine.key);return row?.gap!=null&&row.gap<0?<p className="text-sm">Brecha frente a referencia informada: {tons.format(row.gap)} {row.actual?.unit??''} al {dayLabel(data.monthlySummary.cutoff)}. Contrastar con las señales siguientes.</p>:null})():<p className="text-xs text-muted-foreground">El avance histórico no se compara con restricciones del mes actual.</p>}<div className="divide-y">{mine.signals.map(signal=><div key={signal.key} className="py-2 text-sm"><p className="font-medium">{signal.title}</p><p className="text-xs text-muted-foreground break-words">{signal.detail}</p>{signal.href?<Link href={signal.href} className="inline-block py-1 text-xs font-medium text-primary hover:underline">Consultar fuente</Link>:null}</div>)}</div></div>)}</section>:null}
      {history.length?<Disclosure title="Historial de cierres" subtitle={history.length+' días disponibles · '+pending.length+' por revisar'}>
        <div className="hidden grid-cols-[1.15fr_1fr_1fr_1fr_1.4fr] gap-3 border-b pb-2 text-xs font-medium text-muted-foreground lg:grid"><span>Fecha</span><span>Peumo</span><span>Don Jaime</span><span>Stock final</span><span>Estado</span></div>
        <ul className="divide-y">{[...history].reverse().map(day=><li key={day.date}><button type="button" aria-current={day.date===data.selectedDate?'date':undefined} onClick={()=>chooseDate(day.date)} className={cn('grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:grid-cols-[1.15fr_1fr_1fr_1fr_1.4fr] lg:gap-3',day.date===data.selectedDate&&'bg-muted/50')}>
          <span className="font-medium">{dayLabel(day.date,true)}</span><span className="hidden tabular-nums lg:block">{quantity(day.peumoTons)}</span><span className="hidden tabular-nums lg:block">{quantity(day.donJaimeTons)}</span><span className="text-right tabular-nums lg:text-left">{quantity(day.closingTons)}</span><span className={cn('col-span-2 text-xs lg:col-span-1',dayStatus(day).tone)}>{dayStatus(day).label}{day.workflowState==='acknowledged'?' · Ajuste revisado':day.workflowState==='submitted'?' · En jefatura':day.workflowState==='returned'?' · Devuelto':''}</span>
        </button></li>)}</ul>
      </Disclosure>:null}
      <Disclosure id="respaldo-cierre" detailsRef={evidenceRef} title="Respaldos y método" subtitle="Documentos, hojas y filas que sustentan las cifras">
        <dl className="divide-y">
          {data.mines.map(mine=><EvidenceLine key={mine.key} label={'Extracción '+mine.name} source={mine.extraction.source}/>)}
          <EvidenceLine label="Transporte" source={balance.sources.transport}/>
          <EvidenceLine label="Consumo" source={balance.sources.consumption}/>
          <EvidenceLine label="Saldo inicial" source={balance.sources.opening}/>
          <EvidenceLine label="Variación informada" source={balance.sources.change}/>
          <EvidenceLine label="Saldo final" source={balance.sources.closing}/>
          {data.monthlySummary.sourceFile?<div className="py-3 text-sm"><dt className="font-medium">Estadísticas mensuales</dt><dd className="mt-1 break-words text-muted-foreground">{data.monthlySummary.sourceFile} · {dayLabel(data.monthlySummary.cutoff)}{data.monthlySummary.rows.map(row=><span key={row.key} className="mt-1 block text-xs">{row.name}: {([row.actual,row.expected,row.target].filter((metric):metric is Metric=>metric!==null).map(metric=>[metric.sheet,metric.row].join(' · fila ')).filter((value,i,all)=>all.indexOf(value)===i).join('; ')||'Sin referencia')}</span>)}</dd></div>:null}
          {data.mines.filter(mine=>mine.program).map(mine=><div key={mine.key} className="py-3 text-sm"><dt className="font-medium">Programa {mine.name}</dt><dd className="mt-1 break-words text-muted-foreground">{mine.program?.source?.file ?? 'Sin documento identificado'} · {mine.program?.sourceReference ?? 'Sin referencia de línea'}{mine.program?.approvedBy?<span className="block text-xs">Aprobador registrado: {mine.program.approvedBy}</span>:null}</dd></div>)}
        </dl>
        {data.historicalPlantBalance?<p className="mt-3 text-sm text-muted-foreground">Saldo en el registro histórico de Planta: {quantity(data.historicalPlantBalance.closing_tons)}. Se mantiene separado del balance de la planilla.</p>:null}
        <p className="mt-3 text-sm text-muted-foreground">Saldo calculado = saldo inicial + transporte informado − consumo. Las diferencias entre cierres semanales se muestran como ajustes de apertura. Las metas mensuales no se distribuyen automáticamente en días.</p>
        <Link href="/dashboard/produccion/fuentes" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Consultar documentos registrados <ArrowRight className="size-4" aria-hidden="true"/></Link>
      </Disclosure>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <Link href="/dashboard/produccion/actualizar-fuentes" className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">Consultar actualización de fuentes</Link>
        <Button variant="ghost" disabled={isValidating} onClick={()=>void mutate()}><RefreshCw className={cn('mr-2 size-4',isValidating&&'animate-spin motion-reduce:animate-none')} aria-hidden="true"/>Actualizar información</Button>
      </footer>
      </>:null}
    </>:null}
  </div>;
}
