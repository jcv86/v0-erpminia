'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WhatsappActivityMode, WhatsappActivityFeed } from '@/lib/messages/whatsapp-operational-projection.mjs';
import type { DailyReportSummary } from '@/lib/maintenance/daily-report-summary';
import type { DailyRecoveryOrder, DailyEquipmentRecovery } from '@/lib/maintenance/daily-equipment-recovery';
import type { RecentRecoveryEntry } from '@/lib/maintenance/recovery-followup.mjs';
import { RecoveryCommitments } from '@/components/maintenance/recovery-commitments';

type Payload=WhatsappActivityFeed & {sourceLimitReached?:boolean;scopeLimited?:boolean;canViewEvidence?:boolean;mailSummary?:DailyReportSummary|null};
const titles:Record<WhatsappActivityMode,string>={
  overview:'Resumen operacional del día',plant:'Resumen diario de planta',
  mine:'Resumen diario de mina',dispatch:'Resumen diario de despachos',
  drilling:'Resumen diario de sondajes',maintenance:'Resumen diario de mantenimiento',
};
const count=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('es-CL');
const date=(value:string)=>value.split('-').reverse().join('-');
const when=(value:string|null|undefined)=>value?new Date(value).toLocaleString('es-CL',{
  timeZone:'America/Santiago',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'
}):'Sin fecha informada';
const fetcher=async(url:string):Promise<Payload>=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!response.ok)throw new Error(response.status===403?'Acceso no disponible':'No se pudo consultar el resumen.');
  const payload=await response.json();
  if(!payload.dailySummary)throw new Error('No se pudo consultar el resumen.');
  return payload;
};
const orderStatus:Record<string,string>={open:'Abierta',pending:'Pendiente',planned:'Planificada',scheduled:'Programada',assigned:'Asignada',in_progress:'En ejecución',paused:'Pausada',waiting_parts:'Espera de repuestos',waiting_procurement:'Espera de compra',pending_approval:'Pendiente de aprobación'};
const materialStatus:Record<DailyRecoveryOrder['materials'],string>={
  pending_review:'Materiales por revisar',registered_without_review:'Materiales registrados, por revisar',not_required:'No requiere materiales',
  required_unplanned:'Materiales por definir',planned:'Materiales planificados',conflict:'Materiales por conciliar',unavailable:'Abastecimiento no comprobado',
};
function RecoveryOrderDetail({order}:{order:DailyRecoveryOrder}){
  const signals=[
    (order.shortageLines??0)>0?count(order.shortageLines)+' líneas con faltantes':null,
    (order.reservedLines??0)>0?count(order.reservedLines)+' productos con reserva por entregar':null,
    (order.openSupplyNeeds??0)>0?count(order.openSupplyNeeds)+' necesidades abiertas':null,
    (order.openRequests??0)>0?count(order.openRequests)+' solicitudes de compra abiertas':null,
    (order.pendingOrders??0)>0?count(order.pendingOrders)+' compras por recibir':null,
  ].filter(Boolean);
  return <div className="space-y-1 py-2">
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <Link prefetch={false} href={'/dashboard/mantenimiento/ordenes-trabajo/'+encodeURIComponent(order.id)} className="font-medium underline underline-offset-2">{order.number||'Ver OT'}</Link>
      <span className="text-xs text-muted-foreground">{orderStatus[order.status||'']||'Estado por comprobar'}</span>
    </div>
    <p className="text-xs text-muted-foreground">{materialStatus[order.materials]}{signals.length?' · '+signals.join(' · '):''}</p>
    {order.followup?<div className="space-y-1 text-xs text-muted-foreground">
      <p>{order.followup.activityState==='available'?
        <>Último registro {when(order.followup.lastActivityAt)}{order.followup.reviewActivity?' · '+count(order.followup.hoursSinceActivity)+' h sin nuevo registro de actividad':''}{!order.followup.lastProgressAt?' · Sin avance documentado posterior al alta':''}{order.followup.timerRunning?' · Cronómetro activo':''}</>:
        <>Actividad reciente no comprobada{order.followup.timerRunning?' · Cronómetro activo':''}</>}</p>
      {order.followup.purchaseState!=='available'?<p>Compromisos de compra por conciliar.</p>:null}
      {order.followup.commitments.map((commitment,index)=><p key={index}>{commitment.number||'Orden de compra'} · {commitment.expectedDate?'Entrega prevista '+date(commitment.expectedDate):'Sin fecha de entrega'}{commitment.overdue?' · Atrasada':''}{commitment.status==='partially_received'?' · Recepción parcial':''}</p>)}
      {(order.followup.purchaseCount??0)>order.followup.commitments.length?<p>Ver los demás compromisos en la OT.</p>:null}
    </div>:null}
    <p className="text-xs">{order.owner} · {order.nextAction}</p>
  </div>;
}
function historyStateLabel(state:RecentRecoveryEntry['state']){
  switch(state){
    case 'available_validated':return 'Disponible según reporte validado';
    case 'available_review':return 'Disponible informado, por validar';
    case 'no_update':return 'Sin reporte de hoy';
    case 'still_reported':return 'Fuera de servicio informado';
    default:return 'Condición por conciliar';
  }
}
function EquipmentRecoveryDetail({recovery}:{recovery?:DailyEquipmentRecovery}){
  if(recovery?.state==='restricted')return <p className="text-xs text-muted-foreground">Consulta tus órdenes asignadas en Mi trabajo.</p>;
  if(recovery?.state!=='available')return <p className="text-xs text-muted-foreground">No fue posible comprobar las OT y el abastecimiento.</p>;
  if(!recovery.orders.length)return <p className="text-xs text-muted-foreground">Sin OT activa identificada en este alcance. Confirmar necesidad de intervención.</p>;
  return <div className="mt-2 divide-y divide-border border-t">
    <p className="py-2 text-xs font-medium">{count(recovery.orders.length)} {recovery.orders.length===1?'OT activa vinculada al equipo':'OT activas vinculadas al equipo'}</p>
    {recovery.orders.slice(0,3).map(order=><RecoveryOrderDetail key={order.id} order={order}/>)}
    {recovery.orders.length>3?<p className="py-2 text-xs text-muted-foreground">Ver las demás órdenes en la ficha del equipo.</p>:null}
  </div>;
}
export function WhatsappOperationalUpdates({mode='overview',variant='area'}:{mode?:WhatsappActivityMode;variant?:'area'|'work'}){
  const recoveryOnly=mode==='maintenance'&&variant==='work';
  const title=recoveryOnly?'Recuperación de equipos · hoy':titles[mode];
  const {data,error,isLoading,mutate}=useSWR<Payload>(
    '/api/produccion/whatsapp-activity?mode='+encodeURIComponent(mode),fetcher,
    {refreshInterval:300000,revalidateOnFocus:true,revalidateOnReconnect:true,refreshWhenHidden:false,dedupingInterval:60000});
  const summary=data?.dailySummary;
  const mail=data?.mailSummary;
  const availableMail=mail?.state==='available';
  const focus=mail?.recoveryFocus;
  const history=mail?.recoveryHistory;
  const historyById=new Map(history?.entries.map(item=>[item.assetId,item])??[]);
  const outcomes=history?.state==='available'?history.entries.filter(item=>item.state!=='still_reported'):[];
  const focusById=new Map(focus?.entries.map(item=>[item.assetId,item])??[]);
  const orderedExceptions=[...(mail?.exceptions?.entries??[])].sort((a,b)=>
    (focus?.entries.findIndex(item=>item.assetId===a.assetId)??0)-(focus?.entries.findIndex(item=>item.assetId===b.assetId)??0));
  return <section aria-label={title} className="rounded-lg border border-border bg-card px-4 py-3 sm:px-5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-semibold">{title}</h2>
      {summary?.date?<span className="text-xs text-muted-foreground">{date(summary.date)}</span>:null}
    </div>
    {isLoading?<p role="status" className="mt-2 text-sm text-muted-foreground">Consultando novedades…</p>:null}
    {error?<div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <p role="alert" className="text-sm text-muted-foreground">No se pudo actualizar el resumen.</p>
      <Button size="sm" variant="ghost" onClick={()=>void mutate()}>Reintentar</Button>
    </div>:null}
    {!error&&summary?<div className="mt-3 space-y-2 text-sm">
      {availableMail&&mail.exceptions&&mail.exceptions.total>0?<div className="border-l-2 border-amber-500 pl-3">
        <p className="font-medium">{count(mail.exceptions.total)} {mail.exceptions.total===1?'equipo reportado fuera de servicio':'equipos reportados fuera de servicio'}</p>
        {focus?.state==='available'?<p className="mt-1 text-sm">{count(focus.withoutOrder)} sin OT activa identificada · {count(focus.linkReview)} con OT candidatas por validar{(focus.unresolved??0)>0?' · '+count(focus.unresolved)+' sin detalle comprobado':''}.</p>:null}
        <p className="text-xs text-muted-foreground">Revisiones sugeridas en el detalle consultado; no son detenciones confirmadas ni causas acreditadas.</p>
      </div>:null}
      {recoveryOnly&&focus?.state==='no_reports'?<p className="text-muted-foreground">Sin reportes diarios comprobados para esta fecha.</p>:null}
      {recoveryOnly&&focus?.state==='available'&&focus.reported===0?<p className="text-muted-foreground">Sin equipos identificados como fuera de servicio en los reportes de hoy.</p>:null}
      {!recoveryOnly&&availableMail?<><p className="font-medium">{count(mail.reports)} versiones de reportes diarios recibidas</p>
        <p className="text-muted-foreground">{count(mail.linked)} de {count(mail.observations)} registros vinculados a equipos{(mail.observations??0)>(mail.linked??0)?<> · <span className="text-foreground">{count((mail.observations??0)-(mail.linked??0))} sin vínculo válido</span></>:null}.</p></>:null}
      {mail?.state==='unavailable'?<p className="text-muted-foreground">No fue posible comprobar los reportes diarios.</p>:null}
      {!recoveryOnly&&!data.scopeLimited?<p>{summary.observations>0?<><span className="font-medium">{count(summary.reports)} reportes con novedades</span>{summary.pending>0?<> · {count(summary.pending)} bloques informados como pendientes</>:null}.</>:<>Sin novedades clasificadas hoy.</>}</p>:null}
      {data.scopeLimited?<p className="text-xs text-muted-foreground">Se muestran los reportes de tu faena. Las novedades sin faena confirmada no se incluyen.</p>:null}
      {!recoveryOnly&&!data.scopeLimited&&data.sourceLimitReached?<p className="text-xs text-muted-foreground">Resumen de las fuentes recientes disponibles; cobertura no exhaustiva.</p>:null}
      <p className="text-xs text-muted-foreground">Información reportada; no certifica la ejecución ni reemplaza el estado validado.</p>
      <details className="group border-t border-border pt-2">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-sm py-1 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
          Ver más <ChevronDown aria-hidden className="h-4 w-4 transition-transform group-open:rotate-180"/>
        </summary>
        <div className="space-y-3 pt-2">
          {availableMail&&mail.exceptions&&mail.exceptions.total>0?<section aria-label="Equipos reportados fuera de servicio" className="space-y-1">
            <h3 className="font-medium">Equipos que requieren comprobación</h3>
            <div className="divide-y divide-border">
              {orderedExceptions.map(item=><div key={item.assetId} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="break-words font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">{item.mine||'Faena por conciliar'} · {item.conflict?'Reportes contradictorios':'Fuera de servicio informado'}</p></div>
                  <Link prefetch={false} href={'/dashboard/mantenimiento/equipos/'+encodeURIComponent(item.assetId)+'/ficha'} className="shrink-0 text-xs underline underline-offset-2">Ver equipo</Link>
                </div>
                {historyById.get(item.assetId)?.state==='still_reported'?<p className="mt-1 text-xs text-muted-foreground">Reportado desde {date(historyById.get(item.assetId)!.observedSince)} · {count(historyById.get(item.assetId)!.reportedDays)} días con reporte consecutivo (no horas de detención).</p>:null}
                {focusById.has(item.assetId)?<p className="mt-2 text-xs font-medium">{focusById.get(item.assetId)?.label} · {focusById.get(item.assetId)?.owner}</p>:null}
                <p className="mt-1 text-xs text-muted-foreground">OT del equipo: candidatas, no intervenciones confirmadas para esta falla.</p>
                <EquipmentRecoveryDetail recovery={mail.recoveryByAsset?.[item.assetId]}/>
              </div>)}
            </div>
            {mail.exceptions.hiddenCount>0?<p className="text-xs text-muted-foreground">{count(mail.exceptions.hiddenCount)} equipos sin detalle disponible para este alcance.</p>:null}
          </section>:null}
          {history?.state==='available'&&outcomes.length>0?<section aria-label="Seguimiento reciente" className="space-y-2 border-t border-border pt-2">
            <h3 className="font-medium">Seguimiento últimos 7 días</h3>
            <div className="divide-y divide-border">{outcomes.map(item=><Link key={item.assetId} prefetch={false}
              href={'/dashboard/mantenimiento/equipos/'+encodeURIComponent(item.assetId)+'/ficha'} className="block py-2 hover:bg-muted/30">
              <p className="font-medium">{item.name}</p>
              <p className="text-xs text-muted-foreground">{item.mine||'Faena por conciliar'} · {historyStateLabel(item.state)} · último reporte {date(item.latestDay)}</p>
            </Link>)}</div>
          </section>:null}
          {history?.state==='available'&&(history.hiddenCount??0)>0?<p className="text-xs text-muted-foreground">Seguimiento: {count(history.hiddenCount)} equipos sin detalle comprobable en este alcance.</p>:null}
          {history?.state==='unavailable'?<p className="text-xs text-muted-foreground">Historial de recuperación no comprobado.</p>:null}
          {!recoveryOnly&&availableMail&&mail.mines.length>0?<div className="divide-y divide-border">
            {mail.mines.map(mine=><div key={mine.mine} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{mine.mine}</span>
              <span className="text-xs text-muted-foreground">{count(mine.linked)} de {count(mine.observations)} registros vinculados · {count(mine.reports)} versiones</span>
            </div>)}
          </div>:null}
          {!recoveryOnly&&!data.scopeLimited?<><p className="text-xs text-muted-foreground">Última novedad: {when(data.latestReportedAt)}</p>
            <div className="divide-y divide-border">{summary.categories.map(category=><div key={category.label} className="space-y-1 py-2">
              <p className="font-medium">{category.label}</p>
              <p className="text-xs text-muted-foreground">{count(category.observations)} bloques informados · {count(category.pending)} pendientes · {count(category.planned)} planificados · {count(category.reportedDone)} declarados realizados · {count(category.unclear)} por corroborar</p>
            </div>)}</div>
          </>:null}
          {mode==='maintenance'?<RecoveryCommitments focus={focus}/>:null}
          {mode==='maintenance'&&availableMail?<Link prefetch={false} href="/dashboard/mantenimiento/disponibilidad" className="text-sm underline underline-offset-2">Consultar disponibilidad</Link>:null}
          {!recoveryOnly&&data.canViewEvidence?<p><Link prefetch={false} href="/dashboard/admin/whatsapp" className="text-sm underline underline-offset-2">Ver respaldo de mensajería</Link></p>:null}
        </div>
      </details>
    </div>:null}
    {mode==='maintenance'&&(error||!summary)&&!isLoading?<RecoveryCommitments/>:null}
  </section>;
}
