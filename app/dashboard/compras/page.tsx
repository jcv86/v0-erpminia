'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, Plus, Search, ShoppingCart, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
import { OperationalPipelineBoard } from '@/components/pipeline/operational-pipeline-board';
import { DataSourceStatusStrip } from '@/components/data/data-source-status-strip';
import { DataReceptionReadiness } from '@/components/data/data-reception-readiness';
import { useDataSourceStatus } from '@/hooks/use-data-source-status';
import { LaudusProcurementReadinessCard } from '@/components/integrations/laudus-procurement-readiness-card';
import { LaudusProcurementReconciliationCard } from '@/components/integrations/laudus-procurement-reconciliation-card';
import { LaudusSupplierResolutionQueueCard } from '@/components/integrations/laudus-supplier-resolution-queue-card';
import { MaintenanceSupplyHandoffs } from '@/components/procurement/maintenance-supply-handoffs';
import {MotilCommitments} from '@/components/actions/motil-commitments';

type Overview = {
  canEdit: boolean;
  canonical: {
    purchaseOrders: number;
    suppliers: number;
  };
  operational: {
    intakeRequests: number;
    operationalOrders: number;
    receipts: number;
    invoices: number;
    accountsPayable: number;
    documents: number;
    openMatchExceptions: number;
  };
};

const fetcher = async (url: string): Promise<Overview> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar Compras');
  return payload as Overview;
};

const shortcuts = [
  { href: '/dashboard/compras/flujo', label: 'Seguimiento', description: 'Ver qué compra está pendiente y cuál es el siguiente paso.', icon: ShoppingCart },
  { href: '/dashboard/compras/control-proveedores/candidatos', label: 'Cotizar', description: 'Comparar proveedores para una necesidad concreta.', icon: Search },
  { href: '/dashboard/compras/proveedores-360', label: 'Proveedores', description: 'Consultar historial y situación de cada proveedor.', icon: Users },
];

export default function ComprasPage() {
  const { data, error, isLoading, mutate } = useSWR<Overview>('/api/procurement/overview', fetcher, { revalidateOnFocus: false });
  const sourceStatus = useDataSourceStatus();
  const safeMetric = (value: number | undefined) =>
    isLoading || error || typeof value !== 'number' || !Number.isFinite(value) ? '—' : value.toLocaleString('es-CL');
  const safeReceipts = error ? '—' : data?.operational.receipts ?? '—';

  return (
    <div className="space-y-6">
      <PageHeader>
        <PageHeaderContent>
          <PageHeaderEyebrow>Abastecimiento</PageHeaderEyebrow>
          <PageHeaderTitle>Compras</PageHeaderTitle>
          <PageHeaderDescription>Fuente canónica de compras, proveedores y ejecución operacional en un solo flujo.</PageHeaderDescription>
        </PageHeaderContent>
        <PageHeaderActions>
          <Button asChild>
            <Link href="/dashboard/compras/flujo">{data?.canEdit === true ? <Plus className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}{data?.canEdit === true ? 'Nueva compra' : 'Ver seguimiento'}</Link>
          </Button>
        </PageHeaderActions>
      </PageHeader>
      <MotilCommitments area="Compras"/>

      <section aria-label="Resumen para reunión" className="grid gap-3 lg:grid-cols-3">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Necesidad</p>
          <p className="mt-2 text-sm font-medium">{isLoading||error?'—':data?.operational.intakeRequests.toLocaleString('es-CL')+' solicitudes registradas'}</p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">La necesidad conserva su origen y debe pasar por cotización/adjudicación antes de transformarse en compra.</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Ejecución</p>
          <p className="mt-2 text-sm font-medium">{isLoading||error?'—':data?.operational.operationalOrders.toLocaleString('es-CL')+' OC operativas · '+data?.operational.receipts.toLocaleString('es-CL')+' recepciones'}</p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">Seguimiento desde la orden hasta la recepción, sin confundir OC histórica con operación vigente.</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Validación</p>
          <p className="mt-2 text-sm font-medium">{isLoading||error?'—':data?.operational.openMatchExceptions.toLocaleString('es-CL')+' excepciones de conciliación abiertas'}</p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">{isLoading||error?'No se reemplaza una fuente faltante por cero.':data?.operational.invoices.toLocaleString('es-CL')+' facturas · '+data?.operational.accountsPayable.toLocaleString('es-CL')+' cuentas por pagar. La decisión final sigue siendo humana.'}</p>
          <Link href="/dashboard/compras/flujo" className="mt-3 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2">Revisar flujo <ArrowRight className="h-3 w-3"/></Link>
        </div>
      </section>

      <details className="rounded-lg border bg-card">
        <summary className="cursor-pointer px-4 py-4 text-sm font-medium">
          Fuentes y conciliación
          <span className="mt-1 block text-xs font-normal text-muted-foreground">Ver estado de Laudus, diferencias y preparación de datos.</span>
        </summary>
        <div className="space-y-4 border-t p-4">
          <DataSourceStatusStrip
            reviewHref="/dashboard/calidad-datos"
            sources={[
              sourceStatus.source('procurement', { key: 'procurement', label: 'Compras', state: 'pending', detail: 'Solicitudes, recepciones, facturas y matching operacional.' }),
              sourceStatus.source('canonical', { key: 'canonical', label: 'Base canónica', state: 'pending', detail: 'Órdenes de compra y proveedores conciliados.' }),
              sourceStatus.source('laudus', { key: 'laudus', label: 'Laudus', state: 'pending', detail: 'Verificando sincronización del ERP.' }),
              { key: 'sii', label: 'SII / DTE', state: 'updated', detail: 'Evidencia fiscal disponible cuando existe un DTE importado.' },
            ]}
          />
          <DataReceptionReadiness
            description="Compras separa evidencia canónica y operación. Las diferencias se revisan antes de modificar decisiones."
            items={[
              { label: 'Órdenes y proveedores', ready: true, detail: 'Modelo canónico disponible.' },
              { label: 'Recepciones y facturas', ready: true, detail: 'Flujo operacional disponible.' },
              { label: 'Revisión de diferencias', ready: true, detail: 'Excepciones disponibles para revisión.' },
              { label: 'Laudus', ready: sourceStatus.state('laudus') === 'updated', detail: sourceStatus.state('laudus') === 'updated' ? 'ERP de compras y proveedores sincronizado.' : sourceStatus.state('laudus') === 'syncing' ? 'Sincronización Laudus en curso.' : sourceStatus.state('laudus') === 'review' ? 'La última sincronización o sus datos requieren revisión.' : sourceStatus.state('laudus') === 'offline' ? 'Conector Laudus desactivado.' : 'Verificando estado del conector Laudus.' },
            ]}
          />
          <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            OC canónicas: {safeMetric(data?.canonical.purchaseOrders)} · Proveedores: {safeMetric(data?.canonical.suppliers)} · Recepciones: {safeReceipts} · Documentos: {safeMetric(data?.operational.documents)}
          </div>
          <LaudusProcurementReadinessCard />
          <LaudusProcurementReconciliationCard canEdit={data?.canEdit === true} />
          <LaudusSupplierResolutionQueueCard />
        </div>
      </details>

      {error ? (
        <StatePanel
          tone="error"
          title="Resumen de Compras no disponible"
          description="Las fuentes faltantes no se reemplazan por cero."
          actions={<Button variant="outline" onClick={() => void mutate()}>Reintentar</Button>}
          className="min-h-0"
        />
      ) : null}

      <section className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-3" aria-label="Acciones principales de Compras">
        {shortcuts.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className="group flex items-center gap-4 bg-card px-5 py-4 transition-colors hover:bg-muted/35">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1"><p className="font-medium">{item.label}</p><p className="mt-0.5 text-sm text-muted-foreground">{item.description}</p></div>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1" />
            </Link>
          );
        })}
      </section>

      <details className="rounded-lg border bg-card">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Más herramientas</summary>
        <div className="grid gap-px border-t bg-border sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['/dashboard/compras/facturas','Facturas y pagos'],
            ['/dashboard/compras/documentos','Documentos'],
            ['/dashboard/compras/fuentes','Fuentes'],
            ['/dashboard/compras/calendario','Calendario'],
          ].map(([href,label]) => <Link key={href} href={href} className="bg-card px-4 py-3 text-sm font-medium hover:bg-muted/30">{label}<ArrowRight className="ml-2 inline h-3.5 w-3.5 text-muted-foreground"/></Link>)}
        </div>
      </details>

      <section aria-labelledby="compras-pendientes" className="space-y-3">
        <div><h2 id="compras-pendientes" className="text-lg font-semibold tracking-tight">Qué necesita atención</h2><p className="text-sm text-muted-foreground">Pendientes y siguientes pasos del flujo de abastecimiento.</p></div>
        <MaintenanceSupplyHandoffs />
        <OperationalPipelineBoard />
      </section>
    </div>
  );
}
