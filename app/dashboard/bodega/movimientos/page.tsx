'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Count = { id: string; canonical_product_id: string; product_code: string; product_name: string; unit_of_measure: string; counted_quantity: number | string; counted_by: string; counted_at: string };
type Stock = { stock_id: string; canonical_product_id: string; product_code: string; product_name: string; unit_of_measure: string; quantity_on_hand: number | string; quantity_reserved: number | string; quantity_available: number | string; count_id: string; opened_at: string };
type Entry = { id: string; book_sequence: number; canonical_product_id: string; product_code: string; product_name: string; unit_of_measure: string; movement_kind: 'opening' | 'receipt' | 'delivery' | 'adjustment' | 'other'; posting_state: 'posted' | 'pending_stock_reconciliation'; physical_quantity: number | string; quantity_delta: number | string; balance_after: number | string | null; ledger_balance: number | string; count_id: string | null; reference_doc: string | null; reason: string | null; created_at: string };
type Data = { warehouse: { name: string; code: string }; entries: Entry[]; pilotStock: Stock[]; approvedCounts: Count[]; openingCandidates: Count[]; canPost: boolean; pilotCount: number; pilotLimit: number; page: number; hasMore: boolean };

const fetcher = async (url: string): Promise<Data> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || 'No fue posible cargar el libro.');
  return result as Data;
};
const quantity = (value: number | string | null | undefined) => value == null ? '—' : Number(value).toLocaleString('es-CL', { maximumFractionDigits: 6 });
const date = (value: string) => new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' }).format(new Date(value));
const kindLabel: Record<Entry['movement_kind'], string> = { opening: 'Apertura', receipt: 'Recepción', delivery: 'Entrega', adjustment: 'Ajuste', other: 'Otro evento' };

export default function BodegaMovementBookPage() {
  const [page, setPage] = useState(0);
  const { data, error, isLoading, mutate } = useSWR(`/api/bodega/movement-book?page=${page}`, fetcher, { revalidateOnFocus: false });
  const [action, setAction] = useState<'opening' | 'receipt' | 'adjustment'>('opening');
  const [countId, setCountId] = useState('');
  const [productId, setProductId] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const adjustmentCounts = data?.approvedCounts.filter((count) => data.pilotStock.some((stock) => stock.canonical_product_id === count.canonical_product_id && Date.parse(count.counted_at) > Date.parse(stock.opened_at))) || [];
  const options = action === 'opening' ? data?.openingCandidates || [] : adjustmentCounts;
  const selectedCount = options.find((count) => count.id === countId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setMessage(''); setErrorMessage('');
    const currentRequest = requestId || crypto.randomUUID();
    setRequestId(currentRequest);
    const payload: Record<string, unknown> = { action, requestId: currentRequest, reason: reason.trim() };
    if (action === 'opening' || action === 'adjustment') payload.countId = countId;
    if (action === 'receipt') Object.assign(payload, { canonicalProductId: productId, quantity: amount.trim().replace(',', '.'), reference: reference.trim() });
    try {
      const response = await fetch('/api/bodega/movement-book', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || 'No se pudo registrar el movimiento.');
      setMessage(action === 'opening' ? 'Apertura registrada desde el conteo aprobado.' : action === 'receipt' ? 'Recepción registrada en MOTIL.' : 'Ajuste registrado con trazabilidad al conteo.');
      setCountId(''); setProductId(''); setAmount(''); setReference(''); setReason(''); setRequestId('');
      setPage(0);
      await mutate();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo registrar el movimiento.');
    } finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-7xl space-y-5 p-4 pb-16 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bodega · Central (002)</p><h1 className="text-2xl font-semibold">Libro de movimientos MOTIL</h1><p className="mt-1 text-sm text-muted-foreground">Saldos del piloto derivados de aperturas verificadas y movimientos trazables.</p></div>
      <Button variant="outline" size="sm" onClick={() => void mutate()} disabled={isLoading || saving}><RefreshCw className="mr-1 h-4 w-4" />Actualizar</Button>
    </div>

    <section className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Piloto de materiales</h2><p className="text-sm text-muted-foreground">Meta: seleccionar y contar 10–15 materiales reales. {data ? `${data.pilotCount} de ${data.pilotLimit} con apertura MOTIL` : 'Cargando piloto…'}</p></div><Badge variant="outline">Laudus no modifica estos saldos</Badge></div>
      {data?.pilotStock.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{data.pilotStock.map((stock) => <article className="rounded-md border p-3" key={stock.stock_id}><p className="font-medium">{stock.product_name}</p><p className="text-xs text-muted-foreground">{stock.product_code} · {stock.unit_of_measure}</p><p className="mt-2 text-sm">Disponible <strong>{quantity(stock.quantity_available)}</strong> · Físico {quantity(stock.quantity_on_hand)} · Reservado {quantity(stock.quantity_reserved)}</p></article>)}</div> : <p className="mt-4 rounded-md bg-muted/30 p-3 text-sm text-muted-foreground">Aún no hay aperturas publicadas. El piloto comienza al aprobar un conteo físico con una segunda persona.</p>}
    </section>

    <section className="rounded-lg border p-4">
      <h2 className="font-semibold">Registrar movimiento</h2><p className="mt-1 text-sm text-muted-foreground">Cada operación se valida y guarda en una sola transacción. Los ajustes requieren un nuevo conteo aprobado.</p>
      {data && !data.canPost ? <div className="mt-3 rounded-md border p-3 text-sm text-muted-foreground">Tienes acceso de consulta. Para registrar movimientos necesitas una asignación vigente de Bodega Central.</div> : null}
      {message ? <p role="status" className="mt-3 rounded-md border p-3 text-sm">{message}</p> : null}
      {errorMessage ? <p role="alert" className="mt-3 flex gap-2 rounded-md border p-3 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" />{errorMessage}</p> : null}
      {data?.canPost ? <form className="mt-4 space-y-4" onSubmit={submit}>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="movement-action">Tipo de movimiento</Label><select id="movement-action" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={action} onChange={(event) => { setAction(event.target.value as typeof action); setCountId(''); setProductId(''); setRequestId(''); }}><option value="opening">Apertura de saldo</option><option value="receipt">Recepción</option><option value="adjustment">Ajuste desde un conteo</option></select></div>
          {action === 'receipt' ? <div className="space-y-1"><Label htmlFor="receipt-product">Material del piloto</Label><select id="receipt-product" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={productId} onChange={(event) => { setProductId(event.target.value); setRequestId(''); }} required><option value="">Selecciona un material</option>{data.pilotStock.map((stock) => <option key={stock.canonical_product_id} value={stock.canonical_product_id}>{stock.product_code} · {stock.product_name}</option>)}</select></div> : <div className="space-y-1"><Label htmlFor="movement-count">{action === 'opening' ? 'Conteo aprobado sin apertura' : 'Nuevo conteo aprobado del piloto'}</Label><select id="movement-count" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={countId} onChange={(event) => { setCountId(event.target.value); setRequestId(''); }} required><option value="">Selecciona un conteo</option>{options.map((count) => <option key={count.id} value={count.id}>{count.product_code} · {count.product_name} · {quantity(count.counted_quantity)} {count.unit_of_measure} · {date(count.counted_at)}</option>)}</select></div>}
          {action === 'receipt' ? <div className="space-y-1"><Label htmlFor="movement-quantity">Cantidad recibida</Label><Input id="movement-quantity" inputMode="decimal" placeholder="Ej.: 12 o 12,5" value={amount} onChange={(event) => { setAmount(event.target.value); setRequestId(''); }} required /></div> : <div className="space-y-1"><Label htmlFor="movement-note">Motivo / observación</Label><Input id="movement-note" maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); setRequestId(''); }} placeholder={action === 'adjustment' ? 'Explica la diferencia del conteo' : 'Referencia de la operación'} required={action === 'adjustment'} /></div>}
        </div>
        {action === 'receipt' ? <div className="grid gap-3 md:grid-cols-2"><div className="space-y-1"><Label htmlFor="movement-reference">Documento o referencia</Label><Input id="movement-reference" maxLength={120} value={reference} onChange={(event) => { setReference(event.target.value); setRequestId(''); }} placeholder="Guía, recepción o documento" required /></div><div className="space-y-1"><Label htmlFor="receipt-reason">Observación</Label><Input id="receipt-reason" maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); setRequestId(''); }} placeholder="Condición o detalle recibido" required /></div></div> : null}
        {selectedCount ? <p className="rounded-md bg-muted/30 p-3 text-sm">Conteo observado: <strong>{quantity(selectedCount.counted_quantity)} {selectedCount.unit_of_measure}</strong>. {action === 'opening' ? 'Este será el saldo inicial de MOTIL.' : 'El saldo se ajustará exactamente a la cantidad contada; no se redondea.'}</p> : null}
        <Button type="submit" disabled={saving || (action === 'opening' && !!data && data.pilotCount >= data.pilotLimit)}>{saving ? 'Registrando…' : action === 'opening' ? 'Publicar apertura aprobada' : action === 'receipt' ? 'Registrar recepción' : 'Aplicar ajuste verificado'}</Button>
      </form> : null}
    </section>

    <section className="space-y-3"><div><h2 className="font-semibold">Historial de movimientos</h2><p className="text-sm text-muted-foreground">100 registros por página, ordenados del más reciente al más antiguo.</p></div>{isLoading ? <p className="rounded-md border p-4 text-sm text-muted-foreground">Cargando historial…</p> : null}{error ? <p role="alert" className="rounded-md border p-4 text-sm text-destructive">{error.message}</p> : null}{data?.entries.length ? <div className="overflow-x-auto rounded-lg border"><table className="min-w-[900px] w-full text-left text-sm"><thead className="bg-muted/40"><tr><th className="p-3">Fecha</th><th className="p-3">Material</th><th className="p-3">Movimiento</th><th className="p-3 text-right">Variación física</th><th className="p-3 text-right">Saldo registrado</th><th className="p-3">Referencia / motivo</th></tr></thead><tbody>{data.entries.map((entry) => <tr key={entry.id} className="border-t"><td className="whitespace-nowrap p-3">{date(entry.created_at)}</td><td className="p-3"><span className="font-medium">{entry.product_name}</span><span className="block text-xs text-muted-foreground">{entry.product_code} · {entry.unit_of_measure}</span></td><td className="p-3"><Badge variant="outline">{entry.posting_state === 'pending_stock_reconciliation' ? 'Entrega pendiente' : kindLabel[entry.movement_kind]}</Badge>{entry.posting_state === 'pending_stock_reconciliation' ? <span className="mt-1 block text-xs text-muted-foreground">Sin impacto en saldo</span> : null}</td><td className="p-3 text-right tabular-nums">{entry.posting_state === 'pending_stock_reconciliation' ? `−${quantity(entry.physical_quantity)} pendiente` : `${Number(entry.quantity_delta) > 0 ? '+' : ''}${quantity(entry.quantity_delta)}`}</td><td className="p-3 text-right tabular-nums">{quantity(entry.balance_after)}</td><td className="max-w-sm p-3"><span>{entry.reference_doc || '—'}</span>{entry.reason ? <span className="block truncate text-xs text-muted-foreground">{entry.reason}</span> : null}</td></tr>)}</tbody></table></div> : data ? <p className="rounded-md border p-4 text-sm text-muted-foreground">Todavía no hay movimientos registrados. Las aperturas aprobadas aparecerán aquí.</p> : null}{data && (data.page > 0 || data.hasMore) ? <div className="flex items-center justify-between"><Button variant="outline" size="sm" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={data.page === 0 || isLoading}>Movimientos más recientes</Button><span className="text-xs text-muted-foreground">Página {data.page + 1}</span><Button variant="outline" size="sm" onClick={() => setPage((value) => value + 1)} disabled={!data.hasMore || isLoading}>Anteriores</Button></div> : null}</section>
  </div>;
}
