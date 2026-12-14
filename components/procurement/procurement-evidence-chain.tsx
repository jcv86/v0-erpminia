'use client';

import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, Link2Off } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

type OperationalCase = {
  status: string; count: number;
  sample: { invoiceId: string; invoiceNumber: string | null; orderId: string | null; orderNumber: string | null;
    exceptionLines: number | null; pendingReceiptLines: number | null;
    receipt: { id: string; number: string | null; receivedAt: string | null } | null;
    receiptEvidence: string; paymentLinkage: string } | null;
};
type FinancialCase = {
  status: string; count: number;
  sample: { sourceInvoiceId: string; documentNumber: string | null; currency: string | null;
    isCreditAdjustment: boolean; operationalLinkage: string } | null;
};
type EvidenceChain = {
  samples?: { operational: OperationalCase[]; financial: FinancialCase[] };
  readOnly?: boolean;
  operational?: {
    orders?: number;
    receipts?: number;
    invoices?: number;
    invoiceStatus?: { approved?: number; rejected?: number };
    threeWay?: { matched?: number; exception?: number; rejected?: number; pendingReceipt?: number };
  };
  historical?: {
    purchaseOrdersReferenceOnly?: number;
    receivedOperationally?: number;
    pendingOperationalReceipt?: number;
    semantics?: string;
  };
  laudus?: {
    invoices?: number;
    paid?: number;
    partiallyPaid?: number;
    unpaid?: number;
    creditAdjustments?: number;
    linkage?: string;
    semantics?: string;
  };
  policy?: {
    historicalReceiptPromoted?: boolean;
    automaticPaymentApproval?: boolean;
    automaticCanonicalMutation?: boolean;
    humanReviewRequired?: boolean;
  };
};

const fetcher = async (url: string): Promise<EvidenceChain> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.readOnly !== true) throw new Error(payload?.error || 'No se pudo cargar la cadena de evidencia');
  return payload as EvidenceChain;
};

function number(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? new Intl.NumberFormat('es-CL').format(value) : '—';
}

const sampleLabels: Record<string, string> = {
  matched: 'Conciliada', exception: 'Con discrepancia', rejected: 'Rechazada', pending_receipt: 'Pendiente de recepción',
  paid: 'Pagada en Laudus', partially_paid: 'Pago parcial en Laudus', unpaid: 'Impaga en Laudus', credit_adjustment: 'Ajuste de crédito',
};
function EvidenceSamples({ samples }: { samples: EvidenceChain['samples'] }) {
  if (!samples) return null;
  return <details className="border-t pt-3">
    <summary className="cursor-pointer text-sm font-medium">Revisar un ejemplo por estado</summary>
    <p className="mt-2 text-xs text-muted-foreground">Muestras independientes, no un cruce automático entre sistemas. Una recepción de la OC no demuestra que todas las líneas de la factura estén recibidas.</p>
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[600px] text-left text-xs">
        <thead><tr className="border-b text-muted-foreground"><th className="p-2">Estado MOTIL</th><th className="p-2">Factura / OC</th><th className="p-2">Recepción de OC</th><th className="p-2">Discrepancias / pendientes</th></tr></thead>
        <tbody>{samples.operational.map(({status,count,sample}) => <tr key={status} className="border-b">
          <td className="p-2">{sampleLabels[status] ?? status} · {number(count)}</td>
          <td className="p-2">{sample ? <><p>Factura {sample.invoiceNumber || sample.invoiceId}</p><p>OC {sample.orderNumber || sample.orderId || 'sin vínculo'}</p></> : 'Sin filas de este estado'}</td>
          <td className="p-2">{sample ? sample.receipt ? <><p>{sample.receipt.number || sample.receipt.id}</p><p>{sample.receipt.receivedAt?.slice(0,10) || 'Fecha sin confirmar'}</p></> : sample.receiptEvidence === 'order_missing' ? 'Sin OC vinculada' : 'Sin recepción encontrada' : '—'}</td>
          <td className="p-2">{sample ? <><p>{number(sample.exceptionLines)} excepciones · {number(sample.pendingReceiptLines)} pendientes</p><p className="text-muted-foreground">Pago sin vínculo verificado</p></> : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead><tr className="border-b text-muted-foreground"><th className="p-2">Estado Laudus</th><th className="p-2">Documento fuente</th><th className="p-2">Moneda / relación</th></tr></thead>
        <tbody>{samples.financial.map(({status,count,sample}) => <tr key={status} className="border-b">
          <td className="p-2">{sampleLabels[status] ?? status} · {number(count)}</td>
          <td className="p-2">{sample ? sample.documentNumber || sample.sourceInvoiceId : 'Sin filas de este estado'}</td>
          <td className="p-2">{sample ? <><p>{sample.currency || 'Sin moneda confirmada'}</p><p className="text-muted-foreground">{sample.isCreditAdjustment ? 'Ajuste, no pago. ' : ''}Sin vínculo MOTIL verificado.</p></> : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

export function ProcurementEvidenceChain() {
  const { data, error, isLoading } = useSWR<EvidenceChain>('/api/procurement/evidence-chain', fetcher);

  const operationalOrders = data?.operational?.orders;
  const receipts = data?.operational?.receipts;
  const invoices = data?.operational?.invoices;
  const matched = data?.operational?.threeWay?.matched;
  const exceptions = data?.operational?.threeWay?.exception;
  const rejected = data?.operational?.threeWay?.rejected;
  const pendingReceipt = data?.operational?.threeWay?.pendingReceipt;
  const historical = data?.historical?.purchaseOrdersReferenceOnly;
  const laudusInvoices = data?.laudus?.invoices;
  const laudusPaid = data?.laudus?.paid;
  const laudusPartial = data?.laudus?.partiallyPaid;
  const laudusUnpaid = data?.laudus?.unpaid;
  const creditAdjustments = data?.laudus?.creditAdjustments;

  if (error || (!isLoading && !data)) return (
    <Card><CardContent className="p-4 text-sm text-muted-foreground" role="status">
      No se pudo verificar la cadena de evidencia. No significa que no existan órdenes, facturas ni pagos.
    </CardContent></Card>
  );

  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Cadena de evidencia</p>
            <h2 className="mt-1 text-lg font-semibold">OC → recepción → factura → pago</h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              MOTIL separa hechos operacionales de evidencia histórica y estado financiero Laudus. Nada se promueve automáticamente.
            </p>
          </div>
          <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">Solo lectura</span>
        </div>

        <div className="grid gap-3 lg:grid-cols-4">
          <section className="rounded-lg border p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">01 · OC operacional</p>
            <p className="mt-2 text-3xl font-semibold">{isLoading ? '—' : number(operationalOrders)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Órdenes nacidas en el flujo operativo MOTIL.</p>
          </section>

          <section className="rounded-lg border p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">02 · Recepción real</p>
            <p className="mt-2 text-3xl font-semibold">{isLoading ? '—' : number(receipts)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Recepciones registradas con evidencia operacional.</p>
          </section>

          <section className="rounded-lg border p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">03 · Factura MOTIL</p>
            <p className="mt-2 text-3xl font-semibold">{isLoading ? '—' : number(invoices)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Facturas del flujo operativo sujetas a three-way match.</p>
          </section>

          <section className="rounded-lg border p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">04 · Match</p>
            <p className="mt-2 text-3xl font-semibold">{isLoading ? '—' : number(matched)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Coincidencias determinísticas OC–recepción–factura.</p>
          </section>
        </div>

        <div className="grid gap-3 xl:grid-cols-2">
          <section className="rounded-lg border bg-muted/20 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" />
              <div className="min-w-0">
                <p className="text-sm font-medium">Historia útil, no recepción física</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {number(historical)} OCs antiguas quedan como <strong>evidencia histórica</strong>. Pueden dar contexto de proveedor, monto y compra, pero no prueban que el material haya sido recibido.
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-lg border bg-muted/20 p-4">
            <div className="flex items-start gap-3">
              <Link2Off className="mt-0.5 h-4 w-4 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-sm font-medium">Laudus permanece como evidencia financiera</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {number(laudusInvoices)} facturas fuente: {number(laudusPaid)} pagadas, {number(laudusPartial)} parciales y {number(laudusUnpaid)} no pagadas y {number(creditAdjustments)} ajustes de crédito (no equivalen a pagos). Se muestran como universo financiero, no como enlace automático a una OC MOTIL.
                </p>
              </div>
            </div>
          </section>
        </div>

        <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
          <div className="bg-card p-3">
            <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Match correcto</p>
            <p className="mt-1 text-lg font-semibold">{number(matched)}</p>
          </div>
          <div className="bg-card p-3">
            <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Excepción</p>
            <p className="mt-1 text-lg font-semibold">{number(exceptions)}</p>
          </div>
          <div className="bg-card p-3">
            <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Rechazada</p>
            <p className="mt-1 text-lg font-semibold">{number(rejected)}</p>
          </div>
          <div className="bg-card p-3">
            <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Pendiente recepción</p>
            <p className="mt-1 text-lg font-semibold">{number(pendingReceipt)}</p>
          </div>
        </div>

        <EvidenceSamples samples={data?.samples} />

        <div className="flex items-start gap-2 text-xs text-muted-foreground">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Regla activa: una factura no se interpreta como pago, una OC histórica no se interpreta como recepción y un estado Laudus no aprueba automáticamente una obligación en MOTIL.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
