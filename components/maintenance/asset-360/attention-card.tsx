// Tarjeta de atención operacional de la ficha 360.
// Extraída de asset-360-overview.tsx; consume las primitivas y helpers
// compartidos del mismo directorio.

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { date, number } from './format';
import type { Asset360MaintenancePriority } from './planning-section';
import type { EquipmentRecovery } from '@/lib/maintenance/equipment-recovery';

export function hasRecoveryAttention(recovery?: EquipmentRecovery) {
  return Boolean(recovery && (recovery.orderState === 'unavailable' || recovery.orders.length > 0
    || recovery.report.state === 'conflict' || recovery.report.state === 'unavailable' || recovery.report.normalizedState === 'unavailable'));
}

export type Asset360Attention = {
  tone: string;
  title: string;
  detail: string;
};

export type Asset360ActionableWorkOrder = {
  work_order_id: string;
  work_order_number?: string | null;
  next_action?: string | null;
  ready_to_close?: boolean;
  standard_plan_steps_pending?: number | string | null;
};

export function Asset360AttentionCard({
  criticalOpen,
  overduePreventives,
  operationalBlockers,
  pendingPlanSteps,
  planningPriorityText,
  actionableWorkOrder,
  maintenancePriority,
  recovery,
}: {
  criticalOpen: number;
  overduePreventives: number;
  operationalBlockers: number;
  pendingPlanSteps: number;
  planningPriorityText: string;
  actionableWorkOrder: Asset360ActionableWorkOrder | null;
  maintenancePriority: Asset360MaintenancePriority | undefined;
  recovery?: EquipmentRecovery;
}) {
  const attention: Asset360Attention = criticalOpen > 0
    ? { tone: 'border-destructive/40 bg-destructive/5', title: 'OT crítica abierta', detail: 'Revisar la orden crítica y su siguiente acción.' }
    : overduePreventives > 0
      ? { tone: 'border-amber-500/40 bg-amber-500/5', title: 'Preventivo vencido', detail: maintenancePriority?.recommended_action || 'Existe mantenimiento preventivo que requiere atención.' }
      : planningPriorityText.startsWith('P1')
        ? { tone: 'border-destructive/40 bg-destructive/5', title: planningPriorityText, detail: maintenancePriority?.recommended_action || 'Intervención prioritaria según planificación.' }
        : planningPriorityText.startsWith('P2')
          ? { tone: 'border-amber-500/40 bg-amber-500/5', title: planningPriorityText, detail: maintenancePriority?.recommended_action || 'Intervención próxima según planificación.' }
          : operationalBlockers > 0
            ? { tone: 'border-amber-500/40 bg-amber-500/5', title: 'Bloqueo operativo', detail: 'Existe una dependencia que impide avanzar o cerrar trabajo.' }
            : pendingPlanSteps > 0
              ? { tone: 'border-border bg-muted/20', title: 'Trabajo pendiente', detail: 'Quedan pasos de ejecución antes del cierre.' }
              : { tone: 'border-border bg-muted/10', title: 'Sin alertas operacionales', detail: 'No hay excepciones abiertas en la evidencia disponible.' };


  if (recovery && hasRecoveryAttention(recovery)) {
    const report = recovery.report;
    const reportText = report.state === 'reported'
      ? (report.normalizedState === 'unavailable'
        ? (report.confirmed ? 'Detención validada' : 'Detención informada · por validar')
        : report.normalizedState === 'available' ? 'Operativo informado' : 'Estado informado por revisar')
      : report.state === 'conflict' ? 'Reportes o identidad en conflicto'
      : report.state === 'unavailable' ? 'Reporte no disponible' : 'Sin reporte vinculado en el corte';
    const materialsLabel = { pending_review: 'Sin definición registrada', registered_without_review: 'Registrados · sin revisión formal', not_required: 'No requiere · revisado', required_unplanned: 'Requiere · sin líneas', planned: 'Definidos', conflict: 'Evidencia contradictoria', unavailable: 'Fuente incompleta' };
    const statusLabel = (value: string | null) => value === 'open' ? 'Abierta' : value === 'in_progress' ? 'En ejecución' : value === 'paused' ? 'Pausada' : value === 'assigned' ? 'Asignada' : value ? 'Estado por revisar' : 'Sin estado';
    const countLabel = (value: number | null) => value === null ? 'Sin base' : String(value);
    return (
      <Card className="shadow-none">
        <CardContent className="space-y-4 p-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Recuperación operacional</p>
            <h2 className="mt-1 text-lg font-semibold">{report.normalizedState === 'unavailable' || !recovery.orders.length ? reportText : 'Trabajo vigente del equipo'}</h2>
            {recovery.orders.length > 0 && report.normalizedState !== 'unavailable' && <p className="mt-1 text-sm">{reportText}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              Corte {report.cutoff}{report.mine ? ' · Faena informada: ' + report.mine : ''}{report.locationReview ? ' · Ubicación por confirmar' : ''}
            </p>
            {report.sourceFile ? <p className="mt-1 break-words text-xs text-muted-foreground">{report.sourceFile}</p> : null}
            {attention.title !== 'Sin alertas operacionales' && <p className="mt-2 text-sm">{attention.title} · {attention.detail}</p>}
          </div>
          {recovery.orderState === 'unavailable' ? <p className="text-sm text-muted-foreground">No fue posible comprobar las OT vigentes. No se interpreta como ausencia de trabajo.</p>
            : recovery.orders.length === 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">Sin OT canónica enlazada vigente</p>
                <p className="text-sm text-muted-foreground">Mantenimiento: validar el reporte y decidir si corresponde una intervención.</p>
                {report.state === 'reported' || report.state === 'conflict' ? <Button asChild size="sm"><Link href={`/dashboard/mantenimiento/disponibilidad/revision?corte=${encodeURIComponent(report.cutoff)}${report.mine ? '&faena=' + encodeURIComponent(report.mine) : ''}`}>Revisar reporte <ArrowRight className="ml-1 h-4 w-4" /></Link></Button> : null}
              </div>
            ) : (
              <div className="divide-y divide-border">
                {recovery.orders.map(order => (
                  <div key={order.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <p className="font-medium">{order.number || 'OT sin número'} · {statusLabel(order.status)}</p>
                        <p className="text-xs text-muted-foreground">{order.responsible || 'Responsable no informado'}{order.updatedAt ? ' · Actualizada ' + date(order.updatedAt) : ''}</p>
                      </div>
                      <Button asChild size="sm" variant="outline"><Link href={`/dashboard/mantenimiento/ordenes-trabajo/${encodeURIComponent(order.id)}${order.owner === 'Bodega' || order.materials === 'pending_review' || order.materials === 'registered_without_review' || order.materials === 'required_unplanned' ? '#materiales-ot' : ''}`}>Ver OT <ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                      <div><dt className="text-xs text-muted-foreground">Materiales</dt><dd className="font-medium">{materialsLabel[order.materials]}</dd>{order.requirementLines != null && order.requirementLines > 0 && <dd className="text-xs text-muted-foreground">{order.requirementLines} líneas registradas</dd>}{order.reviewedAt && <dd className="text-xs text-muted-foreground">Revisados {date(order.reviewedAt)}</dd>}</div>
                      <div><dt className="text-xs text-muted-foreground">Reservas</dt><dd className="font-medium">{countLabel(order.reservedLines)}{order.reservedLines !== null ? ' materiales' : ''}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Faltantes registrados</dt><dd className="font-medium">{order.materials === 'not_required' ? 'No aplica' : countLabel(order.shortageLines)}{order.shortageLines !== null ? ' líneas' : ''}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Compras</dt><dd className="font-medium">{order.openRequests === null ? 'Solicitudes sin base' : order.openRequests + ' solicitudes abiertas'}</dd><dd className="text-xs text-muted-foreground">{order.pendingOrders === null ? 'OC sin base' : order.pendingOrders + ' OC pendientes'}</dd></div>
                    </dl>
                    <p className="text-sm"><span className="font-medium">{order.owner}:</span> {order.nextAction}</p>
                  </div>
                ))}
              </div>
            )}
          <p className="text-xs text-muted-foreground">Las reservas cuentan materiales distintos y los faltantes cuentan líneas vinculadas a la OT. No constituyen confirmación de stock físico ni de recuperación del equipo.</p>
        </CardContent>
      </Card>
    );
  }

  if (attention.title === 'Sin alertas operacionales') return null;

  return (
    <Card className={`shadow-none ${attention.tone}`}>
      <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Conclusión operacional</p>
          <p className="mt-1 text-lg font-semibold">{attention.title}</p>
          {attention.detail ? <p className="mt-1 text-sm text-muted-foreground">{attention.detail}</p> : null}
        </div>
        {actionableWorkOrder ? (
          <Button asChild size="sm">
            <Link href={actionableWorkOrder.ready_to_close
                ? `/dashboard/mantenimiento/ordenes-trabajo/cierre?workOrderId=${encodeURIComponent(actionableWorkOrder.work_order_id)}`
                : `/dashboard/mantenimiento/ordenes-trabajo/${encodeURIComponent(actionableWorkOrder.work_order_id)}`}>
              {actionableWorkOrder.ready_to_close ? 'Revisar cierre' : 'Continuar trabajo'}
              <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        ) : null}
        {!actionableWorkOrder && maintenancePriority ? (
          <div className="flex flex-col items-start gap-2 text-xs text-muted-foreground sm:items-end">
            {maintenancePriority.remaining_meter != null ? (
              <p>
                Margen: {number(maintenancePriority.remaining_meter, 0)} {maintenancePriority.meter_unit || ''}
              </p>
            ) : null}
            {maintenancePriority.projected_due_at ? (
              <p className="mt-1">Proyección: {date(maintenancePriority.projected_due_at)}</p>
            ) : maintenancePriority.scheduled_date ? (
              <p className="mt-1">Programado: {date(maintenancePriority.scheduled_date)}</p>
            ) : null}
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/mantenimiento/planificacion">
                Ver planificación
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
