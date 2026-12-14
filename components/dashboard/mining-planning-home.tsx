'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, CalendarDays, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderContent, PageHeaderEyebrow, PageHeaderTitle, PageHeaderDescription, PageHeaderActions } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
import type { useModuleAccess } from '@/hooks/use-module-access';
import { PERSONA_DASHBOARDS } from '@/lib/dashboard/persona-dashboard';
import { buildMiningPlanningHome, miningPlanningLinks, type MiningPlanningRole, type DailyClosureData } from '@/lib/dashboard/mining-planning-home.mjs';

type Task = {task_key:string;title:string;role_action:string|null;evidence_summary:string|null;responsibility:'owner'|'support'|'escalation'};
type InboxData = {profile?:{cargoId?:string|null};tasks?:Task[];coverageAvailable?:boolean;degraded?:boolean};
type ScopedKey = readonly [string,string,string];
const DAILY = '/api/produccion/minas/daily';
const INBOX = '/api/actions/inbox';
const format = new Intl.NumberFormat('es-CL',{maximumFractionDigits:2});
const percent = new Intl.NumberFormat('es-CL',{maximumFractionDigits:1});
const quantity = (value:number|null, unit='t') => value===null?'Sin dato':format.format(value)+' '+unit;
const dateLabel = (date:string|null|undefined) => date && /^\d{4}-\d{2}-\d{2}$/.test(date)
  ? new Date(date+'T12:00:00Z').toLocaleDateString('es-CL',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Sin fecha';
async function readJson<T>(url:string):Promise<T>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!response.ok) throw new Error('No se pudo recuperar la información autorizada.');
  return response.json() as Promise<T>;
}

export function MiningPlanningHome({role,access}:{role:MiningPlanningRole;access:ReturnType<typeof useModuleAccess>}){
  const config=PERSONA_DASHBOARDS[role];
  const lead=role==='mining_planning_lead';
  const scope=access.ready&&!access.error&&access.hasCargo&&access.cargoId&&access.userId&&access.organizationId
    ? {cargoId:access.cargoId,userId:access.userId,org:access.organizationId}:null;
  const canReadClosure=Boolean(scope&&access.canView('prod_operaciones'));
  const dailyKey:ScopedKey|null=scope&&canReadClosure?[DAILY,scope.org,JSON.stringify([scope.userId,scope.cargoId])]:null;
  const inboxKey:ScopedKey|null=scope?[INBOX,scope.org,JSON.stringify([scope.userId,scope.cargoId])]:null;
  const daily=useSWR<DailyClosureData>(dailyKey,([url]:ScopedKey)=>readJson<DailyClosureData>(url),{revalidateOnFocus:false,shouldRetryOnError:false});
  const inbox=useSWR<InboxData>(inboxKey,([url]:ScopedKey)=>readJson<InboxData>(url),{revalidateOnFocus:false,shouldRetryOnError:false});
  const model=canReadClosure&&!daily.error&&daily.data?buildMiningPlanningHome(daily.data,role):null;
  const links=scope?miningPlanningLinks(access.canView,access.canEdit):[];
  const inboxReady=Boolean(scope&&!inbox.error&&!inbox.data?.degraded&&inbox.data?.coverageAvailable===true&&inbox.data.profile?.cargoId===scope.cargoId);
  const tasks=inboxReady?(inbox.data?.tasks??[]).filter(task=>task.responsibility==='owner'||task.responsibility==='escalation'||(!lead&&task.responsibility==='support')).slice(0,3):[];
  if(!scope) return <StatePanel tone="warning" title="No se pudo verificar tu jornada" description="No se mostrarán datos hasta confirmar tu identidad y cargo." />;

  return <div className="min-w-0 space-y-6" data-testid="mining-planning-home">
    <PageHeader>
      <PageHeaderContent>
        <PageHeaderEyebrow>{config.eyebrow}</PageHeaderEyebrow>
        <PageHeaderTitle>{config.title}</PageHeaderTitle>
        <PageHeaderDescription>{access.fullName?access.fullName+' · ':''}{config.description}</PageHeaderDescription>
      </PageHeaderContent>
      {canReadClosure?<PageHeaderActions><Button asChild><Link prefetch={false} href={config.primaryAction.href}>{config.primaryAction.label}<ArrowRight className="size-4" aria-hidden="true"/></Link></Button></PageHeaderActions>:null}
    </PageHeader>

    {!canReadClosure?<StatePanel tone="neutral" title="Sin acceso al cierre Minas–Planta" description="Tu matriz de permisos no habilita la consulta de Producción."/>:daily.error?<StatePanel tone="error" title="No se pudo consultar el cierre" description="No se mostrarán cifras anteriores como actualizadas." actions={<Button variant="outline" onClick={()=>void daily.mutate()}>Reintentar</Button>}/>:!model?<StatePanel tone="loading" title="Consultando cierres y programa mensual"/>: <>
      <section aria-label={config.attentionTitle} className="space-y-3">
        <div><h2 className="text-lg font-semibold">{config.attentionTitle}</h2><p className="text-sm text-muted-foreground">{config.attentionSubtitle}</p></div>
        {model.priorities.length?<div className="divide-y rounded-lg border bg-card">{model.priorities.map(item=><Link key={item.key} href={item.href} prefetch={false} className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{item.title}{item.date?' · '+dateLabel(item.date):''}</span><span className="mt-1 block text-xs text-muted-foreground">{item.detail}</span></span><ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/></Link>)}</div>:<p className="text-sm text-muted-foreground">No se identificaron diferencias en las fuentes consultadas. Esto no certifica la operación ni reemplaza la revisión del responsable.</p>}
      </section>

      <section aria-label="Último corte disponible" className="space-y-3 border-y py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Último cierre disponible</h2><span className="inline-flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="size-4" aria-hidden="true"/>{dateLabel(model.sourceCutoff)}{model.isHistorical?' · Corte histórico':''}</span></div>
        <div className="min-w-0"><p className="text-xs text-muted-foreground">Stock final reportado · Planta compartida</p><p className="mt-1 break-words text-2xl font-semibold tabular-nums">{quantity(model.closingReported)}</p><p className="mt-1 text-xs text-muted-foreground">{model.selectedDate?'Saldo del '+dateLabel(model.selectedDate)+'. ':''}{model.historyCount} días disponibles{model.pendingCount?' · '+model.pendingCount+' por revisar':''}. {model.receiptVerified?'Recepción acreditada en la fuente consultada.':'El balance de la planilla no acredita recepción física.'}</p></div>
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs font-medium text-muted-foreground">Extracción vs referencia informada al {dateLabel(model.monthlyCutoff)}</p>
          {model.monthlyRows.length?<div className="grid gap-3 sm:grid-cols-2">{model.monthlyRows.map(row=><div key={row.key} className="min-w-0 border-b pb-3 last:border-b-0 sm:border-b-0 sm:pb-0"><p className="text-sm font-medium">{row.name}</p><p className="mt-1 text-xl font-semibold tabular-nums">{row.compliance===null?'Sin comparación':percent.format(row.compliance)+'%'}</p><p className="text-xs text-muted-foreground">Real: {row.actual?quantity(row.actual.amount,row.actual.unit):'Sin dato'} · Plan al corte: {row.expected?quantity(row.expected.amount,row.expected.unit):'Sin dato'}</p>{row.gap!==null&&row.actual?<p className="mt-1 text-xs text-muted-foreground">Diferencia: {row.gap>0?'+':''}{quantity(row.gap,row.actual.unit)}</p>:null}{row.remaining!=null&&row.actual?<p className="mt-1 text-xs text-muted-foreground">Pendiente mensual de referencia: {quantity(row.remaining,row.actual.unit)}</p>:null}{row.projection?<p className="mt-1 text-xs text-muted-foreground">Escenario de ritmo: {quantity(row.projection.amount,row.projection.unit)} · no es un plan aprobado</p>:null}{row.closureCoverage?.expectedDays!=null?<p className="mt-1 text-xs text-muted-foreground">Cierres con extracción: {row.closureCoverage.days}/{row.closureCoverage.expectedDays} días</p>:null}</div>)}</div>:<p className="text-sm text-muted-foreground">Sin estadísticas comparables verificadas para este corte.</p>}
        </div>
        <div className="border-t pt-3"><p className="text-xs text-muted-foreground">Programa del período actual</p><p className="mt-1 text-sm font-medium">{model.programState==='approved'?'Aprobado':model.programState==='received'?'Recibido · pendiente de validación':model.programState==='conflict'?'En conflicto':model.programState==='missing'?'Sin documento':'No disponible'}{model.programCode?' · '+model.programCode:''}</p>{model.programStart&&model.programEnd?<p className="mt-1 text-xs text-muted-foreground">{dateLabel(model.programStart)} – {dateLabel(model.programEnd)}</p>:null}{model.programSource?<p className="mt-1 break-words text-xs text-muted-foreground">{model.programSource}</p>:null}<p className="mt-1 text-xs text-muted-foreground">El programa vigente y el cierre histórico son cortes distintos; no se extrapola una meta diaria sin calendario autorizado.</p></div>
      </section>
    </>}

    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Tareas del cargo</h2><Link href="/dashboard/acciones" prefetch={false} className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"><Inbox className="size-4" aria-hidden="true"/>Abrir tareas</Link></div>
      {inbox.isLoading?<StatePanel tone="loading" title="Consultando tus tareas"/>:!inboxReady?<p className="text-sm text-muted-foreground">No se pudo acreditar la cobertura de la bandeja para tu cargo.</p>:tasks.length?<div className="divide-y rounded-lg border">{tasks.map(task=><div key={task.task_key} className="px-4 py-3"><p className="text-sm font-medium">{task.title}</p><p className="mt-1 text-xs text-muted-foreground">{task.role_action||task.evidence_summary||'Consulta los antecedentes en tu bandeja.'}</p></div>)}</div>:<p className="text-sm text-muted-foreground">No hay tareas registradas para este alcance. Esto no acredita cumplimiento del programa.</p>}
    </section>

    {links.length?<details className="group rounded-lg border bg-card">
      <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">Accesos de mi área</summary>
      <nav aria-label="Accesos autorizados de Ingeniería" className="divide-y border-t">{links.map(link=><Link key={link.href} href={link.href} prefetch={false} className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"><span className="min-w-0 flex-1"><span className="block text-sm font-medium">{link.label}</span><span className="mt-1 block text-xs text-muted-foreground">{link.detail}</span></span><ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/></Link>)}</nav>
    </details>:null}
  </div>;
}
