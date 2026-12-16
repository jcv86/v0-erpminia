'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Locale } from '@/lib/i18n/dictionaries';

type Candidate = {
  workOrderId: string;
  workOrderNumber: string | null;
  title: string | null;
  priority: string | null;
  status: string | null;
  scheduledDate: string | null;
  disposition: 'pending_review' | 'required_unplanned' | 'conflict';
  hasRequirements: boolean;
};

type Payload = {
  activeOrdersTotal: number;
  activeOrdersReviewed: number;
  requirementsRegisteredOrders: number;
  withoutRegisteredRequirements: number;
  pendingReviewOrders: number;
  notRequiredOrders: number;
  requiredUnplannedOrders: number;
  conflictOrders: number;
  reviewedRegisteredOrders: number;
  attentionOrders: number;
  canDeclareMaterials: boolean;
  partial: boolean;
  reviewCandidates: Candidate[];
  mandatory: false;
  asOf: string;
};

async function fetcher(url: string): Promise<Payload> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo revisar las necesidades de materiales.');
  return payload as Payload;
}

export function MaintenanceMaterialsAttention({ locale }: { locale: Locale }) {
  const { data, error, isLoading, mutate } = useSWR<Payload>(
    '/api/maintenance/materials-attention',
    fetcher,
    { revalidateOnFocus: false },
  );
  const english = locale === 'en';
  const [expanded, setExpanded] = useState(false);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);
  const declareMaterials = async (order: Candidate, requiresMaterials: boolean) => {
    if (busyOrder || !data?.canDeclareMaterials || order.disposition !== 'pending_review') return;
    setBusyOrder(order.workOrderId);
    setDecisionError(null);
    setDecisionMessage(null);
    try {
      const response = await fetch('/api/maintenance/materials-attention', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workOrderId: order.workOrderId, requiresMaterials }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || (english ? 'Decision could not be recorded.' : 'No se pudo registrar la decisión.'));
      setDecisionMessage((order.workOrderNumber || 'OT') + (requiresMaterials ? (english ? ': materials required.' : ': requiere materiales.') : (english ? ': no materials required.' : ': no requiere materiales.')));
      await mutate();
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : (english ? 'Decision could not be recorded.' : 'No se pudo registrar la decisión.'));
    } finally {
      setBusyOrder(null);
    }
  };

  return (
    <section aria-label={english ? 'Work-order materials review' : 'Revisión de materiales por OT'} className="space-y-3 rounded-lg border bg-card p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {english ? 'Maintenance · Warehouse coordination' : 'Mantenimiento · Coordinación con Bodega'}
          </p>
          <h2 className="mt-1 text-lg font-semibold">{english ? 'Materials needed by active orders' : 'Materiales de OT activas'}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {english
              ? 'Review whether each active work order needs parts. This is optional during the warehouse transition and never prevents mechanics from closing work.'
              : 'Ariel revisa qué OT necesitan repuestos y registra cantidades cuando corresponde. Durante la transición es opcional y nunca bloquea el cierre del mecánico.'}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void mutate()} disabled={isLoading}>
          <RefreshCw className="mr-2 h-4 w-4" />{english ? 'Refresh' : 'Actualizar'}
        </Button>
      </div>

      {error ? <p role="status" className="text-sm text-destructive">{error.message}</p> : null}
      {decisionError ? <p role="alert" className="text-sm text-destructive">{decisionError}</p> : null}
      {decisionMessage ? <p role="status" className="text-sm">{decisionMessage}</p> : null}
      <div className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-3">
        {([
          [english ? 'Active work orders' : 'OT activas revisadas', data?.activeOrdersReviewed],
          [english ? 'Awaiting review' : 'Por revisar', data?.pendingReviewOrders],
          [english ? 'No materials needed' : 'No requieren materiales', data?.notRequiredOrders],
        ] as const).map(([label, value]) => (
          <div key={label} className="bg-card p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {isLoading || error || value === undefined ? '—' : value.toLocaleString('es-CL')}
            </p>
          </div>
        ))}
      </div>

      {data?.partial ? (
        <p role="status" className="text-xs text-muted-foreground">
          {english
            ? `Partial review: figures cover ${data.activeOrdersReviewed.toLocaleString('en-US')} of ${data.activeOrdersTotal.toLocaleString('en-US')} active orders. No prioritization until all are reviewed.`
            : `Revisión parcial: cifras de ${data.activeOrdersReviewed.toLocaleString('es-CL')} de ${data.activeOrdersTotal.toLocaleString('es-CL')} OT activas. Sin priorización hasta revisar todo el universo.`}
        </p>
      ) : null}
      {!error && !isLoading && data && data.reviewCandidates.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            {english ? 'Orders requiring attention' : 'OT que requieren atención'} · {data.attentionOrders}
          </p>
          <div className="divide-y rounded-md border">
            {(expanded ? data.reviewCandidates : data.reviewCandidates.slice(0, 5)).map((order) => (
              <div key={order.workOrderId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <Link href={'/dashboard/mantenimiento/ordenes-trabajo/' + order.workOrderId + '#materiales-ot'}
                  className="flex min-w-0 flex-1 items-center gap-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{order.workOrderNumber || 'OT'} · {order.title || (english ? 'Work order' : 'Sin título')}</p>
                    <p className="text-xs text-muted-foreground">{order.priority || (english ? 'Priority not set' : 'Prioridad sin definir')}{order.scheduledDate ? ' · ' + order.scheduledDate.slice(0, 10) : ''}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{order.disposition === 'required_unplanned' ? (english ? 'Register required materials' : 'Registrar materiales requeridos') : order.disposition === 'conflict' ? (english ? 'Review contradictory declaration' : 'Revisar declaración contradictoria') : (english ? 'Awaiting materials decision' : 'Definir si requiere materiales')}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
                {data.canDeclareMaterials && order.disposition === 'pending_review' ? (
                  <div className="flex flex-wrap gap-2">
                    {!order.hasRequirements ? <Button type="button" size="sm" variant="outline" disabled={busyOrder !== null} onClick={() => void declareMaterials(order, false)}>{english ? 'No materials needed' : 'No requiere materiales'}</Button> : null}
                    <Button type="button" size="sm" variant="outline" disabled={busyOrder !== null} onClick={() => void declareMaterials(order, true)}>{english ? 'Materials required' : 'Requiere materiales'}</Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {data.reviewCandidates.length > 5 ? <Button size="sm" variant="ghost" onClick={() => setExpanded(value => !value)}>{expanded ? (english ? 'Show first five' : 'Mostrar primeras cinco') : (english ? 'View all' : 'Ver todas') + ' (' + data.reviewCandidates.length + ')'}</Button> : null}
        </div>
      ) : !error && !isLoading && data && data.attentionOrders === 0 && !data.partial ? (
        <p className="text-sm text-muted-foreground">{english ? 'No active work orders to review.' : 'No hay OT activas pendientes de revisión.'}</p>
      ) : null}
      {!error && !isLoading && data && data.activeOrdersReviewed > 0 && !data.canDeclareMaterials ? <p className="text-xs text-muted-foreground">{english ? 'Read-only for your current maintenance role.' : 'Consulta: tu rol actual no permite registrar esta decisión.'}</p> : null}
      <p className="text-xs text-muted-foreground">
        {english
          ? 'No request is not a shortage. Only physically verified materials may be issued; recording a requirement does not change stock.'
          : 'Sin requerimiento no significa faltante: algunas OT no necesitan repuestos. Registrar una necesidad no genera entrega ni descuenta existencias.'}
      </p>
    </section>
  );
}
