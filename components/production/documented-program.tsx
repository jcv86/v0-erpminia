import type { DocumentedProgram, ProgramLine } from '@/lib/production/documented-program';
const fmt=(n:number|null|undefined,unit='')=>n==null?'Sin dato':n.toLocaleString('es-CL',{maximumFractionDigits:3})+(unit?' '+unit:'');
const date=(v:string|null)=>v?new Intl.DateTimeFormat('es-CL',{month:'long',year:'numeric'}).format(new Date(v+'T12:00:00')):'Sin período';
const labels:Record<string,string>={mine_total:'Meta de mina',preparation:'Preparación',chamber:'Cámara',development:'Desarrollo',transport:'Transporte',radial_drilling:'Perforación radial',service:'Servicio'};
function quantity(row:ProgramLine){
  const values=[row.tons===null?null:fmt(row.tons,row.tonsUnit??'t (base sin confirmar)'),row.advanceM===null?null:fmt(row.advanceM,'m avance'),row.drillingM===null?null:fmt(row.drillingM,'m perforación'),row.tripsPerDay===null?null:fmt(row.tripsPerDay,'viajes/día'),row.grade===null?null:fmt(row.grade,'% Cu')];
  return values.filter(Boolean).join(' · ')||'Actividad sin cantidad';
}
export function DocumentedProgramSummary({program,mode='mines',showDetails=true}:{program:DocumentedProgram|undefined;mode?:'mines'|'drilling'|'transport';showDetails?:boolean}){
  if(!program)return null;
  if(program.state==='missing'||program.state==='conflict'||program.state==='unavailable')return <section className="border-t py-3 text-sm"><h3 className="font-semibold">Programa del mes</h3><p className="mt-1 text-muted-foreground">{program.state==='missing'?'Sin programa documental del período.':program.state==='conflict'?'Hay versiones o referencias incompatibles; no se selecciona una automáticamente.':'No se pudo consultar el programa.'}</p></section>;
  const primary=program.lines.filter(line=>line.type===(mode==='transport'?'transport':mode==='drilling'?'radial_drilling':'mine_total'));
  const details=mode==='drilling'?program.lines.filter(line=>['radial_drilling','service','development'].includes(line.type)):mode==='mines'?program.lines.filter(line=>['preparation','chamber','development','service'].includes(line.type)):primary;
  const radial=mode==='drilling'&&primary.length&&primary.every(l=>l.drillingM!==null)?primary.reduce((s,l)=>s+(l.drillingM??0),0):null;
  return <section className="min-w-0 space-y-3 border-t py-4" aria-label="Programa mensual documentado">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold">Programa · {date(program.start)}</h3><span className="text-xs font-medium text-muted-foreground">{program.state==='received'?'Recibido · pendiente de validación':'Aprobado'}</span></div>
    <p className="text-xs text-muted-foreground">Plan independiente del cierre histórico. No representa ejecución ni autoriza trabajos.</p>
    {mode==='drilling'?<dl className="grid grid-cols-2 gap-3 border-y py-3 sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">Perforación de avance informada</dt><dd className="mt-1 font-semibold tabular-nums">{fmt(program.drillingM,'m')}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Perforación radial (suma)</dt><dd className="mt-1 font-semibold tabular-nums">{fmt(radial,'m')}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Avance programado</dt><dd className="mt-1 font-semibold tabular-nums">{fmt(program.advanceM,'m')}</dd></div>
    </dl>:<dl className="divide-y">{primary.length===0?<div className="py-2 text-sm text-muted-foreground">Sin partidas de este tipo en el programa.</div>:null}{primary.map(row=><div key={row.id} className="flex justify-between gap-3 py-2 text-sm"><dt>{row.mine??'Sin mina'}</dt><dd className="text-right font-semibold tabular-nums">{quantity(row)}</dd></div>)}</dl>}
    {mode==='transport'?<p className="text-xs text-muted-foreground">Días de transporte programados: {fmt(program.transportDays)}. No se contabilizan como viajes realizados.</p>:null}
    {showDetails&&details.length?<details className="border-t"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Ver {mode==='drilling'?'radial, desarrollo y servicios':'partidas del programa'} ({details.length})</summary><ul className="divide-y">{details.map(row=><li key={row.id} className="grid gap-1 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto]"><div className="min-w-0"><p className="font-medium break-words">{[row.mine,row.sector,row.level,row.section].filter(Boolean).join(' · ')||labels[row.type]}</p><p className="text-xs text-muted-foreground">{labels[row.type]??row.type} · {row.sourcePage?'p. '+row.sourcePage:'Página no identificada'}</p>{row.sourceReference?<p className="mt-1 break-words text-xs text-muted-foreground">{row.sourceReference}</p>:null}</div><p className="font-medium tabular-nums sm:text-right">{quantity(row)}</p></li>)}</ul></details>:null}
    <p className="break-words text-xs text-muted-foreground">{program.source??'Sin documento'}{program.approvedByAsReported?' · Aprobador consignado: '+program.approvedByAsReported:''}</p>
  </section>;
}
