'use client';

import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import Link from 'next/link';

type Daily={
  date:string;peumoTons:number|null;donJaimeTons:number|null;
  transportedTons:number|null;stockConsumptionDeltaTons:number|null;
  plantStockTons:number|null;adjustmentTons:number|null;status:string;
};
type Snapshot={
  stats:{cutoff:string|null;source:string|null;periodStart:string|null;
    peumoExtractedTons:number|null;donJaimeExtractedTons:number|null;
    totalExtractedTons:number|null;plannedToDateTons:number|null};
  stock:{cutoff:string|null;source:string|null;plantStockTons:number|null;closureRevision?:string|null;
    totalMineralStockTons:number|null;daily:Daily[];summary:{start:string|null;end:string|null;openingTons:number|null;closingTons:number|null;transportTons:number|null;consumptionTons:number|null;adjustmentsTons:number|null;residualTons:number|null;balancedDays:number;expectedDays:number;exceptions:Array<{date:string;adjustmentTons:number|null;status:string}>}};
  coverage:'partial_source_reported';note:string;
};
const fetcher=async(url:string):Promise<Snapshot>=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const json=await response.json().catch(()=>null);
  if(!response.ok||!json?.stats||!json?.stock)
    throw new Error(json?.error||'No se pudieron leer las fuentes recientes de producción.');
  return json;
};
const tons=(value:number|null,decimals=1)=>value===null?'—':
  value.toLocaleString('es-CL',{maximumFractionDigits:decimals})+' t';
const dmy=(input:string|null)=>{
  if(!input||!/^\d{4}-\d{2}-\d{2}$/.test(input))return 'Sin corte confirmado';
  const [yyyy,mm,dd]=input.split('-');
  return dd+'-'+mm+'-'+yyyy;
};
export function PlantSourceCutoff(){
  const {data,error,isLoading,mutate}=useSWR<Snapshot>(
    '/api/produccion/source-cutoff',fetcher,{
      refreshInterval:300000,revalidateOnFocus:true,
    });
  const stats=data?.stats;
  const stock=data?.stock;
  const latestCutoff=[stats?.cutoff,stock?.cutoff].filter(
    (v):v is string=>typeof v==='string').sort().at(-1)||null;
  const summary=stock?.summary;
  const lastClosure=stock?.daily?.[0]??null;
  const cards=[
    {label:'Mineral extraído a planta · mes a la fecha',value:tons(stats?.totalExtractedTons??null),
      note:'Extracción de mina, no mineral tratado'},
    {label:'Extracción Mina Peumo',value:tons(stats?.peumoExtractedTons??null),
      note:'Reporte de extracción a planta'},
    {label:'Extracción Mina Don Jaime',value:tons(stats?.donJaimeExtractedTons??null),
      note:'Reporte de extracción a planta'},
    {label:'Plan a la fecha',value:tons(stats?.plannedToDateTons??null),
      note:'Plan esperado a la fecha'},
    {label:'Stock en planta',value:tons(stock?.plantStockTons??null),
      note:'Stock informado'},
  ];
  return <section aria-label="Extracción minera y stock más recientes" className="rounded-lg border bg-card">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-4">
      <div className="space-y-1">
        <h2 className="font-semibold">Extracción y stock</h2>
        <p className="text-sm text-muted-foreground">
          {isLoading?'Consultando fuentes…':`Extracción: ${dmy(stats?.cutoff??null)} · Stock: ${dmy(stock?.cutoff??null)}`}
        </p>
        <p className="max-w-3xl text-xs text-muted-foreground">
          Este bloque muestra extracción y stock. Los datos de planta se muestran aparte.
        </p>
      </div>
      <Button size="sm" variant="outline" disabled={isLoading}
        onClick={()=>void mutate()}>Actualizar</Button>
    </div>
    {error?<p role="alert" className="px-4 py-4 text-sm text-destructive">{error.message}</p>:null}
    {!error&&!isLoading&&!latestCutoff?<p className="px-4 py-4 text-sm text-muted-foreground">
      Aún no hay datos recientes de extracción o stock.
    </p>:null}
    {!error&&data&&latestCutoff?<div className="divide-y">
      {lastClosure?<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"><div><p className="font-medium">Último cierre Minas–Planta · {dmy(lastClosure.date)}</p><p className="text-xs text-muted-foreground">{lastClosure.status==='source_balanced'?'Balance documental conciliado; recepción independiente pendiente.':'Cierre con diferencias o evidencia pendiente.'}{!stock?.closureRevision?' Revisión versionada no disponible.':''}</p></div><Link className="text-sm font-medium text-primary hover:underline" href={'/dashboard/produccion/minas?date='+encodeURIComponent(lastClosure.date)}>Revisar mismo cierre</Link></div>:null}
      {summary&&summary.expectedDays>0?<section className="px-4 py-4 space-y-3" aria-label="Balance del período"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">Conciliación de stock · {dmy(summary.start)} al {dmy(summary.end)}</h3><p className="text-xs text-muted-foreground">{summary.balancedDays}/{summary.expectedDays} cierres cuadran con la planilla. Recepción física independiente no verificada.</p></div><Link className="text-sm font-medium text-primary hover:underline" href="/dashboard/produccion/minas">Revisar cierres</Link></div><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[['Apertura',summary.openingTons],['Transporte informado',summary.transportTons],['Consumo de stock',summary.consumptionTons],['Ajustes de apertura',summary.adjustmentsTons],['Cierre informado',summary.closingTons],['Diferencia residual',summary.residualTons]].map(([label,v])=><div key={String(label)}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{tons(typeof v==='number'?v:null,3)}</dd></div>)}</dl>{summary.exceptions.map(e=><Link key={e.date} href={'/dashboard/produccion/minas?date='+encodeURIComponent(e.date)} className="block border-l-2 border-primary pl-3 text-sm hover:underline">{dmy(e.date)} · {e.adjustmentTons!==null&&e.adjustmentTons!==0?'Ajuste '+tons(e.adjustmentTons,3):'Revisar cierre'}</Link>)}</section>:null}
      <details><summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver extracción y contexto del stock</summary><div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-5">
        {cards.map(card=><div key={card.label} className="space-y-1 bg-card px-4 py-4">
          <p className="text-xs text-muted-foreground">{card.label}</p>
          <p className="text-xl font-semibold tabular-nums">{card.value}</p>
          <p className="text-xs text-muted-foreground">{card.note}</p>
        </div>)}
      </div>
      </details>
      <details><summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver movimientos diarios ({stock?.daily?.length??0})</summary><div className="px-4 py-4">
        <div className="mb-3 space-y-1">
          <h3 className="text-sm font-medium">Movimientos diarios · archivo completo</h3>
          <p className="text-xs text-muted-foreground">
            Fuente: {stock?.source||'Sin planilla'} · corte {dmy(stock?.cutoff||null)}.
            Las salidas se muestran con signo negativo, igual que en la planilla.
          </p>
        </div>
        {stock?.daily?.length?<div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">Fecha</th>
              <th className="px-3 py-2 font-medium">Peumo extraído</th>
              <th className="px-3 py-2 font-medium">Don Jaime extraído</th>
              <th className="px-3 py-2 font-medium">Transporte informado</th>
              <th className="px-3 py-2 font-medium">Salida por consumo de stock</th>
              <th className="px-3 py-2 font-medium">Ajuste de apertura</th><th className="px-3 py-2 font-medium">Stock en planta</th>
            </tr></thead>
            <tbody>{stock.daily.map(row=><tr key={row.date} className="border-b last:border-0">
              <td className="px-3 py-3 font-medium">{dmy(row.date)}</td>
              <td className="px-3 py-3 tabular-nums">{tons(row.peumoTons,2)}</td>
              <td className="px-3 py-3 tabular-nums">{tons(row.donJaimeTons,2)}</td>
              <td className="px-3 py-3 tabular-nums">{tons(row.transportedTons,2)}</td>
              <td className="px-3 py-3 tabular-nums">{tons(row.stockConsumptionDeltaTons,2)}</td>
              <td className="px-3 py-3 tabular-nums">{tons(row.adjustmentTons,3)}</td><td className="px-3 py-3 tabular-nums">{tons(row.plantStockTons,2)}</td>
            </tr>)}</tbody>
          </table>
        </div>:<p className="text-sm text-muted-foreground">
          El archivo actual no incluye movimientos diarios.
        </p>}
      </div>
      </details>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {stats?.source||'Estadística de extracción pendiente'} · corte {dmy(stats?.cutoff||null)}.
        Extracción y stock no son lo mismo que producción de cobre fino.
        El histórico de planta aparece más abajo con su propia fecha.
      </p>
    </div>:null}
  </section>;
}
