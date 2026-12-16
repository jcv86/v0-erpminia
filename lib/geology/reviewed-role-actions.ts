type SupabaseLike = { from: (table: string) => any };

type ReviewedTask = {
  organization_id:string;
  cargo_id:string;
  cargo_name:string;
  task_key:string;
  domain:string;
  severity:'critical'|'warning'|'info';
  priority_score:number;
  title:string;
  evidence_summary:string|null;
  status:string;
  responsibility:'owner'|'support'|'escalation';
  role_action:string|null;
  occurred_at:string|null;
  due_at:string|null;
  escalation_at:string|null;
  age_hours:number|null;
  urgency_state:string;
};

const norm=(value:string|null|undefined)=>(value||'').trim().toLocaleUpperCase('es-CL').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const daysBetween=(later:string|null,earlier:string|null)=>later&&earlier?Math.max(0,Math.round((new Date(`${later}T12:00:00Z`).getTime()-new Date(`${earlier}T12:00:00Z`).getTime())/86400000)):null;
const planningCargos=new Set(['JEFE ING. PLA MINA','ASISTENTE INGENIERIA Y PLANIFICACION MINAS']);
const relevantCargos=new Set([...planningCargos,'JEFE MINA DON JAIME','JEFE MINA PEUMO']);
const chileToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

function baseTask(args:{
  organizationId:string; cargoId:string; cargoName:string; key:string; severity:ReviewedTask['severity']; priority:number;
  title:string; evidence:string; action:string; occurredAt:string|null; domain?:string;
}):ReviewedTask{
  return {
    organization_id:args.organizationId,
    cargo_id:args.cargoId,
    cargo_name:args.cargoName,
    task_key:args.key,
    domain:args.domain||'drilling',
    severity:args.severity,
    priority_score:args.priority,
    title:args.title,
    evidence_summary:args.evidence,
    status:'proposed',
    responsibility:'owner',
    role_action:args.action,
    occurred_at:args.occurredAt,
    due_at:null,
    escalation_at:null,
    age_hours:null,
    urgency_state:'pending',
  };
}

export async function loadGeologyReviewedRoleTasks({
  supabase,organizationId,cargoId,cargoName,
}:{
  supabase:SupabaseLike;organizationId:string;cargoId:string;cargoName:string|null;
}):Promise<ReviewedTask[]>{
  const cargo=norm(cargoName);
  if(!relevantCargos.has(cargo)) return [];

  const [movement,plant,stats,plans]=await Promise.all([
    supabase.from('production_material_movements').select('movement_date').eq('organization_id',organizationId).eq('normalization_status','approved').order('movement_date',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('production_metallurgy_deterministic_v2').select('operation_date').eq('organization_id',organizationId).order('operation_date',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('production_source_documents').select('source_file,source_file_sha256,period_end').eq('organization_id',organizationId).eq('canonical_role','canonical').ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx').order('period_end',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('production_monthly_plans').select('id,plan_code,period_start,period_end,status').eq('organization_id',organizationId).eq('status','active').order('period_start',{ascending:false}).limit(12),
  ]);
  const error=movement.error||plant.error||stats.error||plans.error;
  if(error) throw error;

  const transportThrough=movement.data?.movement_date||null;
  const plantThrough=plant.data?.operation_date||null;
  const statsThrough=stats.data?.period_end||null;
  const dataThrough=[transportThrough,plantThrough,statsThrough].filter(Boolean).sort().at(-1)||null;
  const today=chileToday();
  const extractionLag=daysBetween(today,statsThrough);
  const activePlan=(plans.data||[]).find((p:any)=>p.period_start<=today&&p.period_end>=today)||null;
  const latestTaggedPlan=plans.data?.[0]||null;
  const tasks:ReviewedTask[]=[];

  if(planningCargos.has(cargo)){
    if(!statsThrough||extractionLag===null||extractionLag>7){
      tasks.push(baseTask({
        organizationId,cargoId,cargoName:cargoName||cargo,key:'geology:source_freshness:extraction',
        severity:'warning',priority:95,title:'Actualizar estadística canónica de extracción',
        evidence:`Corte operacional ${dataThrough||'N/D'}; estadística de extracción ${statsThrough||'sin fuente canónica'}${extractionLag===null?'':`; atraso ${extractionLag} días`}.`,
        action:'Cargar o validar la última estadística de producción entregada por La Patagua antes de usar desviaciones por mina como decisión operacional.',
        occurredAt:statsThrough,domain:'drilling',
      }));
    }
    if(!activePlan){
      tasks.push(baseTask({
        organizationId,cargoId,cargoName:cargoName||cargo,key:'geology:current_plan:missing',
        severity:'warning',priority:90,title:'Validar plan minero vigente para el corte operacional',
        evidence:`Fecha de control ${today}. ${latestTaggedPlan?`Último plan marcado active: ${latestTaggedPlan.plan_code}, ${latestTaggedPlan.period_start} a ${latestTaggedPlan.period_end}.`:'No existe plan mensual activo en la fuente canónica.'}`,
        action:'Cargar o validar un plan de La Patagua cuyo período contenga el corte operacional. No reutilizar un plan histórico como vigente.',
        occurredAt:today,domain:'drilling',
      }));
    }

    const immediate=await supabase.from('production_geology_immediate_tasks_2026_v1')
      .select('drill_hole_id,hole_code,task_priority,task_category,task_title,recommended_action,evidence_summary,last_evidence_date,human_checkpoint,task_state,is_immediate')
      .eq('organization_id',organizationId).eq('is_immediate',true)
      .order('task_priority',{ascending:true}).order('hole_code',{ascending:true}).limit(100);
    if(immediate.error) throw immediate.error;
    for(const row of immediate.data||[]){
      const state=String(row.task_state||'').toLowerCase();
      if(['resolved','closed','completed','verified'].includes(state)) continue;
      tasks.push(baseTask({
        organizationId,cargoId,cargoName:cargoName||cargo,
        key:`geology:hole:${row.drill_hole_id}:${row.task_category||'review'}`,
        severity:Number(row.task_priority)===0?'critical':'warning',
        priority:Number(row.task_priority)===0?100:80,
        title:row.task_title||`Revisar evidencia del sondaje ${row.hole_code||''}`,
        evidence:`${row.evidence_summary||'Evidencia canónica asociada al sondaje.'}${row.human_checkpoint?` Validación humana: ${row.human_checkpoint}.`:''}`,
        action:row.recommended_action||'Revisar la evidencia canónica y registrar la decisión humana.',
        occurredAt:row.last_evidence_date||null,domain:'drilling',
      }));
    }
    return tasks;
  }

  // Mine-head deviation tasks are intentionally suppressed while extraction evidence is stale.
  if(!stats.data||extractionLag===null||extractionLag>7) return [];
  const sourceRows=await supabase.from('production_source_normalized_records')
    .select('record_type,normalized_values')
    .eq('organization_id',organizationId)
    .eq('source_file',stats.data.source_file)
    .eq('source_file_sha256',stats.data.source_file_sha256)
    .eq('semantic_status','source_reported')
    .in('record_type',[
      'extraction_actual_peumo','extraction_plan_peumo',
      'extraction_actual_don_jaime','extraction_plan_don_jaime',
    ]);
  if(sourceRows.error) throw sourceRows.error;
  const value=(type:string)=>{
    const row=(sourceRows.data||[]).find((item:any)=>item.record_type===type);
    const raw=(row?.normalized_values as Record<string,unknown>|null)?.value;
    return typeof raw==='number'&&Number.isFinite(raw)?raw:null;
  };
  const mine=cargo.includes('DON JAIME')
    ? {slug:'don-jaime',name:'Don Jaime',actual:value('extraction_actual_don_jaime'),expected:value('extraction_plan_don_jaime')}
    : {slug:'peumo',name:'Peumo',actual:value('extraction_actual_peumo'),expected:value('extraction_plan_peumo')};
  if(mine.actual===null||mine.expected===null||mine.expected<=0) return [];
  const pace=(mine.actual/mine.expected)*100;
  if(pace>=90) return [];
  tasks.push(baseTask({
    organizationId,cargoId,cargoName:cargoName||cargo,key:`geology:mine_deviation:${mine.slug}`,
    severity:pace<70?'critical':'warning',priority:pace<70?100:85,
    title:`Revisar desviación de extracción · Mina ${mine.name}`,
    evidence:`${mine.actual.toLocaleString('es-CL',{maximumFractionDigits:1})} t observadas vs ${mine.expected.toLocaleString('es-CL',{maximumFractionDigits:1})} t esperadas al corte ${statsThrough}; ritmo ${pace.toLocaleString('es-CL',{maximumFractionDigits:1})}%.`,
    action:'Revisar la desviación con la evidencia operacional de La Patagua y documentar causa o acción. No inferir una causa geológica sin respaldo.',
    occurredAt:statsThrough,domain:'drilling',
  }));
  return tasks;
}
