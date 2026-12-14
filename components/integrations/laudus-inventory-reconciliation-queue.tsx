'use client';

import { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { LaudusSourceMark } from '@/components/integrations/laudus-source-mark';
import { ArrowRight, CheckCircle2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { filterMaterialReviews, resolveMaterialReview, materialReviewReason, materialCountHref } from '@/lib/bodega/material-review-workspace.mjs';

type ReviewRow = {
  id: string;
  kind: 'inventory_mismatch' | 'negative_stock';
  productId: string | null;
  sku: string | null;
  description: string | null;
  unit: string | null;
  operationalCategory: string | null;
  laudusStock: number | null;
  motilStock: number | null;
  delta: number | null;
  laudusSyncedAt: string | null;
  motilUpdatedAt: string | null;
  negativePositions: Array<{
    warehouse_name: string;
    warehouse_stock: number;
    total_laudus_stock: number;
    synced_at: string | null;
  }>;
  motilSnapshot: null | {
    quantity: number | null;
    warehouseCode: string | null;
    snapshotDate: string | null;
    validationStatus: string | null;
  };
  procurement: null | {
    purchaseOrderCount: number | null;
    purchaseLineCount: number | null;
    supplierCount: number | null;
    totalQuantityPurchased: number | null;
    totalSpend: number | null;
    weightedAverageUnitCost: number | null;
    firstPurchaseDate: string | null;
    lastPurchaseDate: string | null;
    daysSinceLastPurchase: number | null;
    status: string | null;
  };
};

type Payload = {
  rows: ReviewRow[];
  canDecide: boolean;
  summary: { pending: number; mismatches: number; negativeStock: number };
};

const fetcher = async (url: string): Promise<Payload> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No fue posible cargar la conciliación.');
  return payload;
};

const fmt = (value: number | null) => value == null ? 'Sin dato' : value.toLocaleString('es-CL', { maximumFractionDigits: 6 });
const dateLabel = (value: string | null) => {
  if (!value) return 'Sin fecha';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Sin fecha' : new Intl.DateTimeFormat('es-CL',{dateStyle:'short',timeZone:'America/Santiago'}).format(date);
};

export function LaudusInventoryReconciliationQueue() {
  const { data, error, isLoading, mutate } = useSWR<Payload>(
    '/api/integrations/laudus/inventory-reconciliation-review', fetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const [search,setSearch] = useState('');
  const [selectedId,setSelectedId] = useState<string|null>(null);
  const [draft,setDraft] = useState<{reviewId:string;text:string}|null>(null);
  const [saving,setSaving] = useState<'approve'|'reject'|null>(null);
  const [message,setMessage] = useState<{text:string;error:boolean}|null>(null);
  const rows = data?.rows ?? [];
  const filtered: ReviewRow[] = filterMaterialReviews(rows,search);
  const row: ReviewRow|null = resolveMaterialReview(filtered,selectedId);
  const reason: string = row ? materialReviewReason(draft,row.id) : '';
  const countHref: string|null = row ? materialCountHref(row.productId) : null;

  function selectMaterial(id:string) {
    if (saving) return;
    setSelectedId(id);setDraft(null);setMessage(null);
  }

  async function decide(decision:'approve'|'reject') {
    if (!row || saving || !data?.canDecide || error || reason.trim().length<5) return;
    const reviewId=row.id;
    setSelectedId(reviewId);setSaving(decision);setMessage(null);
    try {
      const response=await fetch('/api/integrations/laudus/inventory-reconciliation-review',{
        method:'POST',credentials:'include',headers:{'content-type':'application/json'},
        body:JSON.stringify({reviewId,decision,reason:reason.trim()})
      });
      const payload=await response.json().catch(()=>null);
      if (!response.ok || payload?.ok!==true || payload?.reviewId!==reviewId || payload?.autoWrite!==false) {
        throw new Error(payload?.error || 'No pudimos confirmar la decisión. Actualiza antes de reintentar.');
      }
      setDraft(null);setSelectedId(null);
      setMessage({text:'Decisión registrada. El stock no cambió.',error:false});
      try {await mutate(current=>current?{...current,rows:current.rows.filter(item=>item.id!==reviewId)}:current,{revalidate:true});}
      catch {setMessage({text:'Decisión guardada. Actualiza la lista para comprobar los pendientes.',error:false});}
    } catch (err) {setMessage({text:err instanceof Error?err.message:'No se pudo registrar la decisión.',error:true});}
    finally {setSaving(null);}
  }

  if (error) return <section role="alert" className="space-y-3 rounded-lg border border-destructive/30 p-4"><p>No pudimos consultar las diferencias. Vuelve a intentarlo antes de decidir.</p><Button variant="outline" size="sm" onClick={()=>void mutate()}>Reintentar</Button></section>;
  if (isLoading || !data) return <p role="status" className="py-4 text-sm text-muted-foreground">Cargando materiales pendientes…</p>;

  return <section className="space-y-4" aria-label="Materiales por conciliar">
    {message&&<p role={message.error?'alert':'status'} className={message.error?'text-sm text-destructive':'text-sm text-foreground'}>{message.text}</p>}
    {rows.length===0?<div className="flex items-center gap-3 rounded-lg border p-4"><CheckCircle2 className="h-5 w-5 shrink-0"/><div><p className="font-medium">Sin diferencias pendientes en esta consulta</p><p className="text-xs text-muted-foreground">El resultado no confirma por sí solo el saldo físico.</p></div></div>:<>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{rows.length===100?'100 casos visibles':rows.length+' materiales por revisar'}</h2>
        <Button size="sm" variant="outline" disabled={Boolean(saving)} onClick={()=>void mutate()}>Actualizar</Button>
      </div>
      <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true"/><Input className="pl-9" aria-label="Buscar material por conciliar" placeholder="Buscar código o material" value={search} disabled={Boolean(saving)} onChange={event=>{setSearch(event.target.value);setSelectedId(null);setDraft(null);setMessage(null);}}/></div>
      {filtered.length===0?<p className="py-4 text-sm text-muted-foreground">No encontramos materiales con esa búsqueda.</p>:<div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
        <div className="min-w-0 divide-y overflow-hidden rounded-lg border bg-card" aria-label="Seleccionar material">
          {filtered.map(item=><button type="button" key={item.id} aria-pressed={row?.id===item.id} disabled={Boolean(saving)} onClick={()=>selectMaterial(item.id)} className={'flex w-full min-w-0 items-center gap-3 px-3 py-3 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring '+(row?.id===item.id?'bg-primary/10':'')}>
            <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{item.description||'Material sin descripción'}</p><p className="mt-1 text-xs text-muted-foreground">{item.sku||'Sin código'} · {item.kind==='negative_stock'?'Saldo negativo':'Diferencia de saldo'}</p></div>
            <span className="shrink-0 text-right text-xs font-medium tabular-nums">{item.kind==='inventory_mismatch'&&item.delta!==null?fmt(item.delta)+' '+(item.unit||''):'Revisar'}</span><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
          </button>)}
        </div>
        {row?<article className="min-w-0 self-start space-y-4 rounded-lg border bg-card p-4" aria-label="Resolver material seleccionado">
          <header><p className="text-xs text-muted-foreground">{row.sku||'Sin código'}</p><h3 className="mt-1 break-words text-lg font-semibold">{row.description||'Material sin descripción'}</h3></header>
          {row.kind==='inventory_mismatch'?<div className="grid grid-cols-3 gap-2 rounded-md border p-3 text-sm">
            {[
              {label:'MOTIL',value:row.motilStock},
              {label:'Laudus',value:row.laudusStock},
              {label:'Diferencia',value:row.delta},
            ].map(item=><div key={item.label} className="min-w-0"><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-1 break-words font-semibold tabular-nums">{fmt(item.value)}{item.value!==null&&row.unit?' '+row.unit:''}</p></div>)}
          </div>:<div className="rounded-md border p-3"><p className="text-sm font-medium">Saldo negativo registrado en Laudus</p>{row.negativePositions.length?row.negativePositions.map((position,i)=><div key={i} className="mt-2 flex items-start justify-between gap-3 text-sm"><span>{position.warehouse_name||'Bodega sin nombre'}</span><span className="font-medium tabular-nums">{fmt(position.warehouse_stock)} {row.unit||''}</span></div>):<p className="mt-2 text-sm text-muted-foreground">No hay detalle de las posiciones. Revisa la fuente antes de decidir.</p>}</div>}
          <p className="text-xs text-muted-foreground">Son saldos registrados, no una confirmación de existencia física. Diferencia = MOTIL menos Laudus.</p>
          {countHref&&<Button asChild variant="outline" className="w-full"><Link href={countHref} prefetch={false}>Registrar conteo físico de este material</Link></Button>}
          {data.canDecide?<div className="space-y-3 border-t pt-4">
            <p className="text-sm font-medium">¿Es válida la evidencia de Laudus para este caso?</p>
            <label className="block space-y-1 text-sm"><span>Motivo de la decisión</span><Input aria-label="Motivo de la decisión" value={reason} disabled={Boolean(saving)} onChange={event=>setDraft({reviewId:row.id,text:event.target.value})} placeholder="Ej.: movimiento pendiente de registrar"/></label>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button type="button" variant="outline" disabled={Boolean(saving)||reason.trim().length<5} onClick={()=>void decide('reject')}>{saving==='reject'?'Registrando…':'Rechazar evidencia'}</Button>
              <Button type="button" disabled={Boolean(saving)||reason.trim().length<5} onClick={()=>void decide('approve')}>{saving==='approve'?'Registrando…':'Aceptar evidencia'}</Button>
            </div>
            <p className="text-xs text-muted-foreground">La decisión queda registrada y no cambia stock automáticamente. Si tienes dudas, cuenta el material antes de resolver.</p>
          </div>:<p className="text-sm text-muted-foreground">Puedes consultar el caso. Sólo los responsables autorizados pueden resolverlo.</p>}
          <details className="rounded-md border"><summary className="cursor-pointer px-3 py-2 text-sm font-medium">Ver respaldo del material</summary>
            <div className="space-y-3 border-t p-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2"><LaudusSourceMark compact state="review"/><p>Fecha del saldo Laudus: {dateLabel(row.laudusSyncedAt)} · registro MOTIL: {dateLabel(row.motilUpdatedAt)}</p></div>
              <div><p className="font-medium text-foreground">Último saldo MOTIL</p>{row.motilSnapshot?<p className="mt-1">{fmt(row.motilSnapshot.quantity)} {row.unit||''} · {row.motilSnapshot.warehouseCode||'Bodega no informada'} · {dateLabel(row.motilSnapshot.snapshotDate)} · {row.motilSnapshot.validationStatus||'Sin validación'}</p>:<p>Sin saldo registrado.</p>}</div>
              <div><p className="font-medium text-foreground">Historial de compras</p>{row.procurement?<p className="mt-1">{fmt(row.procurement.purchaseOrderCount)} órdenes · {fmt(row.procurement.supplierCount)} proveedores · última compra: {row.procurement.lastPurchaseDate||'Sin fecha'} · costo medio: {fmt(row.procurement.weightedAverageUnitCost)} · cantidad histórica: {fmt(row.procurement.totalQuantityPurchased)} {row.unit||''}</p>:<p>Sin historial disponible.</p>}</div>
              {row.productId&&<Link className="inline-flex font-medium underline underline-offset-4" prefetch={false} href={'/dashboard/bodega/productos-360?productId='+encodeURIComponent(row.productId)}>Ver ficha del material</Link>}
            </div>
          </details>
        </article>:<p className="self-start rounded-lg border p-4 text-sm text-muted-foreground">El caso seleccionado ya no está en la lista. Selecciona otro material.</p>}
      </div>}
    </>}
  </section>;
}
