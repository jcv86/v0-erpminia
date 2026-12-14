import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, isAdminRole, type ModuleAccessMap } from '@/lib/api/module-access';
import { readMinasStockSource } from '@/lib/production/minas-stock-source';
import { readDocumentedProgram } from '@/lib/production/documented-program';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { canReadGanttEvidence, summarizeScopedGanttPurchases, summarizeGanttSource, summarizeGanttPlant, summarizeObservedPayables } from './gantt-live-evidence.mjs';
import { summarizeStockPeriod } from '@/lib/production/stock-reconciliation.mjs';

type SourceEvidence = { state: string; file: string|null; start: string|null; end: string|null };
type ProgramEvidence = { state: string; code: string|null; start: string|null; end: string|null; source: string|null };
type PurchaseEvidence = { state: string; total: number|null; stages: { status: string; count: number }[]; excludedUatRequests:number|null };
export type GanttLiveEvidence = {
  asOf: string;
  day: string;
  minas: { stock: SourceEvidence; statistics: SourceEvidence; program: ProgramEvidence; balance: Omit<ReturnType<typeof summarizeStockPeriod>,'daily'> | null } | null;
  compras: PurchaseEvidence | null;
  planta: ReturnType<typeof summarizeGanttPlant> | null;
  finanzas: ReturnType<typeof summarizeObservedPayables> | null;
};

const missingSource = (state: string): SourceEvidence => ({ state, file: null, start: null, end: null });

async function readMines(context: OrganizationSuccessContext, day: string): Promise<NonNullable<GanttLiveEvidence['minas']>> {
  const [stock, statistics, program] = await Promise.allSettled([
    readMinasStockSource(context),
    context.supabase.from('production_source_documents').select('source_file,period_start,period_end')
      .eq('organization_id',context.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx').not('period_end','is',null)
      .lte('period_end',day).order('period_end',{ascending:false}).limit(2),
    readDocumentedProgram(context,day),
  ]);
  const d=stock.status==='fulfilled'?stock.value.document:null;
  const source=stock.status==='fulfilled'&&stock.value.state==='available'
    ? summarizeGanttSource(d?[d]:[],null,day) : missingSource(stock.status==='fulfilled'?stock.value.state:'unavailable');
  const statistical=statistics.status==='fulfilled'
    ? summarizeGanttSource(statistics.value.data,statistics.value.error,day) : missingSource('unavailable');
  const p=program.status==='fulfilled'?program.value:null;
  let balance: NonNullable<GanttLiveEvidence['minas']>['balance']=null;
  if(stock.status==='fulfilled'&&stock.value.state==='available'&&d&&source.state==='available'&&d.period_end&&d.period_end<=day){
    const {daily: _daily, ...summary}=summarizeStockPeriod(stock.value.rows,d);
    balance=summary;
  }
  return { stock:source, statistics:statistical, balance, program:p?{state:p.state,code:p.code,start:p.start,end:p.end,source:p.source}
    : {state:'unavailable',code:null,start:null,end:null,source:null} };
}

async function readPurchases(context: OrganizationSuccessContext): Promise<PurchaseEvidence> {
  try {
    const {data,count,error}=await context.supabase.from('operational_procurement_pipeline')
      .select('intake_request_id,pipeline_status',{count:'exact'})
      .eq('organization_id',context.organizationId).order('intake_request_id').limit(501);
    if(error||!data||count!==data.length||data.length>500)return summarizeScopedGanttPurchases(null,null,true,null);
    const ids=[...new Set(data.map(row=>row.intake_request_id).filter(Boolean))];
    const scopes: {id:string;evidence_scope:string|null}[]=[];
    for(let offset=0;offset<ids.length;offset+=50){
      const result=await context.supabase.from('procurement_intake_requests')
        .select('id,evidence_scope',{count:'exact'}).eq('organization_id',context.organizationId)
        .in('id',ids.slice(offset,offset+50));
      if(result.error||!result.data||result.count!==result.data.length)return summarizeScopedGanttPurchases(null,null,true,null);
      scopes.push(...result.data);
    }
    return summarizeScopedGanttPurchases(data,count,null,scopes);
  } catch {
    return summarizeScopedGanttPurchases(null,null,true,null);
  }
}

async function readPlant(context: OrganizationSuccessContext, day: string) {
  try {
    const latest=await context.supabase.from('production_metallurgy_deterministic_v2')
      .select('operation_date').eq('organization_id',context.organizationId).lte('operation_date',day)
      .order('operation_date',{ascending:false}).limit(1).maybeSingle();
    if(latest.error)return summarizeGanttPlant(null,null,latest.error,null);
    const cutoff=latest.data?.operation_date??null;
    if(!cutoff)return summarizeGanttPlant([],0,null,null);
    const {data,count,error}=await context.supabase.from('production_metallurgy_deterministic_v2')
      .select('plant_shift_id,operation_date,metallurgy_state',{count:'exact'})
      .eq('organization_id',context.organizationId).gte('operation_date',cutoff.slice(0,7)+'-01').lte('operation_date',cutoff)
      .order('operation_date').order('plant_shift_id').limit(501);
    return summarizeGanttPlant(data,count,error,cutoff);
  } catch {
    return summarizeGanttPlant(null,null,true,null);
  }
}

async function readFinance(context: OrganizationSuccessContext) {
  try {
    // Same read-only exposure criteria as Finance / Payables. Count source
    // records, not approved MOTIL payables, payments or monetary amounts.
    const {count,error}=await context.supabase.from('laudus_purchase_invoice_payment_status_service_v1')
      .select('purchase_invoice_external_id',{count:'exact',head:true})
      .eq('organization_id',context.organizationId).eq('currency','CLP')
      .in('payment_status',['unpaid','partially_paid']).gt('outstanding_amount',0);
    return summarizeObservedPayables(count,error);
  } catch {
    return summarizeObservedPayables(null,true);
  }
}

// The Gantt reviewer capability does not grant access to source modules.
// Only the same ED/LEC (or existing admin bypass) as the operational endpoints.
export async function readGanttLiveEvidence(context: OrganizationSuccessContext, matrix: ModuleAccessMap): Promise<GanttLiveEvidence> {
  const day=currentChileDate();
  const admin=isAdminRole(context.role);
  const [minas,compras,planta,finanzas]=await Promise.all([
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.PROD_OPERACIONES]) ? readMines(context,day) : Promise.resolve(null),
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.FIN_COMPRAS]) ? readPurchases(context) : Promise.resolve(null),
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.PROD_OPERACIONES]) ? readPlant(context,day) : Promise.resolve(null),
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.FIN_FINANZAS]) ? readFinance(context) : Promise.resolve(null),
  ]);
  return {asOf:new Date().toISOString(),day,minas,compras,planta,finanzas};
}
