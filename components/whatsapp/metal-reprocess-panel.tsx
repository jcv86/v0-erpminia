'use client';
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
type Entry={id:string;sent_date:string;message_id:number};
type Metrics={rows:number;widthErrors:number;formulaRows:number;mergedShiftRows:number;partial:boolean};
type Progress={total:number;completed:number;completedIds:string[];pendingCount:number;quarantinedIds:string[];blocked:boolean;blockedIds:string[];last?:{id:string;before:Metrics;after:Metrics}};
const api='/api/admin/whatsapp/metal-reprocess';
export function MetalReprocessPanel(){
  const [manifest,setManifest]=useState<unknown>(null),[entries,setEntries]=useState<Entry[]>([]);
  const [progress,setProgress]=useState<Progress|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const running=useRef(false),stop=useRef(false);
  async function call(input:unknown,action:'status'|'next'):Promise<Progress>{
    const r=await fetch(api,{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,manifest:input})});
    const data=await r.json().catch(()=>null);
    if(!r.ok||!data||data.total!==62||typeof data.completed!=='number'||!Number.isSafeInteger(data.pendingCount)||!Array.isArray(data.quarantinedIds))throw Error(data?.error||'No se pudo comprobar el lote.');
    return data;
  }
  async function load(){
    if(busy||running.current||manifest)return;
    running.current=true;setBusy(true);setError('');
    try{
      const r=await fetch(api,{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'manifest'})});
      const input=await r.json().catch(()=>null);
      if(!r.ok||!input||!Array.isArray(input.attachments)||input.attachments.length!==62)throw Error(input?.error||'No se pudo recuperar el lote autorizado.');
      const p=await call(input,'status');
      setManifest(input);setEntries(input.attachments);setProgress(p);
    }catch(e){setError(e instanceof Error?e.message:'No se pudo recuperar el lote.');}finally{running.current=false;setBusy(false);}
  }
  async function run(){
    if(running.current||!manifest||!progress||progress.blocked||progress.pendingCount===0)return;
    running.current=true;stop.current=false;setBusy(true);setError('');
    try{
      let p=await call(manifest,'status');setProgress(p);
      while(!stop.current&&!p.blocked&&p.pendingCount>0){
        const next=await call(manifest,'next');setProgress(next);
        if(next.completed<=p.completed)break;
        p=next;
      }
    }catch(e){
      setError(e instanceof Error?e.message:'Intento no confirmado.');
      try{setProgress(await call(manifest,'status'));}catch{/* keep last verified progress */}
    }finally{running.current=false;setBusy(false);}
  }
  async function refresh(){
    if(!manifest||busy||running.current)return;
    setBusy(true);setError('');
    try{setProgress(await call(manifest,'status'));}catch(e){setError(e instanceof Error?e.message:'No se pudo actualizar el estado.');}finally{setBusy(false);}
  }
  return <details className="border-t pt-3" onToggle={e=>{if(e.target===e.currentTarget&&e.currentTarget.open&&!manifest&&!busy)void load();}}>
    <summary className="cursor-pointer text-sm font-medium">Recuperar lecturas metalúrgicas históricas</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">Lote autorizado de 62 fotografías de Planta Patagua. Conserva la lectura anterior y genera una comparación privada por archivo. No actualiza producción.</p>
      {!progress?<div className="space-y-2"><p role="status" className="text-sm text-muted-foreground">{busy?'Recuperando lote autorizado…':'Lote histórico guardado en MOTIL. No necesitas subir archivos.'}</p>{!busy?<Button type="button" variant="outline" onClick={()=>void load()}>Recuperar lote</Button>:null}</div>:null}
      {error?<p role="alert" className="text-sm text-destructive">{error}</p>:null}
      {progress?<div className="space-y-2">
        <p role="status" className="text-sm"><strong>{progress.completed}/{progress.total}</strong> comparaciones guardadas. {progress.blocked?'Hay una lectura reciente sin confirmar. Actualiza el estado después de cinco minutos.':progress.completed===progress.total?'Lote completo, pendiente de revisión.':progress.pendingCount===0?'No quedan originales sin intentar. Hay excepciones pendientes de revisión.':busy?'Procesando la siguiente fotografía.':'Listo para continuar.'}</p>
        <progress className="w-full" value={progress.completed} max={progress.total} aria-label="Comparaciones guardadas"/>
        <p className="text-sm">{progress.pendingCount} sin intentar · {progress.quarantinedIds.length} intentos aislados para revisión · {progress.blockedIds.length} por confirmar.</p>
        {progress.quarantinedIds.length>0?<details><summary className="cursor-pointer text-sm font-medium">Evidencias pendientes de revisión</summary><div className="mt-2 space-y-1">{entries.filter(e=>progress.quarantinedIds.includes(e.id)).map(e=><p key={e.id} className="text-sm">{e.sent_date} · evidencia #{e.message_id} · intento sin recibo; no se repite</p>)}</div></details>:null}
        <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy||progress.blocked||progress.pendingCount===0} onClick={()=>void run()}>{busy?'Procesando…':'Reprocesar pendientes'}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>void refresh()}>Actualizar estado</Button>{busy?<Button type="button" variant="outline" onClick={()=>{stop.current=true}}>Detener después de esta foto</Button>:null}</div>
        <p className="text-xs text-muted-foreground">Se realiza una lectura de IA por original pendiente. Mantén abierta la página. Si se interrumpe, vuelve a abrir esta sección para recuperar el avance guardado. Los intentos inciertos no se repiten; tras cinco minutos se aíslan para continuar con los demás originales.</p>
        {progress.last?<p className="text-sm">Última foto: desajustes de columnas {progress.last.before.widthErrors} → {progress.last.after.widthErrors}; filas con fórmulas erróneas {progress.last.before.formulaRows} → {progress.last.after.formulaRows}. No equivale a validación de las cifras.</p>:null}
        {progress.completedIds.length>0?<details><summary className="cursor-pointer text-sm font-medium">Comparaciones disponibles ({progress.completedIds.length})</summary><div className="mt-2 max-h-48 space-y-1 overflow-y-auto">{entries.filter(e=>progress.completedIds.includes(e.id)).map(e=><a key={e.id} className="block text-sm underline underline-offset-2" href={api+'?receipt='+e.id}>{e.sent_date} · evidencia #{e.message_id} · descargar comparación</a>)}</div></details>:null}
      </div>:null}
    </div>
  </details>;
}
