import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, type ModuleAccessMap } from '@/lib/api/module-access';
import type { DocumentedProgram } from '@/lib/production/documented-program';
export type RestrictionSignal = {key:string;title:string;detail:string;state:'observed'|'review'|'missing'|'restricted'|'unavailable';href:string|null};
export type MineRestriction = {key:'peumo'|'don_jaime';name:string;signals:RestrictionSignal[]};
export type MiningRestrictions = {asOf:string;periodStart:string;programState:string;mines:MineRestriction[]};

type MineIdentity={id:string;name:string;normalized_name:string|null};
type EquipmentRow={reported_date:string;canonical_asset_id:string|null;availability_classification:string;reconciliation_status:string;validation_status:string;evidence_role:string;source_id:string;source_file:string};
const readLatestEquipment=async(ctx:OrganizationSuccessContext,mine:string,from:string,to:string)=>{
 const db=ctx.supabase,org=ctx.organizationId;
 const latest=await db.from('maintenance_reported_availability_daily_v1').select('reported_date').eq('organization_id',org).eq('mine',mine).gte('reported_date',from).lte('reported_date',to).order('reported_date',{ascending:false}).limit(1).maybeSingle();
 if(latest.error)return {data:null,count:null,error:latest.error};
 if(!latest.data)return {data:[] as EquipmentRow[],count:0,error:null};
 const result=await db.from('maintenance_reported_availability_daily_v1').select('reported_date,canonical_asset_id,availability_classification,reconciliation_status,validation_status,evidence_role,source_id,source_file',{count:'exact'}).eq('organization_id',org).eq('mine',mine).eq('reported_date',latest.data.reported_date).limit(500);
 return {data:result.data as EquipmentRow[]|null,count:result.count,error:result.error};
};
const specs=[{key:'peumo',name:'Peumo'},{key:'don_jaime',name:'Don Jaime'}] as const;
const norm=(value:unknown)=>String(value??'').toLocaleLowerCase('es-CL').replace(/^mina\s+/,'').trim();
const readable=(grants:ModuleAccessMap,key:string)=>grants[key]==='ED'||grants[key]==='LEC';
const positive=(value:number|null|undefined):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const sourceLink={equipment:'/dashboard/mantenimiento/disponibilidad',drilling:'/dashboard/produccion/sondaje/produccion',survey:'/dashboard/produccion/topografia',program:'/dashboard/produccion/minas#monthly-heading'};
export async function readMiningRestrictions(ctx:OrganizationSuccessContext,grants:ModuleAccessMap,identities:MineIdentity[],program:DocumentedProgram,asOf:string):Promise<MiningRestrictions>{
 const periodStart=asOf.slice(0,7)+'-01';
 const db=ctx.supabase,org=ctx.organizationId;
 const equipmentAllowed=readable(grants,MODULE_KEYS.MANT_OPERACIONES);
 const drillingAllowed=readable(grants,MODULE_KEYS.PROD_SONDAJE_PRODUCCION);
 const surveyAllowed=readable(grants,MODULE_KEYS.PROD_TOPOGRAFIA);
 const mines=await Promise.all(specs.map(async spec=>{
  const matches=identities.filter(m=>norm(m.normalized_name||m.name)===norm(spec.name));
  const mine=matches.length===1?matches[0]:null;
  const signals:RestrictionSignal[]=[];
  const lines=program.lines.filter(l=>norm(l.mine)===norm(spec.name));
  const programCurrent=program.state==='approved'&&program.start!==null&&program.end!==null&&program.start<=asOf&&program.end>=asOf;
  signals.push({key:'program',title:'Programa del período',state:programCurrent&&lines.length?'observed':'review',detail:programCurrent&&lines.length?'Partidas del programa vigente disponibles. Verificar restricciones antes de comprometer ejecución.':program.state==='received'?'Programa recibido; requiere validación, no constituye una meta aprobada.':'No hay programa vigente inequívoco con partidas identificadas para esta mina.',href:sourceLink.program});
  const [equipment,drilling,sectors]=await Promise.all([
   equipmentAllowed?readLatestEquipment(ctx,spec.name,periodStart,asOf):Promise.resolve(null),
   drillingAllowed&&mine?db.from('production_drilling_source_reports').select('operation_date,canonical_mine_source_id,canonical_mine_sector_id,reconciliation_status',{count:'exact'}).eq('organization_id',org).eq('canonical_mine_source_id',mine.id).gte('operation_date',periodStart).lte('operation_date',asOf).order('operation_date',{ascending:false}).limit(500):Promise.resolve(null),
   drillingAllowed&&mine?db.from('production_mine_sectors').select('id,name',{count:'exact'}).eq('organization_id',org).eq('mine_source_id',mine.id).limit(300):Promise.resolve(null)
  ]);
  if(!equipmentAllowed)signals.push({key:'equipment',title:'Disponibilidad de equipos',state:'restricted',detail:'Consultar al responsable de Mantenimiento; esta jornada no tiene acceso a su fuente.',href:null});
  else if(!equipment||equipment.error||equipment.count===null||equipment.data?.length!==equipment.count)signals.push({key:'equipment',title:'Disponibilidad de equipos',state:'unavailable',detail:'No se pudo acreditar cobertura íntegra de los reportes del mes.',href:sourceLink.equipment});
  else {
   const rows=equipment.data??[];
   const latest=rows[0]?.reported_date??null;
   const snapshot=rows.filter(row=>row.reported_date===latest);
   const sourceIds=new Set(snapshot.map(row=>row.source_id));
   const unique=new Map<string,typeof snapshot>();
   for(const row of snapshot){if(row.canonical_asset_id)unique.set(row.canonical_asset_id,[...(unique.get(row.canonical_asset_id)??[]),row]);}
   const classified=[...unique.values()].filter(group=>group.length===1&&group[0].reconciliation_status==='matched'&&group[0].validation_status==='valid'&&group[0].evidence_role==='reported'&&['available','unavailable'].includes(group[0].availability_classification));
   const unavailable=classified.filter(group=>group[0].availability_classification==='unavailable').length;
   const coverage=classified.length===snapshot.length&&sourceIds.size===1;
   signals.push({key:'equipment',title:'Disponibilidad reportada',state:!latest?'missing':sourceIds.size!==1?'review':unavailable||!coverage||latest!==asOf?'review':'observed',detail:!latest?'Sin reporte del mes para esta mina.':sourceIds.size!==1?'Más de una fuente para el último día: requiere conciliación.':!classified.length?`${latest}: sin observaciones clasificables; ${snapshot.length} filas de origen pendientes de revisión.`:`${latest}: ${unavailable} equipos indisponibles reportados de ${classified.length} equipos con estado clasificado; ${snapshot.length} filas de origen. ${coverage?'Filas clasificadas.':'Cobertura parcial; revisar identidad y faltantes.'} Fuente: ${snapshot[0].source_file}. No equivale a horas de detención ni prueba impacto productivo.`,href:sourceLink.equipment});
  }
  if(!drillingAllowed)signals.push({key:'drilling',title:'Sondaje de producción',state:'restricted',detail:'Fuente no habilitada para este cargo.',href:null});
  else if(!mine)signals.push({key:'drilling',title:'Sondaje de producción',state:'review',detail:'Identidad de mina no resuelta de forma única.',href:sourceLink.drilling});
  else if(!drilling||drilling.error||drilling.count===null||drilling.data?.length!==drilling.count||!sectors||sectors.error||sectors.count===null||sectors.data?.length!==sectors.count)signals.push({key:'drilling',title:'Sondaje de producción',state:'unavailable',detail:'No se pudo acreditar cobertura íntegra de los reportes del mes.',href:sourceLink.drilling});
  else {
   const rows=drilling.data??[];
   const sectorById=new Map((sectors.data??[]).map(row=>[row.id,row.name]));
   const mapped=rows.filter(row=>row.canonical_mine_sector_id&&sectorById.has(row.canonical_mine_sector_id)&&['approved','matched'].includes(row.reconciliation_status));
   const sectorNames=[...new Set(mapped.map(row=>row.canonical_mine_sector_id?sectorById.get(row.canonical_mine_sector_id):null).filter(Boolean))];
   const latest=rows[0]?.operation_date??null;
   signals.push({key:'drilling',title:'Sondaje de producción',state:!latest?'missing':mapped.length!==rows.length||latest!==asOf?'review':'observed',detail:!latest?'Sin reportes del mes vinculados a esta mina.':`${latest}: ${mapped.length}/${rows.length} reportes vinculados a sector y conciliados (matched/approved). ${sectorNames.length?('Sectores con respaldo: '+sectorNames.slice(0,4).join(', ')+(sectorNames.length>4?' y '+(sectorNames.length-4)+' más':'')+'. '):''}Revisar registros pendientes y frescura; no acredita avance ejecutado.`,href:sourceLink.drilling});
  }
  if(!surveyAllowed)signals.push({key:'survey',title:'Avance y topografía',state:'restricted',detail:'Fuente no habilitada para este cargo.',href:null});
  else {
   const planned=lines.some(line=>positive(line.advanceM)||positive(line.drillingM));
   signals.push({key:'survey',title:'Avance y topografía',state:'missing',detail:(planned?'Hay partidas de avance o perforación en el programa. ':'')+'El contrato actual de Topografía no acredita levantamientos ni avance real canónico. Solicitar respaldo antes de estimar cumplimiento.',href:sourceLink.survey});
  }
  return {key:spec.key,name:spec.name,signals};
 }));
 return {asOf,periodStart,programState:program.state,mines};
}
