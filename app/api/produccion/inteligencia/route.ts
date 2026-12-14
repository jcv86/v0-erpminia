export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { readDocumentedProgram } from '@/lib/production/documented-program';
import { compareReportedExtraction, extractionMonthEnd } from '@/lib/production/engineering-plan-period.mjs';

const norm=(value:string|null|undefined)=>(value||'').trim().toLocaleLowerCase('es-CL').replace(/\s+/g,' ');
const entityKey=(value:string|null|undefined)=>norm(value).replace(/^mina\s+/,'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'');
const num=(value:unknown)=>Number(value||0);
const daysBetween=(later:string|null,earlier:string|null)=>later&&earlier?Math.max(0,Math.round((new Date(`${later}T12:00:00Z`).getTime()-new Date(`${earlier}T12:00:00Z`).getTime())/86400000)):null;
const chileToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

type Attention='alert'|'watch'|'ok'|'no_comparison';

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized) return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok) return context.response;

  const [latestMovement,latestPlant,mines,sectors,plan,planLines,drillingSummary,latestStatsDoc,receivedProgram]=await Promise.all([
    context.supabase.from('production_material_movements').select('movement_date').eq('organization_id',context.organizationId).eq('normalization_status','approved').order('movement_date',{ascending:false}).limit(1).maybeSingle(),
    context.supabase.from('production_metallurgy_deterministic_v2').select('operation_date').eq('organization_id',context.organizationId).order('operation_date',{ascending:false}).limit(1).maybeSingle(),
    context.supabase.from('production_mine_sources').select('id,code,name,normalized_name,status').eq('organization_id',context.organizationId).order('name'),
    context.supabase.from('production_mine_sectors').select('id,mine_source_id,name,normalized_name,status').eq('organization_id',context.organizationId).order('name'),
    context.supabase.from('production_monthly_plans').select('id,plan_code,period_start,period_end,status,total_mineral_to_plant_tons,target_cu_grade_pct,planned_drilling_m,planned_advance_m').eq('organization_id',context.organizationId).in('status',['active','approved']).order('period_start',{ascending:false}).limit(12),
    context.supabase.from('production_monthly_plan_lines').select('id,plan_id,line_type,mine_source_id,mine_name_raw,sector_raw,level_raw,section_raw,planned_tons,planned_grade_pct,planned_advance_m,planned_drilling_m,priority,source_reference').eq('organization_id',context.organizationId).order('priority'),
    context.supabase.from('production_drilling_operational_summary_v1').select('min_date,max_date,report_rows,drilled_meters,holes,rigs,operators').eq('organization_id',context.organizationId).maybeSingle(),
    context.supabase.from('production_source_documents').select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id',context.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx').not('period_end','is',null).lte('period_end',chileToday())
      .order('period_end',{ascending:false}).limit(2),
    readDocumentedProgram(context),
  ]);
  const baseError=latestMovement.error||latestPlant.error||mines.error||sectors.error||plan.error||planLines.error||drillingSummary.error||latestStatsDoc.error;
  if(baseError) return NextResponse.json({error:baseError.message},{status:500});

  const plantThrough=latestPlant.data?.operation_date||null;
  const transportThrough=latestMovement.data?.movement_date||null;
  const statsDocs=latestStatsDoc.data??[];
  const statsConflict=statsDocs.length>1&&statsDocs[0].period_end===statsDocs[1].period_end;
  const statsDoc=statsConflict?null:statsDocs[0]??null;
  const statsThrough=statsDoc?.period_end||null;
  const dataThrough=[plantThrough,transportThrough,statsThrough].filter((v):v is string=>Boolean(v)).sort().at(-1)||null;
  const taggedPlans=plan.data||[];
  const latestTaggedPlan=taggedPlans[0]||null;
  if(!dataThrough) return NextResponse.json({receivedProgram,sectorReported:[],statsConflict,periodStart:null,mineSourceCutoff:null,sourceCoverage:{transportPlanFraction:0,elapsedTransportDays:0,totalPlanDays:0,policy:'Sin corte operacional comparable.'},attention:{alert:0,watch:0,ok:0,noComparison:0},semantics:{transport:'Sin corte',plan:'Sin comparación',drilling:'Sin corte',plant:'Sin corte'},dataThrough:null,transportThrough:null,plantThrough:null,plan:null,planBaseline:{status:'no_current_plan',latestTaggedPlan:latestTaggedPlan?{planCode:latestTaggedPlan.plan_code,periodStart:latestTaggedPlan.period_start,periodEnd:latestTaggedPlan.period_end,status:latestTaggedPlan.status}:null},mines:[],sectors:[],plantContext:null,drillingFreshness:drillingSummary.data||null});
  const matchingPlans=taggedPlans.filter(p=>p.period_start<=dataThrough&&p.period_end>=dataThrough);
  const uniqueTaggedPlan=matchingPlans.length===1?matchingPlans[0]:null;
  const documentedProgram=uniqueTaggedPlan?await readDocumentedProgram(context,dataThrough):null;
  const activePlan=uniqueTaggedPlan&&documentedProgram?.state==='approved'&&documentedProgram.code===uniqueTaggedPlan.plan_code&&documentedProgram.start===uniqueTaggedPlan.period_start&&documentedProgram.end===uniqueTaggedPlan.period_end&&typeof documentedProgram.source==='string'&&documentedProgram.source.trim().length>0?uniqueTaggedPlan:null;

  const planStart=activePlan?.period_start||`${dataThrough.slice(0,7)}-01`;
  const planEnd=activePlan?.period_end||dataThrough;
  const planStartDate=new Date(`${planStart}T12:00:00Z`);
  const planEndDate=new Date(`${planEnd}T12:00:00Z`);
  const totalPlanDays=Math.max(1,Math.round((planEndDate.getTime()-planStartDate.getTime())/86400000)+1);
  const cutoffDate=new Date(`${transportThrough||dataThrough}T12:00:00Z`);
  const elapsedTransportDays=Math.max(1,Math.min(totalPlanDays,Math.round((cutoffDate.getTime()-planStartDate.getTime())/86400000)+1));
  const transportPlanFraction=elapsedTransportDays/totalPlanDays;

  const sourceStatsQuery=statsDoc
    ? context.supabase.from('production_source_normalized_records')
        .select('record_type,entity_label,source_sheet,source_row,normalized_values')
        .eq('organization_id',context.organizationId)
        .eq('source_file',statsDoc.source_file)
        .eq('source_file_sha256',statsDoc.source_file_sha256)
        .eq('semantic_status','source_reported')
        .in('record_type',[
          'extraction_actual_peumo','extraction_actual_don_jaime',
          'extraction_plan_peumo','extraction_plan_don_jaime',
          'extraction_month_plan_peumo','extraction_month_plan_don_jaime',
          'sector_monthly_actual_plan_source',
        ])
    : Promise.resolve({data:[],error:null});
  const [movements,metallurgy,drilling,drillingLineage,sourceStats]=await Promise.all([
    context.supabase.from('production_material_movements').select('movement_date,mine_source_id,mine_sector_id,mine_name_raw,sector_name_raw,normalized_metric_tons,normalization_status').eq('organization_id',context.organizationId).eq('normalization_status','approved').gte('movement_date',planStart).lte('movement_date',transportThrough||dataThrough),
    context.supabase.from('production_metallurgy_deterministic_v2').select('operation_date,treated_metric_tons,head_grade,recovery_reported,recovery_by_grades_pct,metallurgy_state').eq('organization_id',context.organizationId).gte('operation_date',planStart).lte('operation_date',plantThrough||dataThrough),
    context.supabase.from('production_drilling_source_reports').select('operation_date,drilled_meters,hole_code_raw,canonical_mine_source_id,canonical_mine_sector_id,canonical_drill_hole_id,reconciliation_status').eq('organization_id',context.organizationId),
    context.supabase.from('production_drilling_reconciliation_v1').select('lineage_state').eq('organization_id',context.organizationId),
    sourceStatsQuery,
  ]);
  const err=movements.error||metallurgy.error||drilling.error||drillingLineage.error||sourceStats.error;
  if(err) return NextResponse.json({error:err.message},{status:500});

  const mineById=new Map((mines.data||[]).map(m=>[m.id,m]));
  const sectorById=new Map((sectors.data||[]).map(s=>[s.id,s]));
  const activeLines=activePlan?(planLines.data||[]).filter(l=>l.plan_id===activePlan.id):[];

  const mineAgg=new Map<string,any>();
  const ensureMine=(mineId:string|null,mineName:string)=>{
    const key=mineId||norm(mineName)||'sin-mina';
    if(!mineAgg.has(key)) mineAgg.set(key,{key,mineId,mineName:mineName||'Sin mina',actualTons:0,movements:0,plannedTons:null,expectedTonsToCutoff:null,plannedGradePct:null,sourceUnit:'t',comparable:false,observedVsExpectedPct:null as number|null,attention:'no_comparison' as Attention});
    return mineAgg.get(key);
  };

  for(const row of movements.data||[]){
    const mine=row.mine_source_id?mineById.get(row.mine_source_id):null;
    const item=ensureMine(row.mine_source_id,mine?.name||row.mine_name_raw||'');
    item.actualTons+=num(row.normalized_metric_tons);
    item.movements+=1;
  }

  // Without canonical extraction statistics, transport remains historical context.
  // The documented monthly program is displayed separately; do not blend its totals into transport.

  const sourceMetric=(recordType:string,role:string)=>{
    const matches=(sourceStats.data||[]).filter(row=>row.record_type===recordType);
    if(matches.length!==1)return null;
    const v=(matches[0].normalized_values||{}) as Record<string,unknown>;
    if(v.cutoff!==statsThrough||v.unit!=='t'||v.role!==role||typeof v.value!=='number'||!Number.isFinite(v.value)||v.value<0)return null;
    return {amount:v.value,unit:typeof v.reported_unit==='string'&&v.reported_unit.trim()?v.reported_unit:null};
  };
  if(statsThrough){
    // No historical transport or calendar prorating can fill a missing statistic.
    mineAgg.clear();
    const byName=new Map((mines.data||[]).map(m=>[norm(m.name),m]));
    for(const source of [
      {name:'Mina Peumo',actual:'extraction_actual_peumo',toCutoff:'extraction_plan_peumo',month:'extraction_month_plan_peumo'},
      {name:'Mina Don Jaime',actual:'extraction_actual_don_jaime',toCutoff:'extraction_plan_don_jaime',month:'extraction_month_plan_don_jaime'},
    ]){
      const mine=byName.get(norm(source.name));
      const item=ensureMine(mine?.id||null,mine?.name||source.name);
      const actual=sourceMetric(source.actual,'actual');
      const expected=sourceMetric(source.toCutoff,'plan');
      const month=sourceMetric(source.month,'month_plan');
      item.actualTons=actual?.amount??null;
      item.expectedTonsToCutoff=expected?.amount??null;
      item.plannedTons=month?.amount??null;
      item.movements=0;
      item.sourceUnit=actual?.unit??null;
      item.expectedUnit=expected?.unit??null;
      item.monthUnit=month?.unit??null;
      item.comparable=Boolean(actual?.unit&&actual.unit===expected?.unit);
      item.plannedGradePct=null;
    }
  }

  const mineRows=[...mineAgg.values()].map(item=>{
    const comparison=compareReportedExtraction(statsThrough&&item.actualTons!==null?{amount:item.actualTons,unit:item.sourceUnit}:null,statsThrough&&item.expectedTonsToCutoff!==null?{amount:item.expectedTonsToCutoff,unit:item.expectedUnit??null}:null,statsThrough&&item.plannedTons!==null?{amount:item.plannedTons,unit:item.monthUnit??null}:null,{start:statsDoc?.period_start??null,end:extractionMonthEnd(statsThrough),cutoff:statsThrough});
    const pace=comparison.compliance;
    const attention:Attention=pace===null?'no_comparison':pace<70?'alert':pace<90?'watch':'ok';
    return {...item,observedVsExpectedPct:pace,gapTons:comparison.gap,monthProgress:comparison.monthProgress,remaining:comparison.remaining,projection:comparison.projection,attention};
  }).sort((a,b)=>{
    const rank=(v:Attention)=>v==='alert'?0:v==='watch'?1:v==='ok'?2:3;
    return rank(a.attention)-rank(b.attention)||(b.plannedTons??0)-(a.plannedTons??0)||(b.actualTons??0)-(a.actualTons??0);
  });

  const sectorAgg=new Map<string,any>();
  const ensureSector=(mineId:string|null,sectorId:string|null,mineName:string,sectorName:string)=>{
    const key=`${mineId||norm(mineName)}::${sectorId||norm(sectorName)}`;
    if(!sectorAgg.has(key)) sectorAgg.set(key,{key,mineId,sectorId,mineName:mineName||'Sin mina',sectorName:sectorName||'Sin sector',actualTons:0,movements:0,drillingMetersHistorical:0,drillingReportsHistorical:0,drillingHoles:new Set<string>(),drillingCanonicalSectorReports:0,plannedAdvanceM:0,plannedDrillingM:0});
    return sectorAgg.get(key);
  };

  for(const row of movements.data||[]){
    const mine=row.mine_source_id?mineById.get(row.mine_source_id):null;
    const sector=row.mine_sector_id?sectorById.get(row.mine_sector_id):null;
    const item=ensureSector(row.mine_source_id,row.mine_sector_id,mine?.name||row.mine_name_raw||'',sector?.name||row.sector_name_raw||'');
    item.actualTons+=num(row.normalized_metric_tons);
    item.movements+=1;
  }

  for(const line of activeLines.filter(l=>l.line_type==='development'||l.line_type==='radial_drilling')){
    const mine=line.mine_source_id?mineById.get(line.mine_source_id):null;
    const sector=(sectors.data||[]).find(s=>s.mine_source_id===line.mine_source_id&&entityKey(s.normalized_name||s.name)===entityKey(line.sector_raw));
    const item=ensureSector(line.mine_source_id,sector?.id||null,mine?.name||line.mine_name_raw||'',sector?.name||line.sector_raw||line.section_raw||'');
    item.plannedAdvanceM+=num(line.planned_advance_m);
    item.plannedDrillingM+=num(line.planned_drilling_m);
  }

  for(const row of drilling.data||[]){
    if(!row.canonical_mine_source_id||!row.canonical_mine_sector_id||!row.canonical_drill_hole_id) continue;
    const mine=mineById.get(row.canonical_mine_source_id);
    const sector=sectorById.get(row.canonical_mine_sector_id);
    if(!mine||!sector||sector.mine_source_id!==row.canonical_mine_source_id) continue;
    const target=ensureSector(row.canonical_mine_source_id,row.canonical_mine_sector_id,mine.name,sector.name);
    target.drillingMetersHistorical+=num(row.drilled_meters);
    target.drillingReportsHistorical+=1;
    if(row.hole_code_raw) target.drillingHoles.add(row.hole_code_raw);
    target.drillingCanonicalSectorReports+=1;
  }

  const sectorRows=[...sectorAgg.values()].map(x=>({...x,drillingHoles:x.drillingHoles.size,drillingReconciliationPct:x.drillingReportsHistorical>0?(x.drillingCanonicalSectorReports/x.drillingReportsHistorical)*100:null})).sort((a,b)=>b.actualTons-a.actualTons||b.drillingMetersHistorical-a.drillingMetersHistorical);

  const met=metallurgy.data||[];
  const treatedTons=met.reduce((s,r)=>s+num(r.treated_metric_tons),0);
  const weighted=(field:'head_grade'|'recovery')=>{
    const rows=met.map(r=>({tons:num(r.treated_metric_tons),value:field==='head_grade'?r.head_grade:(r.recovery_reported??r.recovery_by_grades_pct)})).filter(r=>r.tons>0&&r.value!==null&&r.value!==undefined&&Number.isFinite(Number(r.value)));
    const w=rows.reduce((s,r)=>s+r.tons,0);
    return w?rows.reduce((s,r)=>s+Number(r.value)*r.tons,0)/w:null;
  };
  const assayed=met.filter(r=>r.metallurgy_state==='assayed').length;
  const lineageCounts=(drillingLineage.data||[]).reduce<Record<string,number>>((acc,row)=>{const key=row.lineage_state||'unknown';acc[key]=(acc[key]||0)+1;return acc;},{});
  const attentionCounts=mineRows.reduce<Record<string,number>>((acc,row)=>{acc[row.attention]=(acc[row.attention]||0)+1;return acc;},{});

  const sectorReported=(sourceStats.data||[]).filter(row=>row.record_type==='sector_monthly_actual_plan_source').flatMap(row=>{
    const v=(row.normalized_values||{}) as Record<string,unknown>;
    if(v.cutoff!==statsThrough||v.unit!=='t'||v.role!=='source_sector_breakdown'||!row.entity_label||typeof v.mine!=='string')return [];
    const finite=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:null;
    const actual=finite(v.actual_to_cutoff_t),expected=finite(v.plan_to_cutoff_t),target=finite(v.monthly_plan_t);
    const unit=typeof v.reported_unit==='string'?v.reported_unit:'t (base sin confirmar)';
    const comparison=compareReportedExtraction(actual===null?null:{amount:actual,unit},expected===null?null:{amount:expected,unit},target===null?null:{amount:target,unit});
    return [{key:row.source_sheet+':'+row.source_row,mine:v.mine,sector:row.entity_label,section:typeof v.section==='string'?v.section:null,
      actual,expected,target,gap:comparison.gap,compliance:comparison.compliance,
      sheet:row.source_sheet,row:row.source_row,source:statsDoc?.source_file??null,unit}];
  });
  const asOfToday=chileToday();
  return NextResponse.json({
    receivedProgram,sectorReported,statsConflict,periodStart:planStart,dataThrough,plantThrough,transportThrough,mineSourceCutoff:statsThrough,plan:activePlan,planBaseline:{status:activePlan?'current':'no_current_plan',latestTaggedPlan:latestTaggedPlan?{planCode:latestTaggedPlan.plan_code,periodStart:latestTaggedPlan.period_start,periodEnd:latestTaggedPlan.period_end,status:latestTaggedPlan.status}:null},freshness:{asOf:asOfToday,operationalCutoff:dataThrough,extraction:{through:statsThrough,lagDays:daysBetween(dataThrough,statsThrough),ageDays:daysBetween(asOfToday,statsThrough)},transport:{through:transportThrough,lagDays:daysBetween(dataThrough,transportThrough),ageDays:daysBetween(asOfToday,transportThrough)},plant:{through:plantThrough,lagDays:daysBetween(dataThrough,plantThrough),ageDays:daysBetween(asOfToday,plantThrough)}},mines:mineRows,sectors:sectorRows,
    sourceCoverage:{transportPlanFraction,elapsedTransportDays,totalPlanDays,policy:statsThrough
      ? 'El ritmo por mina prioriza la estadística canónica de extracción al corte. TM detallado permanece como trazabilidad histórica y no reemplaza el acumulado canónico más reciente.'
      : statsConflict?'Estadísticas del mismo corte en conflicto; no se calcula cumplimiento.':'El transporte detallado permanece como contexto. Sin una estadística de extracción comparable no se calcula cumplimiento ni se prorratea el plan mensual.'},
    attention:{alert:attentionCounts.alert||0,watch:attentionCounts.watch||0,ok:attentionCounts.ok||0,noComparison:attentionCounts.no_comparison||0},
    plantContext:{scope:'global_plant_only',treatedTons,avgHeadGradePct:weighted('head_grade'),avgRecoveryPct:weighted('recovery'),shifts:met.length,assayed,assayCoveragePct:met.length?(assayed/met.length)*100:0,note:'Planta permanece como contexto global: no se atribuye ley ni recuperación a una mina o sector sin linaje directo de alimentación.'},
    drillingFreshness:drillingSummary.data||null,
    drillingReconciliation:{totalReports:drillingLineage.data?.length||0,fullyReconciled:lineageCounts.fully_reconciled||0,holeOnlyReview:lineageCounts.hole_only_review||0,unresolvedOrConflict:(drillingLineage.data?.length||0)-(lineageCounts.fully_reconciled||0)-(lineageCounts.hole_only_review||0),states:lineageCounts},
    semantics:{transport:'TM detallado conserva su propio corte. Cuando existe una estadística canónica de extracción más reciente, el ritmo por mina usa ese acumulado sin inventar movimientos individuales.',plan:activePlan?'La estadística canónica aporta plan teórico al corte y plan mensual por mina. Las líneas de desarrollo/perforación usan sólo el plan cuyo período contiene el corte operacional.':'No existe un plan mensual vigente para el corte operacional. La estadística canónica puede aportar plan teórico al corte por mina, pero no se reutilizan líneas sectoriales de un plan histórico marcado active.',drilling:'Sondaje es contexto histórico acreditado por linaje; no implica disponibilidad futura.',plant:'KPI metalúrgicos globales hasta que exista trazabilidad directa por alimentación.'},
  });
}
