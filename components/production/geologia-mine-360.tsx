'use client';

import useSWR from 'swr';
import { Activity, Drill, FileSearch, MapPinned, Target } from 'lucide-react';

type Mine={id:string;code:string|null;name:string;status:string|null;sectors:number;drillingReports:number;drilledMeters:number};
type Hole={id:string;mine_source_id:string|null;collar_easting:number|null;collar_northing:number|null;azimuth_deg:number|null;dip_deg:number|null};
type Sample={id:string;mine_source_id:string|null;drill_hole_id:string|null};
type Props={mines:Mine[];holes:Hole[];samples:Sample[]};

type IntelMine={key:string;mineName:string;actualTons:number;plannedTons:number;expectedTonsToCutoff:number;observedVsExpectedPct:number|null;gapTons:number|null;attention:string};
type IntelPayload={dataThrough:string|null;mineSourceCutoff?:string|null;plan:any;planBaseline?:{status:string;latestTaggedPlan:any};mines:IntelMine[];freshness?:{asOf:string;extraction:{through:string|null;lagDays:number|null;ageDays:number|null}}};

const fetcher=async(url:string)=>{const r=await fetch(url,{credentials:'include',cache:'no-store'});const j=await r.json();if(!r.ok)throw new Error(j.error||'Error');return j;};
const norm=(v:string)=>v.toLocaleLowerCase('es-CL').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^mina\s+/,'').replace(/[^a-z0-9]+/g,'');
const n=(v:number,d=0)=>v.toLocaleString('es-CL',{maximumFractionDigits:d});
const pct=(v:number|null|undefined)=>v==null?'—':`${n(v,1)}%`;
const date=(v:string|null|undefined)=>v?new Intl.DateTimeFormat('es-CL',{dateStyle:'medium'}).format(new Date(`${v}T12:00:00`)):'N/D';
const operationalOwner=(name:string)=>norm(name).includes('donjaime')?'JEFE MINA DON JAIME':norm(name).includes('peumo')?'JEFE MINA PEUMO':'Gerente de Operaciones';

export function GeologiaMine360({mines,holes,samples}:Props){
  const {data,error,isLoading}=useSWR<IntelPayload>('/api/produccion/inteligencia',fetcher,{revalidateOnFocus:false});
  if(error)return <section className="rounded-lg border bg-card p-5"><p className="font-medium">Ficha Mina 360</p><p className="mt-1 text-sm text-muted-foreground">No fue posible cargar la capa de producción. La evidencia geológica permanece disponible.</p></section>;

  const activeMines=mines.filter(m=>String(m.status||'active').toLowerCase()!=='inactive');
  return <section className="overflow-hidden rounded-lg border bg-card" aria-label="Ficha Mina 360">
    <div className="border-b px-5 py-4">
      <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Expediente operacional</p>
      <h2 className="mt-2 text-lg font-semibold">Ficha Mina 360</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Consolida únicamente evidencia canónica La Patagua. Producción, plan y geología mantienen sus fechas y alcances separados.</p>
    </div>
    <div className="divide-y">
      {activeMines.map(mine=>{
        const mineHoles=holes.filter(h=>h.mine_source_id===mine.id);
        const located=mineHoles.filter(h=>h.collar_easting!=null&&h.collar_northing!=null).length;
        const oriented=mineHoles.filter(h=>h.azimuth_deg!=null&&h.dip_deg!=null).length;
        const mineSamples=samples.filter(s=>s.mine_source_id===mine.id||Boolean(s.drill_hole_id&&mineHoles.some(h=>h.id===s.drill_hole_id))).length;
        const intel=data?.mines.find(row=>norm(row.mineName)===norm(mine.name));
        const extractionAge=data?.freshness?.extraction.ageDays??null;
        const stale=extractionAge!=null&&extractionAge>7;
        return <article key={mine.id} className="p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div><p className="text-xs text-muted-foreground">{mine.code||'Mina canónica'}</p><h3 className="text-lg font-semibold">{mine.name}</h3><p className="mt-1 text-xs text-muted-foreground">Estado fuente: {mine.status||'sin estado'} · {mine.sectors} registros sectoriales canónicos</p><p className="mt-1 text-xs text-muted-foreground">Responsable operativo: <strong className="font-medium text-foreground">{operationalOwner(mine.name)}</strong> · Planificación mina: <strong className="font-medium text-foreground">JEFE ING. PLA MINA</strong></p></div>
            <div className="text-xs text-muted-foreground md:text-right"><p>Extracción canónica: {date(data?.mineSourceCutoff||data?.dataThrough)}</p><p>{stale?`Fuente atrasada ${extractionAge} días al ${date(data?.freshness?.asOf)}`:'Fuente dentro de la ventana operativa disponible'}</p></div>
          </div>

          <div className="mt-4 grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2 xl:grid-cols-4">
            <Metric icon={Activity} label="Extraído" value={intel?`${n(intel.actualTons,1)} t`:'N/D'} detail={intel&&intel.expectedTonsToCutoff>0?`Esperado ${n(intel.expectedTonsToCutoff,1)} t · ritmo ${pct(intel.observedVsExpectedPct)}`:'Sin comparación vigente'}/>
            <Metric icon={Target} label="Plan mensual" value={intel&&intel.plannedTons>0?`${n(intel.plannedTons,1)} t`:'N/D'} detail={data?.plan?`Plan ${data.plan.plan_code}`:'No hay plan mensual vigente para el corte'}/>
            <Metric icon={Drill} label="Sondajes" value={n(mineHoles.length)} detail={`${oriented} orientados · ${mine.drillingReports} reportes`}/>
            <Metric icon={MapPinned} label="Ubicación" value={`${located}/${mineHoles.length}`} detail={`${mineSamples} muestras vinculadas · ${n(mine.drilledMeters,0)} m reportados`}/>
          </div>

          <div className="mt-4 grid gap-3 text-xs text-muted-foreground lg:grid-cols-3">
            <p><strong className="font-medium text-foreground">Decisión:</strong> {stale?'HOLD hasta actualizar extracción canónica.':intel?.attention==='alert'||intel?.attention==='watch'?'Revisar desviación con jefatura de mina.':'Sin excepción operacional acreditada.'}</p>
            <p><strong className="font-medium text-foreground">Geología:</strong> {mineHoles.length===0?'Sin sondajes canónicos asociados.':located===0?'Sondajes existentes, pero sin collars XY canónicos.':`${located} sondajes con collar XY.`}</p>
            <p><strong className="font-medium text-foreground">Permisos/documentos:</strong> responsable documental por validar; no se atribuyen a esta mina desde esta ficha mientras no exista un vínculo canónico explícito.</p>
          </div>
        </article>;
      })}
      {!activeMines.length?<div className="p-5 text-sm text-muted-foreground">No hay minas canónicas activas disponibles.</div>:null}
    </div>
    <div className="border-t px-5 py-3 text-xs text-muted-foreground">La Ficha Mina 360 no infiere permisos, método autorizado, capacidad SERNAGEOMIN, RQD, recuperación ni surveys. Esos antecedentes permanecen como brechas hasta existir evidencia La Patagua vinculada.</div>
  </section>;
}

function Metric({icon:Icon,label,value,detail}:{icon:any;label:string;value:string;detail:string}){
  return <div className="bg-card px-4 py-4"><div className="flex items-center justify-between"><p className="text-xs text-muted-foreground">{label}</p><Icon className="h-4 w-4 text-muted-foreground"/></div><p className="mt-2 text-xl font-semibold">{value}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{detail}</p></div>;
}
