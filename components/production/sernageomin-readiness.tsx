'use client';

import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, CircleDashed, ExternalLink, ShieldCheck } from 'lucide-react';
import { StatePanel } from '@/components/ui/state-panel';

type Status='covered'|'partial'|'missing'|'classify';
type Item={key:string;title:string;status:Status;evidence:string;gap:string;scope:string};
type Payload={
  generatedAt:string;
  classification:{status:string;latestOperationalPlan:any;note:string};
  counts:{powderMagazinePermits:number;environmentalCommitments:number};
  items:Item[];
  source:string;
};
const fetcher=async(url:string)=>{const r=await fetch(url,{credentials:'include'});const j=await r.json();if(!r.ok)throw new Error(j.error||'Error');return j;};

function statusLabel(status:Status){
  if(status==='covered')return 'Cubierto';
  if(status==='partial')return 'Parcial';
  if(status==='classify')return 'Por clasificar';
  return 'Falta evidencia';
}
function StatusIcon({status}:{status:Status}){
  if(status==='covered')return <CheckCircle2 className="h-4 w-4 shrink-0"/>;
  if(status==='partial'||status==='classify')return <AlertTriangle className="h-4 w-4 shrink-0"/>;
  return <CircleDashed className="h-4 w-4 shrink-0"/>;
}

export function SernageominReadiness(){
  const {data,error,isLoading}=useSWR<Payload>('/api/produccion/sernageomin-readiness',fetcher);
  if(error)return <StatePanel tone="error" title="No fue posible cargar preparación SERNAGEOMIN" description={error.message}/>;
  if(isLoading||!data)return <StatePanel tone="neutral" title="Cargando preparación SERNAGEOMIN" description="Revisando evidencia canónica disponible en MOTIL."/>;
  const missing=data.items.filter(x=>x.status==='missing'||x.status==='classify').length;

  return <details className="rounded-lg border bg-card">
    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4">
      <ShieldCheck className="h-5 w-5"/>
      <div className="min-w-0 flex-1">
        <p className="font-medium">Preparación SERNAGEOMIN</p>
        <p className="mt-1 text-xs text-muted-foreground">Evidencia que MOTIL ya tiene, brechas y antecedentes que aún debemos recuperar.</p>
      </div>
      <span className="text-sm font-medium">{missing} brechas</span>
    </summary>
    <div className="space-y-4 border-t p-4">
      <div className="rounded-md border bg-muted/20 px-4 py-3 text-sm">
        <p className="font-medium">Clasificación regulatoria aún no confirmada</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{data.classification.note}</p>
        {data.classification.latestOperationalPlan?<p className="mt-2 text-xs text-muted-foreground">Último plan operacional: <strong className="font-medium text-foreground">{data.classification.latestOperationalPlan.plan_code}</strong> · {Number(data.classification.latestOperationalPlan.total_mineral_to_plant_tons||0).toLocaleString('es-CL')} t mineral/mes. Este dato no reemplaza la capacidad autorizada por faena.</p>:null}
      </div>

      <div className="divide-y overflow-hidden rounded-md border">
        {data.items.map(item=><div key={item.key} className="grid gap-3 p-4 lg:grid-cols-[220px_110px_1fr]">
          <div><p className="text-sm font-medium">{item.title}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{item.scope}</p></div>
          <div className="flex items-start gap-2 text-xs font-medium"><StatusIcon status={item.status}/>{statusLabel(item.status)}</div>
          <div className="space-y-2 text-xs leading-5">
            <p><strong className="font-medium">Tenemos:</strong> <span className="text-muted-foreground">{item.evidence}</span></p>
            <p><strong className="font-medium">Falta:</strong> <span className="text-muted-foreground">{item.gap}</span></p>
          </div>
        </div>)}
      </div>

      <div className="flex flex-wrap gap-3 text-xs">
        <a className="inline-flex items-center gap-1 underline-offset-4 hover:underline" href="https://www.sernageomin.cl/proyectos-mineros/" target="_blank" rel="noreferrer">Proyectos Mineros SERNAGEOMIN <ExternalLink className="h-3 w-3"/></a>
        <a className="inline-flex items-center gap-1 underline-offset-4 hover:underline" href="https://www.sernageomin.cl/seguridad-minera/" target="_blank" rel="noreferrer">Seguridad Minera / SIMIN <ExternalLink className="h-3 w-3"/></a>
        <a className="inline-flex items-center gap-1 underline-offset-4 hover:underline" href="https://www.sernageomin.cl/planes-de-cierre/" target="_blank" rel="noreferrer">Planes de Cierre <ExternalLink className="h-3 w-3"/></a>
      </div>
      <p className="text-[11px] leading-5 text-muted-foreground">Esta vista es de preparación documental y técnica. No certifica cumplimiento ni sustituye las resoluciones, permisos o fiscalizaciones del Servicio.</p>
    </div>
  </details>;
}
