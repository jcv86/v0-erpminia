'use client';
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {closureReviewActions,type ClosureReview,type ClosureReviewAction} from '@/lib/production/minas-closure-review.mjs';
const label={pending:'Pendiente de preparar',submitted:'En revisión de jefatura',returned:'Devuelto para completar o corregir',acknowledged:'Ajuste documental revisado'} as const;
const actionLabel={submit:'Enviar a jefatura',return:'Devolver para completar',acknowledge:'Registrar revisión del ajuste'} as const;
export function MinasClosureReview({review,date,onRecorded}:{review:ClosureReview;date:string;onRecorded:()=>Promise<unknown>}){
 const [note,setNote]=useState(''),[reference,setReference]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const actions=review.available?closureReviewActions(review.role,review.canWrite,review.kind,review.state):[];
 async function send(action:ClosureReviewAction){
  if(busy||!review.revision||!actions.includes(action)||note.trim().length<8||reference.trim().length<3)return;
  setBusy(true);setMessage('');
  try{
   const res=await fetch('/api/actions/minas-closure-review',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({date,revision:review.revision,previousEventId:review.latest?.id??null,action,note:note.trim(),evidenceReference:reference.trim()})});
   const body=await res.json().catch(()=>null);
   if(!res.ok||!body?.receiptId)throw Error(body?.error??'No se pudo registrar la revisión.');
   setNote('');setReference('');setMessage('Revisión registrada. Comprobante: '+body.receiptId);
   await onRecorded();
  }catch(error){setMessage(error instanceof Error?error.message:'No se pudo registrar la revisión.');}finally{setBusy(false);}
 }
 return <section id="revision-ingenieria" aria-label="Revisión documental del cierre" className="min-w-0 space-y-3 border-t py-4">
  <h2 tabIndex={-1} className="text-base font-semibold focus:outline-none">Revisión de Ingeniería</h2>
  {!review.available?<p className="text-sm text-muted-foreground">La revisión compartida no está disponible. El balance original permanece visible.</p>:<>
   <p className="text-sm font-medium">{review.state?label[review.state]:'Sin excepción de planilla identificada para esta versión del día.'}</p>
   {review.latest?<div className="space-y-1 border-l-2 border-primary pl-3 text-sm"><p className="font-medium">{review.latest.actor_name} · {label[review.latest.state]}</p><p className="break-words">{review.latest.note}</p><p className="break-words text-xs text-muted-foreground">Referencia declarada: {review.latest.evidence_reference}</p></div>:null}
   {review.kind==='difference'||review.kind==='missing_evidence'?<p className="text-xs text-muted-foreground">Una diferencia aritmética o dato faltante sólo se resuelve con la fuente corregida; no por comentario.</p>:null}
   {actions.length?<div className="max-w-2xl space-y-3">
    <label className="block text-sm font-medium">Explicación u observación<textarea value={note} onChange={event=>setNote(event.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-md border bg-background p-3 text-sm" disabled={busy}/></label>
    <label className="block text-sm font-medium">Referencia documental<input value={reference} onChange={event=>setReference(event.target.value)} maxLength={1000} className="mt-1 min-h-11 w-full rounded-md border bg-background px-3 text-sm" placeholder="Documento, hoja, fila o correo" disabled={busy}/></label>
    <div className="flex flex-wrap gap-2">{actions.map(action=><Button type="button" key={action} variant={action==='return'&&actions.length>1?'outline':'default'} onClick={()=>void send(action)} disabled={busy||note.trim().length<8||reference.trim().length<3}>{actionLabel[action]}</Button>)}</div>
   </div>:null}
   {review.history.length?<details className="border-t pt-2"><summary className="cursor-pointer text-sm font-medium">Historial de revisión del día</summary><ul className="mt-2 divide-y">{review.history.map(event=><li key={event.id} className="space-y-1 py-3 text-sm"><p className="font-medium">{event.actor_name} · {label[event.state]}</p><p className="text-xs text-muted-foreground">{new Date(event.created_at).toLocaleString('es-CL',{timeZone:'America/Santiago'})}{event.source_revision!==review.revision?' · Versión anterior':''}</p><p className="break-words">{event.note}</p><p className="break-words text-xs text-muted-foreground">Referencia: {event.evidence_reference}</p></li>)}</ul></details>:null}
  </>}
  <p className="text-xs text-muted-foreground">No modifica stock, no aprueba la producción ni acredita recepción física. Una nueva versión conserva el historial y exige revisar sus propias excepciones.</p>
  {message?<p role="status" className="break-words text-sm">{message}</p>:null}
 </section>;
}
