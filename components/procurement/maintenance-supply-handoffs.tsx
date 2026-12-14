'use client';

import useSWR from 'swr';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, PackageSearch, ShoppingCart } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {useAssignedRecoveryTargets,recoveryTargets} from '@/components/actions/motil-commitments';
import {prioritizeRecoveryRows} from '@/lib/maintenance/recovery-cycle.mjs';

type SupplyNeed = {
  supply_need_id: string;
  work_order_id: string | null;
  work_order_number: string | null;
  title: string | null;
  asset_code: string | null;
  asset_name: string | null;
  supply_status: string | null;
  priority: string | null;
  required_date: string | null;
  procurement_request_id: string | null;
  required_lines: number | null;
  shortage_lines: number | null;
  total_shortage_units: number | string | null;
};

type SupplyNeedsResponse = {
  needs: SupplyNeed[];
  historicalDebt?: SupplyNeed[];
  reviewRequired?: SupplyNeed[];
  canEdit?: boolean;
  semantics?: string;
  error?: string;
};

const fetcher = async (url: string): Promise<SupplyNeedsResponse> => {
  const response = await apiFetch(url, { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudieron cargar las necesidades de Mantención.');
  return payload as SupplyNeedsResponse;
};

function ageText(requiredDate: string | null) {
  if (!requiredDate) return 'Sin fecha requerida';
  const required = new Date(requiredDate + 'T12:00:00');
  if (!Number.isFinite(required.getTime())) return 'Fecha no disponible';
  const days = Math.floor((Date.now() - required.getTime()) / 86400000);
  if (days > 0) return `Requerida hace ${days} día${days === 1 ? '' : 's'}`;
  if (days === 0) return 'Requerida hoy';
  return `Requerida en ${Math.abs(days)} día${Math.abs(days) === 1 ? '' : 's'}`;
}

export function MaintenanceSupplyHandoffs() {
  const { data, error, isLoading, mutate } = useSWR<SupplyNeedsResponse>('/api/procurement/supply-needs', fetcher, {
    revalidateOnFocus: false,
  });
  const assigned=useAssignedRecoveryTargets('Compras');
  const targets=assigned.error?[]:recoveryTargets(assigned.data);
  const targetOrders=new Map(targets.filter(item=>item.recovery_work_order_id).map(item=>[item.recovery_work_order_id,item]));
  const needs = prioritizeRecoveryRows((data?.needs || []).filter((need) => !need.procurement_request_id),targets,need=>need.work_order_id);
  const historicalDebt = data?.historicalDebt || [];
  const reviewRequired = data?.reviewRequired || [];
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!isLoading && !error && needs.length === 0 && historicalDebt.length === 0 && reviewRequired.length === 0) return null;

  async function takeNeed(need: SupplyNeed) {
    if (data?.canEdit !== true) return;
    setBusyId(need.supply_need_id);
    setActionError(null);
    try {
      const response = await apiFetch('/api/procurement/supply-needs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplyNeedId: need.supply_need_id }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'No se pudo tomar la necesidad.');
      await mutate();
    } catch (takeError) {
      setActionError(takeError instanceof Error ? takeError.message : 'No se pudo tomar la necesidad.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="shadow-none">
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle className="text-base">Necesidades desde Mantención</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Faltantes registrados en OT activas, pendientes de revisar con Bodega antes de una compra.
          </p>
        </div>
        <Badge variant={needs.length ? 'destructive' : 'secondary'}>{isLoading ? '—' : needs.length} activa(s)</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? <div className="h-20 animate-pulse rounded-lg bg-muted" /> : null}
        {error ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error.message}</div> : null}
        {actionError ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{actionError}</div> : null}

        <div className="divide-y rounded-lg border">
          {needs.map((need) => (
            <div key={need.supply_need_id} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_170px_170px_auto] lg:items-center">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <PackageSearch className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <p className="truncate font-medium">{need.work_order_number || 'OT'} · {need.asset_code || need.asset_name || 'Activo'}</p>
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">{need.title || 'Sin título'}</p>
                {need.work_order_id&&targetOrders.has(need.work_order_id)?<p className="text-xs font-medium">Compromiso de recuperación · {targetOrders.get(need.work_order_id)?.due_date}</p>:null}
              </div>

              <div>
                <p className="text-xs text-muted-foreground">Faltante</p>
                <p className="text-sm font-medium">{Number(need.shortage_lines || 0)} línea(s)</p>
              </div>

              <div>
                <p className="text-xs text-muted-foreground">Necesidad</p>
                <p className="text-sm font-medium">{ageText(need.required_date)}</p>
                <p className="text-xs text-muted-foreground">Prioridad {need.priority || 'sin dato'}</p>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                {need.work_order_id ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/dashboard/mantenimiento/ordenes-trabajo/${need.work_order_id}`}>
                      Ver OT <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                ) : null}
                {data?.canEdit === true ? <Button size="sm" onClick={() => void takeNeed(need)} disabled={busyId !== null}>
                  <ShoppingCart className="mr-2 h-4 w-4" />
                  {busyId === need.supply_need_id ? 'Tomando…' : 'Tomar necesidad'}
                </Button> : null}
              </div>
            </div>
          ))}
        </div>

        {historicalDebt.length > 0 ? (
          <div className="rounded-lg border border-dashed p-3">
            <p className="text-sm font-medium">Conciliación de OT terminadas · {historicalDebt.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              OT cerradas con faltantes heredados. Se muestran para conciliación de datos y nunca habilitan una compra nueva.
            </p>
            <div className="mt-2 space-y-2">
              {historicalDebt.map((need) => (
                <div key={need.supply_need_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{need.work_order_number || 'OT'} · {need.asset_code || need.asset_name || 'Activo'} · {Number(need.shortage_lines || 0)} línea(s)</span>
                  {need.work_order_id ? (
                    <Button asChild size="sm" variant="ghost">
                      <Link href={`/dashboard/mantenimiento/ordenes-trabajo/${need.work_order_id}`}>Revisar OT</Link>
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {reviewRequired.length > 0 ? <div className="rounded-lg border p-3 text-sm">
          <p className="font-medium">{reviewRequired.length} necesidades por verificar</p>
          <p className="text-xs text-muted-foreground">Identidad o estado no confirmado; no habilitan compra.</p>
          {reviewRequired.map(need => <div key={need.supply_need_id} className="mt-2 flex flex-wrap items-center justify-between gap-2"><span>{need.work_order_number || 'OT sin confirmar'}</span>{need.work_order_id ? <Link className="text-primary hover:underline" href={`/dashboard/mantenimiento/ordenes-trabajo/${need.work_order_id}`}>Revisar OT</Link> : null}</div>)}
        </div> : null}
        <p className="text-xs text-muted-foreground">
          Esta acción crea la solicitud operativa para Compras. No adjudica proveedor, no emite OC y no compra automáticamente.
        </p>
      </CardContent>
    </Card>
  );
}
