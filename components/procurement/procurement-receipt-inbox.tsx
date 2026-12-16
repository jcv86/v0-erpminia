'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { PackageCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type PendingOrder = {
  purchase_order_id: string;
  order_number: string;
  order_date: string | null;
  supplier_name: string | null;
  total_amount: number | null;
  currency: string | null;
  pending_qty: number;
};

type OrderLine = {
  id: number;
  purchase_order_id: string;
  line_number: number;
  product_code: string | null;
  description: string | null;
  quantity: number;
  quantity_received: number | null;
  unit: string | null;
};

type Payload = {
  pending: PendingOrder[];
  lines: OrderLine[];
  summary: { pendingNativeOrders: number; legacyOrdersExcluded: number };
  responsibility: { ownerCargo: string; supervisorCargo: string };
  canReceive: boolean;
};

const fetcher = async (url: string): Promise<Payload> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No fue posible cargar recepciones.');
  return payload;
};

export function ProcurementReceiptInbox() {
  const { data, error, isLoading, mutate } = useSWR<Payload>('/api/procurement/receipt-inbox', fetcher, { revalidateOnFocus: false });
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const order = data?.pending?.find(item => item.purchase_order_id === selectedOrderId) || data?.pending?.[0] || null;
  const orderLines = useMemo(() => (data?.lines || []).filter((line) => line.purchase_order_id === order?.purchase_order_id), [data?.lines, order?.purchase_order_id]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function receive() {
    if (!order || saving) return;
    const lines = orderLines.map((line) => {
      const received = (qty[line.id] || '').trim();
      return {
        purchase_order_line_id: line.id,
        quantity_received: received,
        quantity_accepted: received,
        quantity_rejected: 0,
      };
    }).filter((line) => line.quantity_received !== '' && Number(line.quantity_received) !== 0);

    if (!lines.length) {
      setMessage('Ingresa al menos una cantidad recibida.');
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch('/api/procurement/receipt-inbox', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchaseOrderId: order.purchase_order_id, lines }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'No fue posible registrar la recepción.');
      setQty({});
      setMessage('Recepción registrada correctamente.');
      await mutate();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No fue posible registrar la recepción.');
    } finally {
      setSaving(false);
    }
  }

  if (error) {
    return <section role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"><p>No pudimos consultar las recepciones. No se registró ningún cambio.</p><Button className="mt-3" variant="outline" size="sm" onClick={() => void mutate()}>Reintentar</Button></section>;
  }

  if (isLoading) {
    return <section className="h-32 animate-pulse rounded-lg bg-muted" />;
  }

  if (!order) {
    return (
      <section className="rounded-lg border bg-card p-5">
        <div className="flex items-start gap-2">
          <PackageCheck className="mt-0.5 h-4 w-4" />
          <div>
            <p className="text-sm font-medium">Recepciones operacionales al día</p>
            <p className="mt-1 text-xs text-muted-foreground">
              No hay órdenes de compra de MOTIL pendientes de recepción.
            </p>
            {message && <p role="status" className="mt-2 text-sm">{message}</p>}
            <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Ver respaldo histórico</summary><p className="mt-1">{data?.summary.legacyOrdersExcluded ?? '—'} OCs legacy se conservan como evidencia histórica y no representan recepciones físicas.</p></details>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-lg border bg-card">
      <div className="border-b p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Recepción física</p>
        {(data?.pending?.length || 0) > 1 ? <div className="mt-2 space-y-2">
          <Label htmlFor="receipt-order">Orden de compra que llegó</Label>
          <select id="receipt-order" className="w-full rounded-md border bg-background p-2 text-sm" value={order.purchase_order_id} disabled={saving} onChange={event => { setSelectedOrderId(event.target.value); setQty({}); setMessage(null); }}>
            {data?.pending.map(item => <option key={item.purchase_order_id} value={item.purchase_order_id}>{item.order_number} · {item.supplier_name || 'Proveedor'}</option>)}
          </select>
        </div> : <h2 className="mt-1 text-lg font-semibold">{order.order_number}</h2>}
        <p className="mt-1 text-sm text-muted-foreground">{order.supplier_name || 'Proveedor'}</p>
        <p className="mt-1 text-xs text-muted-foreground">{data?.summary.pendingNativeOrders ?? '—'} órdenes pendientes de recepción.</p>
      </div>
      <div className="space-y-3 p-4">
        {orderLines.map((line) => {
          const remaining = Math.max(0, Number(line.quantity || 0) - Number(line.quantity_received || 0));
          return (
            <div key={line.id} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_150px]">
              <div>
                <p className="text-sm font-medium">{line.product_code || 'Sin código'} · {line.description || 'Sin descripción'}</p>
                <p className="mt-1 text-xs text-muted-foreground">Ordenado {line.quantity} · recibido {line.quantity_received || 0} · pendiente {remaining} {line.unit || ''}</p>
              </div>
              <div>
                <Label>Recibir ahora</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.000001"
                  min="0"
                  max={remaining}
                  value={qty[line.id] || ''}
                  disabled={!data?.canReceive || saving}
                  onChange={(event) => setQty({ ...qty, [line.id]: event.target.value })}
                />
              </div>
            </div>
          );
        })}
        {message ? <p className="text-xs text-muted-foreground">{message}</p> : null}
        <div className="flex justify-end">
          <Button onClick={() => void receive()} disabled={!data?.canReceive || saving}>
            <PackageCheck className="mr-2 h-4 w-4" />
            {saving ? 'Registrando…' : 'Confirmar recepción'}
          </Button>
        </div>
      </div>
    </section>
  );
}
