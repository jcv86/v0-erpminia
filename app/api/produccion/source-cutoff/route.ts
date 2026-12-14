export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import { chileTodayISO } from '@/lib/production/source-age.mjs';
import {summarizeStockPeriod} from '@/lib/production/stock-reconciliation.mjs';
import {readMinasStockSource} from '@/lib/production/minas-stock-source';

// This is a partial, source-reported snapshot of mine extraction and mineral
// stock, NOT a replacement for assayed plant shifts or certified Cu-fine data.
type NormalizedRecord={record_type:string;period_start:string|null;source_sheet:string;source_row:number;
  normalized_values:Record<string,unknown>|null};
type SourceDoc={source_file:string;source_file_sha256:string;period_start:string|null;period_end:string|null};
const finite=(input:unknown):number|null=>
  typeof input==='number'&&Number.isFinite(input)?input:null;
const values=(r:NormalizedRecord|undefined):Record<string,unknown>=>
  r?.normalized_values&&typeof r.normalized_values==='object'?r.normalized_values:{};
const value=(r:NormalizedRecord|undefined):number|null=>finite(values(r).value);
export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized)return access.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  const db=ctx.supabase;
  const [statsDocs,stockSource]=await Promise.all([
    db.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id',ctx.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx')
      .not('period_end','is',null).order('period_end',{ascending:false}).limit(2),
    readMinasStockSource(ctx),
  ]);
  if(statsDocs.error||stockSource.state==='unavailable')return NextResponse.json({
    error:'No fue posible consultar los documentos de origen'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
  const duplicateCutoff=(docs:SourceDoc[])=>docs.length>1&&docs[0].period_end===docs[1].period_end;
  if(duplicateCutoff((statsDocs.data??[]) as SourceDoc[])||stockSource.state==='conflict')return NextResponse.json({error:'Hay fuentes canónicas con el mismo corte; revisar la versión antes de comparar.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
  const statsDoc=(statsDocs.data?.[0]||null) as SourceDoc|null;
  const stockDoc=stockSource.document;
  const read=async(doc:SourceDoc|null, extraction=false)=>{
    if(!doc)return {data:[] as NormalizedRecord[],error:null};
    const query=db.from('production_source_normalized_records')
      .select('record_type,period_start,source_sheet,source_row,normalized_values')
      .eq('organization_id',ctx.organizationId)
      .eq('source_file',doc.source_file).eq('source_file_sha256',doc.source_file_sha256)
      .eq('semantic_status','source_reported');
    if(extraction)query.neq('record_type','sector_monthly_actual_plan_source');
    return query.limit(101);
  };
  // Stock rows are read from the exact same snapshot/revision as the daily closure.
  // The optional total-stock observation is separate from that balance.
  const [statsResult,totalStockResult]=await Promise.all([read(statsDoc,true),stockDoc
    ? db.from('production_source_normalized_records').select('record_type,period_start,source_sheet,source_row,normalized_values')
      .eq('organization_id',ctx.organizationId).eq('source_file',stockDoc.source_file).eq('source_file_sha256',stockDoc.source_file_sha256)
      .eq('semantic_status','source_reported').eq('normalized_values->>role','snapshot_total').limit(2)
    : Promise.resolve({data:[],error:null})]);
  if(statsResult.error||totalStockResult.error||(statsResult.data?.length??0)>100)return NextResponse.json({
    error:'No fue posible verificar los registros normalizados'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
  const stats=(statsResult.data||[]) as NormalizedRecord[];
  const stock=stockSource.rows;
  const eligibleStats=stats.filter(row=>values(row).cutoff===statsDoc?.period_end);
  const statCounts=new Map<string,number>();
  for(const row of eligibleStats)statCounts.set(row.record_type,(statCounts.get(row.record_type)??0)+1);
  const stat=new Map(eligibleStats.filter(row=>statCounts.get(row.record_type)===1).map(row=>[row.record_type,row]));
  const monthPeumo=value(stat.get('extraction_actual_peumo'));
  const monthJaime=value(stat.get('extraction_actual_don_jaime'));
  const planPeumo=value(stat.get('extraction_plan_peumo'));
  const planJaime=value(stat.get('extraction_plan_don_jaime'));
  const monthPlanPeumo=value(stat.get('extraction_month_plan_peumo'));
  const monthPlanJaime=value(stat.get('extraction_month_plan_don_jaime'));
  const monthTotal=monthPeumo===null||monthJaime===null?null:monthPeumo+monthJaime;
  const planToDate=planPeumo===null||planJaime===null?null:planPeumo+planJaime;
  const monthPlan=monthPlanPeumo===null||monthPlanJaime===null?null:monthPlanPeumo+monthPlanJaime;
  const forecastEndMonth=value(stat.get('forecast_end_month_reported'));
  const fineExtracted=value(stat.get('fine_extracted_reported'));

  const summary=summarizeStockPeriod(stock,stockDoc);
  const daily=[...summary.daily].reverse().map(row=>({
    date:row.date,peumoTons:row.peumoTons,donJaimeTons:row.donJaimeTons,transportedTons:row.transportedTons,
    stockConsumptionDeltaTons:row.consumptionTons===null?null:-row.consumptionTons,
    plantStockTons:row.plantStockTons,adjustmentTons:row.adjustmentTons,status:row.status,
  }));
  const totalSnapshots=((totalStockResult.data??[]) as NormalizedRecord[]).filter(r=>values(r).cutoff===stockDoc?.period_end&&values(r).role==='snapshot_total');
  const totalMineralStockTons=totalSnapshots.length===1?value(totalSnapshots[0]):null;
  const endDay=summary.end?new Date(summary.end+'T12:00:00Z'):null;
  const weekStart=endDay?new Date(endDay.getTime()-((endDay.getUTCDay()+6)%7)*86400000).toISOString().slice(0,10):null;
  const weekRows=summary.daily.filter(row=>weekStart&&row.date>=weekStart);
  const transportedWeekTons=weekRows.length&&weekRows.every(row=>row.transportedTons!==null)?weekRows.reduce((s,row)=>s+(row.transportedTons??0),0):null;
  const snapshot={
    asOfChileDate:chileTodayISO(),
    stats:{
      cutoff:statsDoc?.period_end||null,source:statsDoc?.source_file||null,
      periodStart:stats.find(r=>r.record_type==='extraction_actual_peumo')?.period_start||null,
      peumoExtractedTons:monthPeumo,donJaimeExtractedTons:monthJaime,
      totalExtractedTons:monthTotal,plannedToDateTons:planToDate,plannedMonthTons:monthPlan,
      forecastEndMonthTons:forecastEndMonth,fineExtractedTons:fineExtracted,
    },
    stock:{
      cutoff:stockDoc?.period_end||null,source:stockDoc?.source_file||null,
      plantStockTons:summary.closingTons,
      totalMineralStockTons,transportedWeekTons,
      daily,summary,closureRevision:stockSource.revision,
    },
    coverage:'partial_source_reported',
    note:'Extracción minera y stock informados; no equivalen a tratamiento real, ley, recuperación ni turnos ensayados.',
  };
  return NextResponse.json(snapshot,{headers:{'Cache-Control':'private, no-store'}});
}
