export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess, getUserModuleAccess } from '@/lib/api/module-access';
import { readDocumentedProgram } from '@/lib/production/documented-program';
import { compareReportedExtraction, extractionMonthEnd, currentChileDate, resolveDailyProgramDates } from '@/lib/production/engineering-plan-period.mjs';
import { isCalendarDate, reconcileStockDay, buildDailyClosureHistory } from '@/lib/production/stock-reconciliation.mjs';
import { readMinasStockSource } from '@/lib/production/minas-stock-source';
import { readMiningRestrictions } from '@/lib/production/mining-restrictions';
import { resolveMiningPlanningRole } from '@/lib/dashboard/mining-planning-home.mjs';
import { closureCaseKind, closureWorkflow, type ClosureReview, type ClosureReviewEvent } from '@/lib/production/minas-closure-review.mjs';

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const mineKey = (value: unknown) => String(value ?? '').toLocaleLowerCase('es-CL').replace(/^mina\s+/, '').trim();

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const requestedDate = request.nextUrl.searchParams.get('date');
  if (requestedDate !== null && !isCalendarDate(requestedDate)) {
    return NextResponse.json({ error: 'La fecha debe tener formato AAAA-MM-DD.' }, { status: 400 });
  }
  const [stock,mineResult]=await Promise.all([
    readMinasStockSource(context),
    context.supabase.from('production_mine_sources').select('id,name,normalized_name').eq('organization_id',context.organizationId)
      .in('normalized_name',['mina peumo','peumo','mina don jaime','don jaime']),
  ]);
  if(stock.state==='unavailable'||mineResult.error)return NextResponse.json({error:'No fue posible consultar las fuentes de Producción.'},{status:503});
  if(stock.state==='conflict')return NextResponse.json({error:'Hay planillas de stock con el mismo corte.'},{status:409});
  const stockDocument=stock.document;
  const daily=reconcileStockDay(stock.rows,stockDocument,requestedDate);
  const date = daily.date;
  const { currentDate: planDate, selectedDate: selectedProgramDate } = resolveDailyProgramDates(date, currentChileDate());
  const currentProgramPromise = readDocumentedProgram(context, planDate);
  const selectedProgramPromise = selectedProgramDate === planDate ? currentProgramPromise : readDocumentedProgram(context, selectedProgramDate);
  const plansResult = await context.supabase.from('production_monthly_plans')
    .select('id,plan_code,period_start,period_end,status,source_document_id,approved_by')
    .eq('organization_id', context.organizationId).in('status', ['approved', 'active'])
    .lte('period_start', selectedProgramDate).gte('period_end', selectedProgramDate).limit(2);
  if (plansResult.error) {
    return NextResponse.json({ error: 'No fue posible consultar el programa aprobado de las minas.' }, { status: 503 });
  }
  // Overlapping approved plans are ambiguous; never silently pick a version.
  const activePlan = plansResult.data?.length === 1 ? plansResult.data[0] : null;
  const [planLinesResult, planDocumentResult, historicalResult, statsDocumentResult, receivedProgram, selectedProgram] = await Promise.all([
    activePlan ? context.supabase.from('production_monthly_plan_lines')
      .select('mine_source_id,mine_name_raw,planned_tons,source_reference')
      .eq('organization_id', context.organizationId).eq('plan_id', activePlan.id)
      .eq('line_type', 'mine_total').limit(100) : Promise.resolve({ data: [], error: null }),
    activePlan?.source_document_id ? context.supabase.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end,canonical_role')
      .eq('organization_id', context.organizationId).eq('id', activePlan.source_document_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    date ? context.supabase.from('production_mineral_stock_daily')
      .select('stock_date,opening_tons,receipts_tons,consumption_tons,closing_tons,reported_closing_tons,balance_delta_tons,data_status,source_file_sha256,source_sheet,source_row')
      .eq('organization_id', context.organizationId).eq('mine_scope', 'PLANTA').eq('stock_date', date).limit(2)
      : Promise.resolve({ data: [], error: null }),
    date ? context.supabase.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id', context.organizationId).eq('canonical_role', 'canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx')
      .gte('period_end', date.slice(0,7) + '-01').lte('period_end',date)
      .order('period_end',{ascending:false}).limit(2)
      : Promise.resolve({data:[],error:null}),
    currentProgramPromise,
    selectedProgramPromise,
  ]);
  if (planLinesResult.error || planDocumentResult.error || historicalResult.error || (planLinesResult.data?.length ?? 0) >= 100) {
    return NextResponse.json({ error: 'No fue posible verificar los respaldos del cierre y programa.' }, { status: 503 });
  }
  const mines = daily.mines.map(mine => {
    const identities = (mineResult.data ?? []).filter(row => mineKey(row.normalized_name || row.name) === mineKey(mine.name));
    const identity = identities.length === 1 ? identities[0] : null;
    const lines = (planLinesResult.data ?? []).filter(line => line.mine_source_id
      ? Boolean(identity && line.mine_source_id === identity.id)
      : mineKey(line.mine_name_raw) === mineKey(mine.name));
    const planLine = lines.length === 1 ? lines[0] : null;
    return {
      key: mine.key, name: mine.name,
      extraction: { dailyTons: mine.dailyTons, status: mine.dailyTons === null ? 'missing' : 'source_reported', source: mine.source },
      program: activePlan && planLine && selectedProgram.state === 'approved' && selectedProgram.code === activePlan.plan_code ? {
        code: activePlan.plan_code, status: activePlan.status, approvedBy: activePlan.approved_by,
        periodStart: activePlan.period_start, periodEnd: activePlan.period_end,
        dailyTons: null, monthlyMineTons: asNumber(planLine.planned_tons),
        sourceReference: planLine.source_reference ?? null,
        source: planDocumentResult.data ? {
          file: planDocumentResult.data.source_file, sha256: planDocumentResult.data.source_file_sha256,
          periodStart: planDocumentResult.data.period_start, periodEnd: planDocumentResult.data.period_end,
        } : null, dailyScheduleAvailable: false,
      } : null,
    };
  });
  // Read the same source statistics used by Mina / Sector. Never compare a historical
  // actual to the current month's independent program, nor extrapolate a daily target.
  const statsDocs = statsDocumentResult.data ?? [];
  const statsConflict = statsDocs.length > 1 && statsDocs[0].period_end === statsDocs[1].period_end;
  const statsDocument = statsDocumentResult.error || statsConflict ? null : statsDocs[0] ?? null;
  const statsTypes = ['extraction_actual_peumo','extraction_plan_peumo','extraction_month_plan_peumo',
    'extraction_actual_don_jaime','extraction_plan_don_jaime','extraction_month_plan_don_jaime'];
  const statsRows = statsDocument ? await context.supabase.from('production_source_normalized_records')
    .select('record_type,source_sheet,source_row,normalized_values')
    .eq('organization_id',context.organizationId).eq('source_file_sha256',statsDocument.source_file_sha256)
    .eq('semantic_status','source_reported').in('record_type',statsTypes).limit(12)
    : {data:[],error:null};
  const statisticsAvailable = Boolean(statsDocument) && !statsRows.error && (statsRows.data?.length ?? 0) < 12;
  const baseHistory=buildDailyClosureHistory(stock.rows,stockDocument,daily.dates);
  const readMetric = (type: string, role: string) => {
    const matches = statisticsAvailable ? (statsRows.data ?? []).filter(row => row.record_type === type) : [];
    const row = matches.length === 1 ? matches[0] : null;
    const value = row?.normalized_values as Record<string, unknown> | null | undefined;
    const amount = asNumber(value?.value);
    return row && value?.unit === 't' && value?.role === role && value?.cutoff === statsDocument?.period_end && amount !== null && amount >= 0
      ? {amount, unit:typeof value.reported_unit==='string'?value.reported_unit:'t (base sin confirmar)', sheet:row.source_sheet, row:row.source_row} : null;
  };
  const monthlySummary = {
    status: statsConflict ? 'conflict' : statsDocumentResult.error || statsRows.error || (statsRows.data?.length ?? 0) >= 12 ? 'unavailable' : statisticsAvailable ? 'reported' : 'missing',
    cutoff: statsDocument?.period_end ?? null,
    sourceFile: statsDocument?.source_file ?? null,
    rows: mines.map(mine => {
      const actual = readMetric('extraction_actual_' + mine.key,'actual');
      const expected = readMetric('extraction_plan_' + mine.key,'plan');
      const target = readMetric('extraction_month_plan_' + mine.key,'month_plan');
      const cutoff=statsDocument?.period_end??null;
      const comparison=compareReportedExtraction(actual,expected,target,{start:statsDocument?.period_start??null,end:extractionMonthEnd(cutoff),cutoff});
      const through=cutoff??date;
      const monthDays=through?Number(through.slice(8,10)):null;
      const days=through?baseHistory.filter(day=>day.date.slice(0,7)===through.slice(0,7)&&day.date<=through):[];
      const closureDays=days.filter(day=>typeof (mine.key==='peumo'?day.peumoTons:day.donJaimeTons)==='number').length;
      return {key:mine.key,name:mine.name,actual,expected,target,...comparison,closureCoverage:{through,days:closureDays,expectedDays:monthDays}};
    }),
  };
  const matrix=await getUserModuleAccess(context.userId);
  const role=resolveMiningPlanningRole(matrix.cargoName);
  const restrictions=role&&access.user?.id===context.userId&&access.organizationId===context.organizationId&&['ED','LEC'].includes(matrix.access[MODULE_KEYS.PROD_OPERACIONES])
    ? await readMiningRestrictions(context,matrix.access,mineResult.data??[],receivedProgram,planDate) : null;
  let review:ClosureReview|null=null;
  let history=baseHistory;
  if(role){
    const response=stock.revision?await context.supabase.rpc('read_minas_closure_reviews',{p_org:context.organizationId,p_revision:stock.revision,p_date:date}):null;
    const payload=response&&!response.error?response.data as {current:ClosureReviewEvent[];history:ClosureReviewEvent[]}|null:null;
    const available=Boolean(stock.revision&&Array.isArray(payload?.current)&&Array.isArray(payload?.history));
    const current=new Map<string,ClosureReviewEvent>((available?payload!.current:[]).map(e=>[e.closure_date,e]));
    const selected=baseHistory.find(day=>day.date===date);
    const latest=date?current.get(date)??null:null;
    review={available,role,canWrite:available&&access.canWrite&&matrix.access[MODULE_KEYS.PROD_OPERACIONES]==='ED',kind:closureCaseKind(selected),state:selected?closureWorkflow(selected,latest).state:null,revision:stock.revision,latest,history:available?payload!.history:[]};
    if(available)history=baseHistory.map(day=>{
      const state=closureWorkflow(day,current.get(day.date));
      return {...day,workflowState:state.state,workflowPending:state.workflowPending};
    });
  }
  const peumo = mines[0];
  return NextResponse.json({
    mine: peumo.name, selectedDate: date, availableDates: daily.dates,
    extraction: peumo.extraction, program: peumo.program,
    reconciliation: peumo.extraction.dailyTons !== null && peumo.program?.monthlyMineTons !== null && peumo.program && date && date >= peumo.program.periodStart && date <= peumo.program.periodEnd
      ? 'daily_schedule_missing' : 'pending_evidence',
    mines, balance: daily.balance, planDate, history, monthlySummary, receivedProgram, selectedProgram, selectedProgramDate, review, restrictions,
    sourceCutoff: stockDocument?.period_end ?? null,
    historicalPlantBalance: historicalResult.data?.length === 1 ? historicalResult.data[0] : null,
    planConflict: receivedProgram.state === 'conflict',
    selectedPlanConflict: selectedProgram.state === 'conflict' || (plansResult.data?.length ?? 0) > 1,
    note: 'El balance reproduce la planilla original; transporte reportado no acredita recepción independiente. Los cambios de saldo entre semanas quedan separados del consumo. El programa del cierre corresponde al día seleccionado; Mi trabajo y restricciones conservan el programa vigente del mes actual.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
