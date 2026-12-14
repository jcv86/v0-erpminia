import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';

export type MineAssistantRole = 'mine_manager' | 'workshop_lead' | 'mechanic';
export type MineAssistantSite = 'Don Jaime' | 'Peumo' | 'San Pedro';

export type MineAssistantPersona = {
  profileId: string;
  cargoId: string;
  fullName: string;
  cargoName: string;
  personId: string | null;
  mine: MineAssistantSite;
  kind: MineAssistantRole;
  focus: string;
  starters: string[];
};

function normalizeCargo(value: unknown) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function personaForCargo(cargoName: string, fullName: string) {
  const cargo = normalizeCargo(cargoName);
  if (cargo === 'jefe mina peumo') return {
    fullName, cargoName, mine: 'Peumo' as const, kind: 'mine_manager' as const,
    focus: 'Producción, plan versus evidencias, continuidad operacional, activos, seguridad y coordinación de mantenimiento.',
    starters: ['¿Qué está pasando en mi mina y qué requiere mi atención?', 'Genera el informe semanal de mi mina con fuentes y pendientes.', '¿Cuál es el plan disponible y qué datos faltan para evaluar el avance?'],
  };
  if (cargo === 'jefe mina don jaime') return {
    fullName, cargoName, mine: 'Don Jaime' as const, kind: 'mine_manager' as const,
    focus: 'Producción minera, restricciones operacionales, seguridad, disponibilidad, coordinación de mantenimiento y prioridades de la faena.',
    starters: ['¿Qué debo priorizar hoy en mi mina?', 'Dame el estado de las OT y los equipos de mi mina.', 'Genera un reporte semanal de producción y mantenimiento de mi mina.'],
  };
  if (cargo === 'jefe de taller mina don jaime') return {
    fullName, cargoName, mine: 'Don Jaime' as const, kind: 'workshop_lead' as const,
    focus: 'Órdenes de trabajo, inicio/pausa/cierre, disponibilidad, evidencia, ejecución del taller y pendientes de abastecimiento sin conciliación automática.',
    starters: ['¿Qué OT tengo pendientes de ejecutar o cerrar?', '¿Qué equipos requieren atención según sus OT y evidencias?', 'Genera un informe semanal de taller, evidencia y pendientes de aprobación.'],
  };
  const workshopSites: Record<string, MineAssistantSite> = {
    'jefe de taller mina peumo': 'Peumo',
    'jefe de taller mina san pedro': 'San Pedro',
  };
  const workshopSite = workshopSites[cargo];
  if (workshopSite) return {
    fullName, cargoName, mine: workshopSite, kind: 'workshop_lead' as const,
    focus: 'Órdenes de trabajo, disponibilidad, evidencia, ejecución del taller y pendientes de abastecimiento de tu faena. La revisión no aprueba ni cierra trabajo.',
    starters: ['¿Qué OT requieren atención en mi taller?', '¿Qué pendientes de evidencia o materiales bloquean el cierre?', 'Prepara un reporte semanal del taller con fuentes y pendientes.'],
  };
  const mechanicSites: Record<string, MineAssistantSite> = {
    'mecanico mina don jaime': 'Don Jaime',
    'mecanico mina peumo': 'Peumo',
  };
  const mechanicSite = mechanicSites[cargo];
  if (mechanicSite) return {
    fullName, cargoName, mine: mechanicSite, kind: 'mechanic' as const,
    focus: 'Órdenes asignadas a tu perfil, evidencia registrada, restricciones de cierre y siguiente paso verificable. No reasignes, apruebes ni cierres una OT.',
    starters: ['¿Qué OT están asignadas a mí y qué evidencia falta?', '¿Qué equipo de mis OT requiere seguimiento?', 'Prepara mi resumen semanal de trabajo y pendientes.'],
  };
  return null;
}

export async function resolveMineAssistantPersona(context: OrganizationSuccessContext): Promise<MineAssistantPersona | null> {
  const { data: profile, error: profileError } = await context.supabase
    .from('profiles')
    .select('id,full_name,first_name,last_name,cargo_id,status')
    .eq('id', context.userId)
    .eq('organization_id', context.organizationId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.status !== 'active' || !profile.cargo_id) return null;

  const { data: cargo, error: cargoError } = await context.supabase
    .from('cargos').select('name').eq('id', profile.cargo_id).maybeSingle();
  if (cargoError) throw cargoError;
  if (!cargo?.name) return null;
  const fullName = String(profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(' ') || '').trim();
  if (!fullName) return null;
  const expected = personaForCargo(cargo.name, fullName);
  if (!expected) return null;
  const level = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  if (level !== 'ED' && level !== 'LEC') return null;
  let personId: string | null = null;
  if (expected.kind === 'workshop_lead' || expected.kind === 'mechanic') {
    const { data: person, error } = await context.supabase.from('people')
      .select('id').eq('profile_id', context.userId)
      .eq('organization_id', context.organizationId)
      .eq('employment_status', 'active').maybeSingle();
    if (error) throw error;
    if (!person) return null;
    personId = person.id;
  }
  return { ...expected, profileId: profile.id, cargoId: profile.cargo_id, personId };
}

type EvidenceRow = Record<string, unknown>;
type EvidenceSet = {
  source: string;
  rows: EvidenceRow[];
  completeness: string;
  error?: string;
  truncated?: boolean;
};
export type MineEvidence = {
  user: { name: string; cargo: string; mine: MineAssistantSite; focus: string; role: MineAssistantRole };
  retrievedAt: string;
  periodStart: string;
  periodEnd: string;
  requestedDays: number;
  data: {
    workOrders: EvidenceSet;
    closureReadiness: EvidenceSet;
    workOrderAssets: EvidenceSet;
    evidencePhotos: EvidenceSet;
    supervisorReviews: EvidenceSet;
    confirmedInstallations: EvidenceSet;
    assets: EvidenceSet;
    team: EvidenceSet;
    drilling: EvidenceSet;
    planLines: EvidenceSet;
    plans: EvidenceSet;
    incidents: EvidenceSet;
    requests: EvidenceSet;
  };
  verifiedSources: string[];
  unavailableSources: string[];
};

function isoDay(date: Date) { return date.toISOString().slice(0, 10); }
function safeRows(rows: unknown): EvidenceRow[] {
  return Array.isArray(rows) ? rows as EvidenceRow[] : [];
}

export async function loadMineEvidence(
  context: OrganizationSuccessContext,
  persona: MineAssistantPersona,
  requestedDays = 30,
): Promise<MineEvidence> {
  const days = requestedDays === 7 ? 7 : 30;
  const now = new Date();
  const start = new Date(now.getTime() - days * 86400000);
  const org = context.organizationId;
  const mine = persona.mine;
  const db = context.supabase;
  const data = {} as MineEvidence['data'];
  const sources: string[] = [];
  const unavailable: string[] = [];

  async function checked(
    key: keyof MineEvidence['data'],
    source: string,
    producer: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
    completeness: string,
    maxRows: number,
  ) {
    try {
      const result = await producer();
      if (result.error) throw new Error(result.error.message || 'Error de consulta');
      const rows = safeRows(result.data);
      data[key] = { source, rows, completeness, truncated: rows.length >= maxRows };
      sources.push(source);
      return rows;
    } catch (error) {
      data[key] = { source, rows: [], completeness: 'No disponible; NO equivale a cero registros.', error: error instanceof Error ? error.message : 'Error de lectura' };
      unavailable.push(source);
      return [];
    }
  }

  const workOrderScope = persona.kind === 'mechanic'
    ? 'OT asignadas al perfil de la persona y etiquetadas explícitamente para su faena; otras OT quedan fuera.'
    : 'OT operativas marcadas explícitamente para esta faena; las OT históricas sin faena no se atribuyen.';
  const orders = await checked('workOrders','maintenance_work_orders', () => {
    let query = db.from('maintenance_work_orders')
      .select('id,work_order_number,title,work_type,status,priority,assigned_person_id,assigned_to_name,canonical_asset_id,scheduled_date,actual_duration_hours,down_time_hours,root_cause,preventive_actions,created_at,completion_date,workshop_site')
      .eq('organization_id',org).eq('workshop_site',mine);
    if (persona.kind === 'mechanic') {
      if (!persona.personId) throw new Error('No hay una persona activa vinculada al perfil mecánico.');
      query = query.eq('assigned_person_id',persona.personId);
    }
    return query.order('created_at',{ascending:false}).limit(80);
  },workOrderScope,80);
  const orderIds = orders.map(row => String(row.id)).filter(Boolean);

  await checked('closureReadiness','work_order_close_readiness_v2',
    () => orderIds.length ? db.from('work_order_close_readiness_v2')
      .select('work_order_id,work_order_number,ready_to_close,next_action,pending_parts,unmet_material_requirements,open_procurement_orders,pending_external_services,open_labor_entries,standard_plan_steps_pending')
      .eq('organization_id',org).in('work_order_id',orderIds).limit(80)
      : Promise.resolve({ data: [],error:null }),
    'Requisitos efectivos de cierre de OT visible. Material instalado y retiro de bodega son conceptos distintos.',80);

  const assetIds = [...new Set(orders.map(row => String(row.canonical_asset_id || '')).filter(Boolean))];
  await checked('workOrderAssets','maintenance_canonical_assets_v1',
    () => assetIds.length ? db.from('maintenance_canonical_assets_v1')
      .select('id,asset_code,name,asset_type,is_active').eq('organization_id',org)
      .in('id',assetIds).limit(80)
      : Promise.resolve({data:[],error:null}),
    'Identidad de activos vinculados a OT autorizadas aunque la ubicación en el maestro esté pendiente.',80);

  await checked('evidencePhotos','work_order_evidence_files',
    () => orderIds.length ? db.from('work_order_evidence_files')
      .select('id,work_order_id,evidence_tag,created_at').eq('organization_id',org)
      .in('work_order_id',orderIds).eq('evidence_type','photo')
      .order('created_at',{ascending:false}).limit(150)
      : Promise.resolve({data:[],error:null}),
    'Fotografías registradas para OT de esta faena; los archivos son evidencia, no aprobación automática.',150);

  await checked('supervisorReviews','work_order_supervisor_reviews',
    () => orderIds.length ? db.from('work_order_supervisor_reviews')
      .select('id,work_order_id,status,reviewed_by_name,reviewed_at,decision_note')
      .eq('organization_id',org).in('work_order_id',orderIds).limit(80)
      : Promise.resolve({data:[],error:null}),
    'Aprobaciones verificadas para las OT recuperadas; el cierre técnico no equivale a aprobación.',80);

  await checked('confirmedInstallations','work_order_material_approval_installations',
    () => orderIds.length ? db.from('work_order_material_approval_installations')
      .select('work_order_id,installed_quantity,confirmed_by_name,confirmed_at,warehouse_reconciliation_status')
      .eq('organization_id',org).in('work_order_id',orderIds).limit(100)
      : Promise.resolve({data:[],error:null}),
    'Instalaciones confirmadas por supervisión, separadas de retiros físicos de bodega.',100);

  await checked('assets','canonical_assets_current',
    () => {
      let query = db.from('canonical_assets_current')
        .select('id,asset_code,name,asset_type,location,operational_status,criticality,is_active,updated_at')
        .eq('organization_id',org);
      if (persona.kind === 'mechanic') {
        if (!persona.personId) throw new Error('No hay una persona activa vinculada al perfil mecánico.');
        return assetIds.length ? query.in('id',assetIds).order('updated_at',{ascending:false}).limit(65) : Promise.resolve({data:[],error:null});
      }
      return query.in('location',[mine,'Mina '+mine]).order('updated_at',{ascending:false}).limit(65);
    },
    persona.kind === 'mechanic'
      ? 'Sólo activos enlazados a OT asignadas al perfil; no se expone el inventario general de activos de la faena.'
      : 'Sólo activos con ubicación de faena identificada; activos sin ubicación quedan excluidos.',65);

  await checked('team','people',
    () => {
      let query = db.from('people').select('id,full_name,role_title,employment_status')
        .eq('organization_id',org).eq('employment_status','active');
      if (persona.kind === 'mechanic') {
        if (!persona.personId) throw new Error('No hay una persona activa vinculada al perfil mecánico.');
        return query.eq('id',persona.personId).limit(1);
      }
      return query.ilike('role_title','%Mina '+mine+'%').order('full_name',{ascending:true}).limit(50);
    },
    persona.kind === 'mechanic'
      ? 'Sólo el perfil activo de la persona autenticada; sin listado de colegas.'
      : 'Equipo del sitio identificado por cargo explícito; no equiparar alias inciertos ni cargos generales.',50);

  if (persona.kind === 'mine_manager') {
    const { data: mineSource, error: mineError } = await db.from('production_mine_sources')
      .select('id,name,status').eq('organization_id',org).eq('name','Mina '+mine)
      .maybeSingle();
    if (mineError) throw new Error('No fue posible verificar la mina en producción');
    const mineId = mineSource?.id || null;

    const drillRows = await checked('drilling','production_drilling_source_reports',
      () => mineId ? db.from('production_drilling_source_reports')
        .select('id,operation_date,canonical_mine_source_id,mine_raw,site_raw,sector_raw,shift_code_raw,rig_name_raw,drilled_meters,equipment_status_raw,machine_observations,drilling_observations,row_hash,reconciliation_status,source_file')
        .eq('organization_id',org).eq('canonical_mine_source_id',mineId)
        .order('operation_date',{ascending:false}).limit(100)
        : Promise.resolve({data:[],error:null}),
      'Últimos 100 registros CANÓNICAMENTE atribuidos a la mina (muestra, NO total histórico). Verificar antigüedad, errores de origen y reconciliación.',100);
    // This count is NOT a live production KPI. Freshness always accompanies the rows.
    void drillRows;

    const planLines = await checked('planLines','production_monthly_plan_lines',
      () => mineId ? db.from('production_monthly_plan_lines')
        .select('id,plan_id,line_type,mine_source_id,mine_name_raw,sector_raw,level_raw,planned_tons,planned_grade_pct,planned_advance_m,planned_drilling_m,planned_shots,source_reference')
        .eq('organization_id',org).eq('mine_source_id',mineId)
        .order('created_at',{ascending:false}).limit(60)
        : Promise.resolve({data:[],error:null}),
      'Sólo líneas asociadas al identificador canónico de mina; no sumar como plan vigente sin comprobar su periodo.',60);
    const planIds = [...new Set(planLines.map(row => String(row.plan_id)).filter(Boolean))];
    await checked('plans','production_monthly_plans',
      () => planIds.length ? db.from('production_monthly_plans')
        .select('id,plan_code,period_start,period_end,status,source_document_id,prepared_by,approved_by')
        .eq('organization_id',org).in('id',planIds).order('period_start',{ascending:false}).limit(20)
        : Promise.resolve({data:[],error:null}),
      'Vigencia explícita: si la fecha actual queda fuera del periodo, es plan histórico.',20);
    // HSE is controlled by the live module matrix, not the user's historical job title.
    const hseAccess = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.HSE_INCIDENTE);
    if (hseAccess === 'ED' || hseAccess === 'LEC') {
      await checked('incidents','canonical_hse_incidents_v1',
        () => db.from('canonical_hse_incidents_v1')
          .select('id,incident_number,date_occurred,location,incident_type,severity,status,investigation_status')
          .eq('organization_id',org).ilike('location','%'+mine+'%')
          .order('date_occurred',{ascending:false}).limit(45),
        'Sólo incidentes explícitamente ubicados en la mina; ubicaciones sin normalizar no se atribuyen ni cuentan como ausencia de incidentes.',45);
    } else {
      data.incidents = { source:'not_authorized', rows:[], completeness:'El cargo no tiene acceso HSE vigente.' };
    }
  } else {
    for (const key of ['drilling','planLines','plans','incidents'] as const) {
      data[key] = { source:'not_authorized', rows:[], completeness:'No incluido en el alcance del asistente de Taller/Mecánico; sin acceso de producción ni HSE por este endpoint.' };
    }
  }

  await checked('requests','mine_assistant_requests',
    () => db.from('mine_assistant_requests').select('id,title,status,created_at')
      .eq('organization_id',org).eq('user_id',persona.profileId).eq('mine_name',mine)
      .order('created_at',{ascending:false}).limit(15),
    'Solicitudes confirmadas por esta persona desde su asistente; no representan una OT ni su ejecución.',15);

  return {
    user: { name:persona.fullName,cargo:persona.cargoName,mine,focus:persona.focus,role:persona.kind },
    retrievedAt:now.toISOString(), periodStart:isoDay(start),periodEnd:isoDay(now),requestedDays:days,
    data,verifiedSources:sources,unavailableSources:unavailable,
  };
}

function value(row: EvidenceRow, key: string) { return String(row[key] ?? '—'); }

export function renderMineReport(evidence: MineEvidence): string {
  const { user, data, periodStart, periodEnd, retrievedAt } = evidence;
  const lines = [
    '# Informe operacional · Mina '+user.mine,
    'Responsable: '+user.name+' · '+user.cargo,
    'Fecha de consulta: '+retrievedAt+' | Ventana solicitada: '+periodStart+' a '+periodEnd,
    '',
    '## Alcance y calidad',
    'El informe usa evidencia de fuentes autorizadas y señala períodos de vigencia; una fuente ausente o atrasada no equivale a cero eventos.',
    ...Object.values(data).filter(v => v.source !== 'not_authorized').map(v => '- '+v.source+': '+(v.error ? 'NO DISPONIBLE: '+v.error : v.rows.length+' filas consultadas'+(v.truncated?' (límite de muestra)':'')+'. '+v.completeness)),
    '',
    '## Órdenes de trabajo de la faena',
    ...data.workOrders.rows.slice(0,20).map(row => {
      const equipment = data.workOrderAssets.rows.find(a => a.id === row.canonical_asset_id);
      return '- '+value(row,'work_order_number')+': '+value(row,'title')+' · '+(equipment ? value(equipment,'asset_code') : 'equipo sin nombre verificado')+' · '+value(row,'status')+' · '+value(row,'assigned_to_name')+' · '+value(row,'created_at');
    }),
    ...(data.workOrders.rows.length===0 ? ['No hay OT etiquetadas para esta faena en la fuente consultada.'] : []),
    '',
    '## Restricciones de cierre',
    ...data.closureReadiness.rows.filter(r => r.ready_to_close !== true).slice(0,18).map(r => '- '+value(r,'work_order_number')+': '+value(r,'next_action')+'; materiales pendientes '+value(r,'unmet_material_requirements')+' (no conciliados)'),
    '',
    '## Evidencias, aprobaciones y materiales',
    ...data.workOrders.rows.slice(0,16).map(row => {
      const n = data.evidencePhotos.rows.filter(photo => photo.work_order_id === row.id).length;
      const review = data.supervisorReviews.rows.find(r => r.work_order_id === row.id);
      const installed = data.confirmedInstallations.rows.filter(r => r.work_order_id === row.id);
      return '- '+value(row,'work_order_number')+': '+n+' fotos consultadas · supervisión '+(review ? value(review,'status') : 'sin revisión registrada')+' · líneas de instalación confirmadas '+installed.length+' · bodega independiente de la instalación.';
    }),
    '',
    '## Equipos identificados en la mina',
    ...data.assets.rows.slice(0,18).map(r => '- '+value(r,'asset_code')+': '+value(r,'name')+' · '+value(r,'operational_status')+' · '+value(r,'location')),
    '',
    '## Personas con cargo identificado en esta faena',
    ...data.team.rows.map(r => '- '+value(r,'full_name')+' · '+value(r,'role_title')),
  ];
  if (user.role === 'mine_manager') {
    const inPeriod = data.drilling.rows.filter(r => String(r.operation_date || '') >= periodStart && String(r.operation_date || '') <= periodEnd);
    const latestDrilling = String(data.drilling.rows[0]?.operation_date || 'sin fecha verificable');
    lines.push('','## Perforación — registros disponibles, no producción en tiempo real',
      'Última fecha de origen consultada: '+latestDrilling+'; registros en ventana: '+inPeriod.length+'. La muestra está limitada y puede no cubrir todos los reportes del periodo.',
      ...inPeriod.slice(0,15).map(r => '- '+value(r,'operation_date')+' · '+value(r,'rig_name_raw')+' · metros '+value(r,'drilled_meters')+' · estado '+value(r,'equipment_status_raw')+' · origen '+value(r,'source_file')),
      ...(inPeriod.length===0 ? ['Sin evidencia de perforación en la ventana consultada; no implica ausencia de operación.'] : []),
      '','## Planificación minera',
      ...data.plans.rows.map(r => '- '+value(r,'plan_code')+' · '+value(r,'period_start')+' a '+value(r,'period_end')+' · '+(String(r.period_end || '') < periodEnd ? 'histórico, no plan actual verificado' : value(r,'status'))),
      ...data.planLines.rows.slice(0,16).map(r => '- Línea: '+value(r,'mine_name_raw')+' / '+value(r,'sector_raw')+' · toneladas previstas '+value(r,'planned_tons')+' · avance '+value(r,'planned_advance_m')+' m'),
      '','## Seguridad — evidencia con ubicación identificable',
      ...data.incidents.rows.slice(0,12).map(r => '- '+value(r,'incident_number')+' · '+value(r,'date_occurred')+' · '+value(r,'severity')+' · '+value(r,'status')));
  }
  lines.push('','## Solicitudes de seguimiento',
    ...data.requests.rows.map(r => '- '+value(r,'title')+' · '+value(r,'status')+' · '+value(r,'created_at')),
    '','## Observaciones',
    '- Sin conciliación automática de materiales, aprobación de trabajo, cambios de inventario ni modificaciones operacionales.',
    '- Las métricas sólo describen la cobertura de registros consultados; no certifican cumplimiento ni avance del mes si faltan fuentes.',
    '','Fuentes: '+evidence.verifiedSources.join(', ')+'.');
  return lines.join('\n');
}
