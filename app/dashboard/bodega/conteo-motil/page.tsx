'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { AlertTriangle, Camera, CheckCircle2, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Product = {
  canonical_product_id: string;
  product_code: string;
  product_name: string;
  description: string | null;
  unit_of_measure: string;
  laudus_quantity: number | string | null;
  laudus_unit: string | null;
  laudus_source_cutoff: string | null;
  laudus_synced_at: string | null;
};

type Count = {
  id: string;
  canonical_product_id: string;
  product_code: string;
  product_name: string;
  unit_of_measure: string;
  counted_quantity: number | string;
  counted_by: string;
  counted_at: string;
  note: string | null;
  evidence_reference: string | null;
  evidence_url: string | null;
  decision: 'approved_for_opening' | 'recount_required' | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
};

type Payload = {
  warehouse: { id: string; name: string; code: string };
  products: Product[];
  productCount: number;
  page: number;
  counts: Count[];
  countPage: number;
  countRecordCount: number;
  laudusOnly: boolean;
  currentUserId: string;
  canCount: boolean;
  canReview: boolean;
  stockChanged: false;
  sourceSystem: 'MOTIL';
};

const fetcher = async (url: string): Promise<Payload> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No fue posible cargar el conteo MOTIL.');
  return payload as Payload;
};

const formatDate = (value: string) => new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Santiago',
}).format(new Date(value));

const statusLabel = (decision: Count['decision']) => decision === 'approved_for_opening'
  ? 'Aprobado para apertura'
  : decision === 'recount_required' ? 'Requiere reconteo' : 'Pendiente de segunda revisión';

export default function ConteoMotilPage() {
  const [targetProductId,setTargetProductId] = useState<string|null>(null);
  const [routeReady,setRouteReady] = useState(false);
  useEffect(()=>{setTargetProductId(new URLSearchParams(window.location.search).get('productId'));setRouteReady(true)},[]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [laudusOnly, setLaudusOnly] = useState(true);
  const [countPage, setCountPage] = useState(0);
  const [activeProduct, setActiveProduct] = useState<string | null>(null);
  const [requestId, setRequestId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const [evidencePhoto, setEvidencePhoto] = useState<File | null>(null);
  const [preparingEvidence, setPreparingEvidence] = useState(false);
  const evidenceInput = useRef<HTMLInputElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const key = routeReady ? '/api/bodega/motil-counts?search=' + encodeURIComponent(search) + '&page=' + page + '&countPage=' + countPage + '&laudusOnly=' + (laudusOnly && !targetProductId) + (targetProductId?'&productId='+encodeURIComponent(targetProductId):'') : null;
  const { data, error, isLoading, mutate } = useSWR(key, fetcher, { revalidateOnFocus: false });

  function openCount(product: Product) {
    setActiveProduct(product.canonical_product_id);
    setRequestId(crypto.randomUUID());
    setQuantity('');
    setNote('');
    setEvidence('');
    setEvidencePhoto(null);
    setConfirmed(false);
    setMessage('');
    setErrorMessage('');
  }

  async function submit(payload: Record<string, unknown>, photo?: File | null) {
    setSaving(true);
    setMessage('');
    setErrorMessage('');
    try {
      const body = photo ? new FormData() : JSON.stringify(payload);
      if (photo && body instanceof FormData) {
        body.set('payload', JSON.stringify(payload));
        body.set('evidencePhoto', photo);
      }
      const response = await fetch('/api/bodega/motil-counts', {
        method: 'POST',
        credentials: 'include',
        ...(photo ? {} : { headers: { 'Content-Type': 'application/json' } }),
        body,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || 'No fue posible guardar el cambio.');
      setMessage('Registro guardado. No se modificó el stock disponible.');
      setActiveProduct(null);
      setRequestId('');
      setEvidencePhoto(null);
      setCountPage(0);
      await mutate();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'No fue posible guardar el cambio.');
    } finally {
      setSaving(false);
    }
  }

  async function chooseEvidence(file?: File) {
    if (!file) return;
    setPreparingEvidence(true);
    setErrorMessage('');
    try {
      let prepared = file;
      if (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp') {
        try {
          const bitmap = await createImageBitmap(file);
          const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          const context = canvas.getContext('2d');
          if (context) {
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.78));
            if (blob && blob.size < file.size) prepared = new File([blob], `conteo-${Date.now()}.jpg`, { type: 'image/jpeg' });
          }
          bitmap.close();
        } catch { /* Keep the original if the browser cannot resize this image. */ }
      }
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(prepared.type) || prepared.size > 4 * 1024 * 1024) {
        throw new Error('La evidencia debe ser JPG, PNG, WEBP o HEIC y pesar hasta 4 MB.');
      }
      setEvidencePhoto(prepared);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo preparar la foto.');
      setEvidencePhoto(null);
    } finally {
      setPreparingEvidence(false);
      if (evidenceInput.current) evidenceInput.current.value = '';
    }
  }

  function recordCount(product: Product) {
    const normalized = quantity.trim().replace(',', '.');
    if (!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?$/.test(normalized)) {
      setErrorMessage('Ingresa una cantidad válida, sin separadores de miles.');
      return;
    }
    if (!confirmed) {
      setErrorMessage('Confirma que observaste físicamente la cantidad.');
      return;
    }
    const activeRequestId = requestId || crypto.randomUUID();
    if (!requestId) setRequestId(activeRequestId);
    void submit({
      action: 'count',
      canonicalProductId: product.canonical_product_id,
      countedQuantity: normalized,
      note: note.trim(),
      evidenceReference: evidence.trim(),
      confirmPhysicalCount: true,
      requestId: activeRequestId,
    }, evidencePhoto);
  }

  function reviewCount(count: Count, decision: 'approved_for_opening' | 'recount_required') {
    void submit({
      action: 'review',
      countId: count.id,
      decision,
      reviewNote: (reviewNotes[count.id] || '').trim(),
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 pb-16 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bodega · {data?.warehouse.code || '002'}</p>
          <h1 className="text-2xl font-semibold">Conteo físico en MOTIL</h1>
        </div>
        <Button variant="outline" size="sm" onClick={() => void mutate()} disabled={isLoading || saving}>
          <RefreshCw className="mr-1 h-4 w-4" />Actualizar
        </Button>
      </div>

      {targetProductId?<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"><p className="text-sm font-medium">Conteo del material seleccionado en conciliación</p><Button asChild variant="outline" size="sm"><Link href="/dashboard/bodega/conciliar">Volver a conciliación</Link></Button></div>:null}
      <p className="text-sm text-muted-foreground">La cantidad de Laudus sirve como referencia para localizar y comparar el material; solo el conteo físico confirmado puede convertirse en saldo inicial MOTIL.</p>
      <details className="rounded-md border"><summary className="cursor-pointer px-3 py-2 text-sm">Cómo se valida el conteo</summary><p className="border-t p-3 text-xs text-muted-foreground">Cada conteo conserva la cantidad observada, su referencia, una foto privada opcional y la revisión de una segunda persona. Laudus no se copia al saldo de MOTIL y la aprobación no activa stock automáticamente.</p></details>

      {message ? <div role="status" className="rounded-md border p-3 text-sm">{message}</div> : null}
      {errorMessage ? <div role="alert" className="flex items-start gap-2 rounded-md border p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{errorMessage}</div> : null}
      {error ? <div role="alert" className="rounded-md border p-4 text-sm text-destructive">{error.message}</div> : null}

      {data && !data.canCount ? (
        <div className="rounded-md border p-3 text-sm text-muted-foreground">
          Puedes revisar la información, pero necesitas una asignación vigente de Bodega Central (002) para contar o aprobar.
        </div>
      ) : null}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold">{targetProductId?'Material por contar':'Buscar material'}</h2>
            <p className="text-xs text-muted-foreground">{data ? data.productCount.toLocaleString('es-CL') + (data.laudusOnly ? ' materiales con saldo Laudus para revisar' : ' productos disponibles para conteo') : 'Cargando catálogo…'}</p>
          </div>
          {!targetProductId?<form className="flex w-full max-w-md gap-2" onSubmit={(event) => { event.preventDefault(); setSearch(searchInput.trim()); setPage(0); setActiveProduct(null); }}>
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Código o nombre de producto" aria-label="Buscar producto MOTIL" />
            <Button type="submit" variant="secondary"><Search className="mr-1 h-4 w-4" />Buscar</Button>
          </form>:null}
        </div>

        {!targetProductId ? <label className="flex cursor-pointer items-center gap-2 rounded-md border p-3 text-sm">
          <input type="checkbox" checked={laudusOnly} onChange={(event) => { setLaudusOnly(event.target.checked); setPage(0); setActiveProduct(null); }} />
          <span>Mostrar primero solo materiales con saldo en Laudus</span>
        </label> : null}

        {isLoading ? <p className="rounded-md border p-4 text-sm text-muted-foreground">Cargando productos de MOTIL…</p> : null}
        {data?.products.map((product) => {
          const editing = activeProduct === product.canonical_product_id;
          return (
            <article key={product.canonical_product_id} className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">{product.product_name}</p>
                  <p className="text-xs text-muted-foreground">{product.product_code} · Unidad validada: {product.unit_of_measure}</p>
                  <p className="text-sm text-muted-foreground">Laudus Central · Referencia: <strong className="tabular-nums">{product.laudus_quantity == null ? 'sin saldo coincidente' : Number(product.laudus_quantity).toLocaleString('es-CL', { maximumFractionDigits: 6 }) + ' ' + (product.laudus_unit || product.unit_of_measure)}</strong>{product.laudus_synced_at ? ` · actualizado ${formatDate(product.laudus_synced_at)}` : ''}</p>
                  {product.description && product.description !== product.product_name ? <p className="mt-1 text-sm text-muted-foreground">{product.description}</p> : null}
                </div>
                {data.canCount && !editing ? <Button size="sm" variant="outline" onClick={() => openCount(product)}>Registrar cantidad física</Button> : null}
              </div>
              {editing ? (
                <div className="space-y-3 rounded-md border bg-muted/20 p-3">
                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="space-y-1"><Label htmlFor="motil-count-quantity">Cantidad física observada ({product.unit_of_measure})</Label><Input id="motil-count-quantity" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="Ej.: 12 o 12,5" /></div>
                    <div className="space-y-1"><Label htmlFor="motil-count-evidence">Pasillo, etiqueta o documento (opcional)</Label><Input id="motil-count-evidence" value={evidence} onChange={(event) => setEvidence(event.target.value)} maxLength={500} placeholder="Ubicación o referencia" /></div>
                    <div className="space-y-1"><Label htmlFor="motil-count-note">Observación (opcional)</Label><Input id="motil-count-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} /></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <input ref={evidenceInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" onChange={(event) => void chooseEvidence(event.target.files?.[0])} aria-label="Adjuntar foto del conteo" />
                    <Button type="button" size="sm" variant="outline" disabled={preparingEvidence || saving} onClick={() => evidenceInput.current?.click()}><Camera className="mr-2 h-4 w-4" />{preparingEvidence ? 'Preparando evidencia…' : evidencePhoto ? 'Cambiar foto de evidencia' : 'Tomar foto de evidencia'}</Button>
                    {evidencePhoto ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-emerald-600" />Foto lista · {(evidencePhoto.size / 1024 / 1024).toFixed(1)} MB</span> : <span className="text-xs text-muted-foreground">Opcional · se guarda privada y vinculada al conteo.</span>}
                  </div>
                  <label className="flex cursor-pointer items-start gap-2 text-sm">
                    <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
                    <span>Confirmo que observé físicamente el producto, su unidad y la cantidad ingresada.</span>
                  </label>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={!confirmed || !quantity.trim() || saving || preparingEvidence} onClick={() => recordCount(product)}>{saving ? 'Guardando…' : 'Guardar conteo MOTIL'}</Button>
                    <Button size="sm" variant="outline" disabled={saving || preparingEvidence} onClick={() => { setActiveProduct(null); setRequestId(''); setEvidencePhoto(null); }}>Cancelar</Button>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
        {data && data.products.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No encontramos productos que coincidan con la búsqueda.</p> : null}
        {data && data.productCount > 50 ? (
          <div className="flex items-center justify-between">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => { setPage(Math.max(0, page - 1)); setActiveProduct(null); }}>Anterior</Button>
            <span className="text-xs text-muted-foreground">Página {page + 1} de {Math.ceil(data.productCount / 50)}</span>
            <Button variant="outline" size="sm" disabled={(page + 1) * 50 >= data.productCount} onClick={() => { setPage(page + 1); setActiveProduct(null); }}>Siguiente</Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">Conteos y revisiones</h2>
          <p className="text-xs text-muted-foreground">Historial de MOTIL · los conteos y las revisiones son inmutables.</p>
        </div>
        {(data?.counts || []).map((count) => (
          <article key={count.id} className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">{count.product_name}</p>
                <p className="text-xs text-muted-foreground">{count.product_code} · {count.unit_of_measure} · {formatDate(count.counted_at)}</p>
              </div>
              <Badge variant={count.decision === 'approved_for_opening' ? 'secondary' : 'outline'}>{statusLabel(count.decision)}</Badge>
            </div>
            <p className="text-lg font-semibold tabular-nums">{Number(count.counted_quantity).toLocaleString('es-CL', { maximumFractionDigits: 6 })} {count.unit_of_measure}</p>
            {count.note ? <p className="text-sm text-muted-foreground">Observación: {count.note}</p> : null}
            {count.evidence_reference ? <p className="text-xs text-muted-foreground">Evidencia/ubicación: {count.evidence_reference}</p> : null}
            {count.evidence_url ? <Button asChild variant="outline" size="sm"><a href={count.evidence_url} target="_blank" rel="noreferrer">Ver foto de evidencia</a></Button> : null}
            {count.reviewed_at ? <p className="text-xs text-muted-foreground">Revisado el {formatDate(count.reviewed_at)}{count.review_note ? ' · ' + count.review_note : ''}</p> : null}
            {data?.canReview && !count.decision && count.counted_by !== data.currentUserId ? (
              <div className="space-y-2 rounded-md border bg-muted/20 p-3">
                <Label htmlFor={'review-note-' + count.id}>Nota de revisión {reviewNotes[count.id] ? '(opcional)' : ''}</Label>
                <Input id={'review-note-' + count.id} value={reviewNotes[count.id] || ''} onChange={(event) => setReviewNotes((prev) => ({ ...prev, [count.id]: event.target.value }))} maxLength={1000} placeholder="Explica el rechazo si solicitas reconteo" />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={saving || count.counted_by === data.currentUserId} onClick={() => reviewCount(count, 'approved_for_opening')}>Validar para apertura</Button>
                  <Button size="sm" variant="outline" disabled={saving || (reviewNotes[count.id] || '').trim().length < 8} onClick={() => reviewCount(count, 'recount_required')}>Solicitar reconteo</Button>
                </div>
                <p className="text-xs text-muted-foreground">La revisión debe hacerla otra persona asignada. Esta validación no agrega saldo disponible a MOTIL.</p>
              </div>
            ) : null}
          </article>
        ))}
        {data && data.counts.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Aún no hay conteos guardados.</p> : null}
        {data && data.countRecordCount > 50 ? (
          <div className="flex items-center justify-between">
            <Button variant="outline" size="sm" disabled={countPage === 0} onClick={() => setCountPage(Math.max(0, countPage - 1))}>Conteos anteriores</Button>
            <span className="text-xs text-muted-foreground">Página {countPage + 1} de {Math.ceil(data.countRecordCount / 50)} · {data.countRecordCount.toLocaleString('es-CL')} conteos</span>
            <Button variant="outline" size="sm" disabled={(countPage + 1) * 50 >= data.countRecordCount} onClick={() => setCountPage(countPage + 1)}>Conteos siguientes</Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
