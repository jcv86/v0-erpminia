import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';

export type ProgramLine = {
  id:string; type:string; mine:string|null; sector:string|null; level:string|null; section:string|null;
  tons:number|null; tonsUnit:'TMH'|'TMS'|'TMS estéril'|null; grade:number|null; advanceM:number|null;
  drillingM:number|null; tripsPerDay:number|null; sourcePage:number|null; sourceReference:string|null;
};
export type DocumentedProgram = {
  state:'received'|'approved'|'missing'|'conflict'|'unavailable'; code:string|null; start:string|null; end:string|null;
  source:string|null; approvedByAsReported:string|null; transportDays:number|null; drillingM:number|null;
  advanceM:number|null; lines:ProgramLine[];
};
export const finiteNumber=(value:unknown):number|null=>{
  if(typeof value!=='number' && (typeof value!=='string'||!value.trim()))return null;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:null;
};
const unit=(reference:string|null):ProgramLine['tonsUnit']=>{
  if(!reference)return null;
  if(/est[eé]ril\s+TMS|TMS\s+est[eé]ril/i.test(reference))return 'TMS estéril';
  if(/\bTMH\b/i.test(reference))return 'TMH';
  if(/\bTMS\b/i.test(reference))return 'TMS';
  return null;
};
const empty=(state:DocumentedProgram['state']):DocumentedProgram=>({state,code:null,start:null,end:null,source:null,approvedByAsReported:null,transportDays:null,drillingM:null,advanceM:null,lines:[]});

// A delivered plan is visible as evidence even before operational approval.
// Never use a draft or an expired plan as the actual comparison baseline.
export async function readDocumentedProgram(ctx:OrganizationSuccessContext,date=currentChileDate()):Promise<DocumentedProgram>{
  const db=ctx.supabase,org=ctx.organizationId;
  const plans=await db.from('production_monthly_plans')
    .select('id,plan_code,period_start,period_end,status,source_document_id,approved_by,transport_days,planned_drilling_m,planned_advance_m')
    .eq('organization_id',org).in('status',['draft','approved','active'])
    .lte('period_start',date).gte('period_end',date).limit(2);
  if(plans.error)return empty('unavailable');
  if((plans.data?.length??0)>1)return empty('conflict');
  const plan=plans.data?.[0];
  if(!plan||!plan.source_document_id)return empty('missing');
  const [source,lines]=await Promise.all([
    db.from('production_source_documents').select('source_file,source_kind,canonical_role,period_start,period_end')
      .eq('organization_id',org).eq('id',plan.source_document_id).maybeSingle(),
    db.from('production_monthly_plan_lines')
      .select('id,line_type,mine_name_raw,sector_raw,level_raw,section_raw,planned_tons,planned_grade_pct,planned_advance_m,planned_drilling_m,planned_trips_per_day,source_page,source_reference')
      .eq('organization_id',org).eq('plan_id',plan.id).order('source_page').order('id').limit(501),
  ]);
  if(source.error||lines.error||(lines.data?.length??0)>500)return empty('unavailable');
  if(!source.data||source.data.source_kind!=='plan'||source.data.canonical_role!=='plan_only'||source.data.period_start!==plan.period_start||source.data.period_end!==plan.period_end)return empty('conflict');
  return {state:plan.status==='draft'?'received':'approved',code:plan.plan_code,start:plan.period_start,end:plan.period_end,
    source:source.data.source_file,approvedByAsReported:plan.approved_by,transportDays:finiteNumber(plan.transport_days),
    drillingM:finiteNumber(plan.planned_drilling_m),advanceM:finiteNumber(plan.planned_advance_m),
    lines:(lines.data??[]).map(line=>({id:line.id,type:line.line_type,mine:line.mine_name_raw,sector:line.sector_raw,level:line.level_raw,section:line.section_raw,
      tons:finiteNumber(line.planned_tons),tonsUnit:unit(line.source_reference),grade:finiteNumber(line.planned_grade_pct),
      advanceM:finiteNumber(line.planned_advance_m),drillingM:finiteNumber(line.planned_drilling_m),tripsPerDay:finiteNumber(line.planned_trips_per_day),
      sourcePage:line.source_page,sourceReference:line.source_reference}))};
}
