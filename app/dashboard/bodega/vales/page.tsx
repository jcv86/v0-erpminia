'use client';
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Person = { id: string; full_name: string };
type InventoryContext = { operational_quantity: string | number | null; legacy_motil_quantity: string | number | null; quantity_delta: string | number | null; reconciliation_state: string; laudus_stock_date: string | null; laudus_synced_at: string | null };
type ExistingVoucher = { folio: number; status: string; remainingQuantity: string | number };
type Product = { id: string; product_code: string; name: string; unit: string; inventoryContext?: InventoryContext; duplicateWorkOrderId?: string | null; duplicateCheckUnavailable?: boolean; existingVouchers?: ExistingVoucher[] };
type Line = { id: string; canonical_product_id:string; product_name: string; product_code: string; unit: string; quantity: string; delivered: string; stockReconciled?: boolean; stockReconciliationPending?: boolean };
type Voucher = { id: string; folio: number; status: string; requested_by: string; receiver_id: string; work_order_id: string; reason: string; decision_reason: string; expires_at: string; created_at: string; qr_reference: string; warehouse_consumption_voucher_lines: Line[] };
type Data = { requesters: {profile_id:string;expires_at:string;profiles:{full_name:string}}[]; rows: Voucher[]; users: Person[]; warehouses: {id:string;name:string}[]; orders: {id:string;work_order_number:string;title:string}[]; actorId: string; access: {can_request:boolean;can_approve:boolean;can_deliver:boolean}; settings: {deliveries_enabled:boolean;weekend_authorizations?:boolean} };
const labels: Record<string,string> = { pending:'Por aprobar', approved:'Aprobado', rejected:'Rechazado', delivered:'Entregado', cancelled:'Anulado' };
function formatQuantity(value: string | number | null | undefined) {
 if(value===null||value===undefined)return 'sin dato';
 const quantity=Number(value);
 return Number.isFinite(quantity)?quantity.toLocaleString('es-CL',{maximumFractionDigits:6}):'sin dato';
}
function inventorySummary(context?: InventoryContext,unit?:string) {
 const sourceDate=context?.laudus_stock_date||context?.laudus_synced_at;
 const date=sourceDate?new Date(sourceDate).toLocaleString('es-CL',{timeZone:'America/Santiago'}):'fecha no informada';
 const state=context?.reconciliation_state||'missing_source';
 const states:Record<string,string>={
  aligned:'Laudus y MOTIL aparecen alineados.',
  quantity_mismatch:'Hay una diferencia entre Laudus y MOTIL.',
  laudus_only_zero:'Laudus informa cero; no hay saldo MOTIL conciliado.',
  missing_in_motil:'El material no tiene registro correspondiente en MOTIL.',
  missing_source:'No hay dato de conciliación para este material.',
  source_unavailable:'La referencia de inventario no está disponible ahora.',
 };
 const laudus=formatQuantity(context?.operational_quantity);
 const motil=formatQuantity(context?.legacy_motil_quantity);
 return {state, message:states[state]||'Revisa el estado de conciliación con Bodega.', detail:`Laudus: ${laudus}${unit?' '+unit:''} · MOTIL: ${motil}${unit?' '+unit:''} · fecha Laudus: ${date}`};
}
function requestQuantityWarning(quantity:string,context?:InventoryContext) {
 const requested=Number(quantity.replace(',','.'));
 const reported=Number(context?.operational_quantity);
 if(context?.reconciliation_state!=='aligned'||!Number.isFinite(requested)||!Number.isFinite(reported)||requested<=reported)return '';
 return `La solicitud supera el saldo referencial de Laudus (${formatQuantity(reported)}). Confirma la cantidad con Bodega; este dato no reserva materiales.`;
}
async function fetcher(url:string) { const r=await fetch(url,{cache:'no-store'}); const d=await r.json(); if(!r.ok) throw new Error(d.error); return d; }
export default function ValesPage() {
 const [qr,setQr]=useState('');
 const [view,setView]=useState<'active'|'history'>('active');
 useEffect(()=>{setQr(new URLSearchParams(window.location.search).get('qr')||'');},[]);
 const {data,error,isLoading,mutate}=useSWR<Data>(`/api/bodega/vales${qr?'?qr='+encodeURIComponent(qr):'?view='+view}`,fetcher);
 const [creating,setCreating]=useState(false),[order,setOrder]=useState(''),[receiver,setReceiver]=useState(''),[reason,setReason]=useState(''),[search,setSearch]=useState('');
 const [products,setProducts]=useState<Product[]>([]),[lines,setLines]=useState<(Product&{quantity:string})[]>([]);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const retry=useRef<{fingerprint:string;id:string}|null>(null);
 const searchVersion=useRef(0);
 const person=(id:string)=>data?.users.find(p=>p.id===id)?.full_name||'Usuario no disponible';
 const ot=(id:string)=>data?.orders.find(p=>p.id===id)?.work_order_number||'OT vinculada';
 async function command(action:string,payload:Record<string,unknown>) {
  const fingerprint=JSON.stringify({action,payload});
  if(retry.current?.fingerprint!==fingerprint) retry.current={fingerprint,id:crypto.randomUUID()};
  setBusy(true);setMessage('');
  try { const r=await fetch('/api/bodega/vales',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload:{...payload,requestId:retry.current.id}})}); const d=await r.json(); if(!r.ok) throw new Error(d.error); retry.current=null;setMessage(action==='deliver'&&payload.unreconciledStockConfirmed===true?'Entrega registrada y enviada a la cola de conciliación. El saldo de inventario no cambió; Bodega debe revisar el conteo.':'Vale actualizado.');if(action==='create'){setCreating(false);setLines([]);setReason('');}await mutate(); }
  catch(e){setMessage(e instanceof Error?e.message:'No se pudo registrar. Reintenta con los mismos datos.');}
  finally{setBusy(false);}
 }
 async function findProducts(){const version=++searchVersion.current;try{const d=await fetcher('/api/bodega/vales?mode=catalog&q='+encodeURIComponent(search)+'&workOrderId='+encodeURIComponent(order));if(version===searchVersion.current)setProducts(d.rows||[]);}catch(e){setMessage(e instanceof Error?e.message:'No se pudo buscar.');}}
 function scan(value:string){try {const url=new URL(value,window.location.origin);if(url.origin!==window.location.origin||url.pathname!=='/dashboard/bodega/vales')throw new Error();const ref=url.searchParams.get('qr');if(!ref)throw new Error();setQr(ref);}catch{setMessage('Abre el enlace QR del vale de MOTIL.');}}
 if(isLoading)return <p role="status">Cargando vales…</p>;
 if(error)return <section className="space-y-4"><h1 className="text-2xl font-semibold">Vales de consumo</h1><p role="alert">{error.message}</p><div className="flex gap-2"><Button onClick={()=>mutate()}>Reintentar</Button>{qr&&<Button variant="outline" onClick={()=>setQr('')}>Volver a vales</Button>}</div></section>;
 if(!data)return null;
 return <section className="space-y-6 max-w-5xl">
  <header className="space-y-3"><h1 className="text-2xl font-semibold">Vales de consumo</h1><p className="text-sm text-muted-foreground">Aprueba solicitudes y entrega materiales al receptor identificado.</p>{data.access.can_request&&<Button disabled={busy} onClick={()=>setCreating(!creating)}>{creating?'Cerrar solicitud':'Solicitar materiales'}</Button>}</header>
  <p role="status" aria-live="polite">{message}</p>
  {!data.settings.deliveries_enabled&&<p className="text-sm text-muted-foreground">Puedes preparar y revisar vales. La entrega queda pendiente de habilitar el inventario verificado.</p>}
  {(data.access.can_approve||data.access.can_deliver)&&data.settings.weekend_authorizations===false&&['Sat','Sun'].includes(new Intl.DateTimeFormat('en-US',{weekday:'short',timeZone:'America/Santiago'}).format(new Date()))&&<p role="status" className="rounded-md border px-3 py-2 text-sm">Aprobaciones y entregas de fin de semana no están habilitadas. Puedes preparar solicitudes.</p>}
  <details open={data.access.can_deliver||undefined} className="border rounded-lg p-4"><summary className="cursor-pointer font-medium">Buscar vale con QR</summary><p className="text-sm my-3">Escanea el QR con la cámara del teléfono para abrir el vale o pega el enlace desde un lector.</p><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);scan(String(f.get('link')||''));}} className="flex gap-2"><Input name="link" aria-label="Enlace del vale QR" placeholder="Enlace del vale" required/><Button variant="outline">Buscar</Button></form>{qr&&<Button variant="ghost" onClick={()=>setQr('')}>Ver todos mis vales</Button>}</details>
  {creating&&<form className="space-y-4 border rounded-lg p-4" onSubmit={e=>{e.preventDefault();command('create',{warehouseId:data.warehouses[0]?.id,workOrderId:order,receiverId:receiver,reason,lines:lines.map(l=>({productId:l.id,quantity:l.quantity}))});}}>
   <h2 className="text-lg font-semibold">Nueva solicitud</h2>
   <Label htmlFor="order">Orden de trabajo</Label><select id="order" className="w-full border rounded bg-background p-2" required value={order} onChange={e=>{setOrder(e.target.value);setProducts([]);setSearch('');}}><option value="">Selecciona una OT</option>{data.orders.map(o=><option key={o.id} value={o.id}>{o.work_order_number} · {o.title}</option>)}</select>
   <Label htmlFor="receiver">Quién retirará los materiales</Label><select id="receiver" className="w-full border rounded bg-background p-2" required value={receiver} onChange={e=>setReceiver(e.target.value)}><option value="">Selecciona receptor</option>{data.users.map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
   <Label htmlFor="reason">Motivo</Label><Input id="reason" required minLength={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/>
   <Label htmlFor="material">Material</Label><div className="flex gap-2"><Input id="material" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Código o nombre"/><Button type="button" variant="outline" disabled={search.trim().length<2} onClick={findProducts}>Buscar</Button></div>
   {products.length>0&&<div className="max-h-80 overflow-y-auto border rounded p-2 space-y-3">{products.map(p=>{const inventory=inventorySummary(p.inventoryContext,p.unit);const duplicates=p.duplicateWorkOrderId===order?(p.existingVouchers||[]):[];return <article key={p.id} className="border-b pb-2 last:border-0"><Button type="button" variant="ghost" className="h-auto whitespace-normal text-left" disabled={lines.length>=15||lines.some(l=>l.id===p.id)} onClick={()=>{setLines([...lines,{...p,quantity:'1'}]);setProducts([]);setSearch('');}}>{p.product_code} · {p.name} ({p.unit})</Button><p className="px-3 text-xs text-muted-foreground">{inventory.detail}</p><p className={inventory.state==='aligned'?'px-3 text-xs text-emerald-700':'px-3 text-xs text-amber-800'}>{inventory.message}</p>{p.duplicateWorkOrderId===order&&p.duplicateCheckUnavailable&&<p role="status" className="px-3 text-xs text-muted-foreground">No se pudo revisar si ya existe otro vale abierto para esta OT. Verifica la lista antes de enviar.</p>}{duplicates.length>0&&<p role="alert" className="px-3 text-xs text-amber-800">Posible repetición en esta OT: {duplicates.map(v=>`VC-${String(v.folio).padStart(6,'0')} (${v.status==='pending'?'por aprobar':'aprobado para entrega'}; ${formatQuantity(v.remainingQuantity)} ${p.unit} pendientes)`).join(' · ')}. Puedes continuar si corresponde.</p>}</article>})}<p className="text-xs text-muted-foreground">Referencia informativa: no reserva materiales ni confirma existencia física. Bodega valida el saldo antes de descontarlo.</p></div>}
   {lines.map((l,i)=>{const inventory=inventorySummary(l.inventoryContext,l.unit);return <div key={l.id} className="grid grid-cols-[1fr_6rem_auto] gap-2 items-center"><div><span>{l.product_code} · {l.name} ({l.unit})</span><p className="text-xs text-muted-foreground">{inventory.detail}</p><p className={inventory.state==='aligned'?'text-xs text-emerald-700':'text-xs text-amber-800'}>{inventory.message}</p>{requestQuantityWarning(l.quantity,l.inventoryContext)&&<p role="alert" className="text-xs text-amber-800">{requestQuantityWarning(l.quantity,l.inventoryContext)}</p>}</div><Input aria-label={'Cantidad de '+l.name} inputMode="decimal" required value={l.quantity} onChange={e=>setLines(lines.map((x,j)=>j===i?{...x,quantity:e.target.value}:x))}/><Button type="button" variant="ghost" onClick={()=>setLines(lines.filter(x=>x.id!==l.id))}>Quitar</Button></div>})}
   <p className="text-sm">Solicita: {person(data.actorId)} · Bodega Central · {lines.length}/15 materiales</p>
   <Button disabled={busy||!lines.length||!data.warehouses.length}>{busy?'Registrando…':'Enviar a Bodega'}</Button>
  </form>}
  {!qr&&<div className="flex items-center gap-2 border-b pb-3"><Button variant={view==='active'?'default':'outline'} onClick={()=>setView('active')}>Por resolver</Button><Button variant={view==='history'?'default':'outline'} onClick={()=>setView('history')}>Historial</Button></div>}
  {!data.rows.length&&<p className="text-sm text-muted-foreground">{qr?'No encontramos este vale.':view==='active'?'No hay vales pendientes en esta consulta.':'No hay vales en el historial.'}</p>}
  {data.rows.length===100&&<p className="text-xs text-muted-foreground">Se muestran hasta 100 vales. Los registros anteriores permanecen en el sistema.</p>}
  {data.rows.map(v=><article key={v.id} className="border rounded-lg p-4 space-y-3">
   <div className="flex justify-between gap-3"><h2 className="font-semibold">Vale VC-{String(v.folio).padStart(6,'0')} · {ot(v.work_order_id)}</h2><span>{labels[v.status]}</span></div>
   <p className="text-sm">Solicita: {person(v.requested_by)} · Retira: {person(v.receiver_id)}</p><p>{v.reason}</p><p className="text-sm text-muted-foreground">Vence: {new Date(v.expires_at).toLocaleString('es-CL',{timeZone:'America/Santiago'})}</p>
   <ul>{v.warehouse_consumption_voucher_lines.map(l=><li key={l.id} className="border-t py-2">{l.product_code} · {l.product_name}: {Number(l.delivered).toLocaleString('es-CL')} / {Number(l.quantity).toLocaleString('es-CL')} {l.unit}
    {v.status==='approved'&&l.stockReconciled!==true&&<p role="alert" className="mt-2 rounded border border-amber-500/50 bg-amber-50 p-2 text-sm text-amber-950">Stock pendiente de conciliación Laudus/MOTIL o de conteo físico. Puedes registrar la entrega con tu confirmación; quedará pendiente de conciliación y no modificará el saldo de inventario.</p>}
    {l.stockReconciliationPending===true&&<p role="status" className="mt-2 text-sm text-amber-800">Entrega registrada. Pendiente de conciliación; el saldo no cambió.</p>}
    {v.status==='approved'&&data.access.can_deliver&&data.settings.deliveries_enabled&&data.actorId!==v.requested_by&&qr===v.qr_reference&&Number(l.delivered)<Number(l.quantity)&&<form className="flex flex-wrap gap-2 items-center mt-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);command('deliver',{voucherId:v.id,lineId:l.id,qrReference:qr,receiverId:v.receiver_id,physicalConfirmed:true,unreconciledStockConfirmed:f.get('unreconciledStockConfirmed')==='on',quantity:String(f.get('quantity')).replace(',','.')});}}><Input className="w-28" name="quantity" aria-label={'Cantidad a entregar de '+l.product_name} inputMode="decimal" required/><label className="text-sm"><input type="checkbox" required/> Confirmo entrega física a {person(v.receiver_id)}</label>{l.stockReconciled!==true&&<label className="text-sm"><input type="checkbox" name="unreconciledStockConfirmed" required/> Entiendo: registraré la entrega física y quedará pendiente de conciliación</label>}<Button disabled={busy}>Confirmar entrega</Button></form>}
   </li>)}</ul>
   {v.decision_reason&&<p className="text-sm">Decisión de Bodega: {v.decision_reason}</p>}
   {v.status==='pending'&&data.access.can_approve&&v.requested_by!==data.actorId&&<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')||'reject';command(action,{voucherId:v.id,reason:String(f.get('reason'))});}} className="flex flex-wrap gap-2"><Input name="reason" aria-label="Motivo de la decisión" required minLength={3} maxLength={500}/><Button name="action" value="approve" disabled={busy}>Aprobar</Button><Button name="action" value="reject" variant="outline" disabled={busy}>Rechazar</Button></form>}
   {v.status==='approved'&&Date.parse(v.expires_at)>Date.now()&&<div><img src={'/api/bodega/vales/qr?id='+encodeURIComponent(v.id)} alt="QR para abrir este vale aprobado" width={256} height={256}/><p className="text-sm">Presenta este QR en Bodega. El retiro requiere confirmación del encargado.</p><Button variant="outline" onClick={()=>navigator.clipboard.writeText(window.location.origin+'/dashboard/bodega/vales?qr='+v.qr_reference).then(()=>setMessage('Enlace copiado.')).catch(()=>setMessage('No se pudo copiar el enlace.'))}>Copiar enlace</Button></div>}
   {['pending','approved'].includes(v.status)&&!v.warehouse_consumption_voucher_lines.some(l=>Number(l.delivered)>0)&&(v.requested_by===data.actorId||data.access.can_approve)&&<Button variant="ghost" disabled={busy} onClick={()=>{if(window.confirm('¿Anular este vale?'))command('cancel',{voucherId:v.id});}}>Anular vale</Button>}
  </article>)}
  <details className="border rounded-lg p-4"><summary className="cursor-pointer text-sm">Quiénes pueden solicitar materiales</summary><ul className="mt-3 space-y-2 text-sm">{data.requesters.map(p=><li key={p.profile_id}>{p.profiles.full_name} · hasta {new Date(p.expires_at).toLocaleDateString('es-CL',{timeZone:'America/Santiago'})}</li>)}</ul></details>
 </section>;
}
