export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

type Status='covered'|'partial'|'missing'|'classify';

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized) return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok) return context.response;

  const [
    holes,holesWithXY,holesWithOrientation,intervals,intervalsWithLithology,
    intervalsWithRecovery,intervalsWithRqd,surveys,plans,permits,
    environmentalCommitments,incidents,inspections,risks
  ]=await Promise.all([
    context.supabase.from('production_drill_holes').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId),
    context.supabase.from('production_drill_holes').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId).not('collar_easting','is',null).not('collar_northing','is',null),
    context.supabase.from('production_drill_holes').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId).not('azimuth_deg','is',null).not('dip_deg','is',null),
    context.supabase.from('production_drill_intervals').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId),
    context.supabase.from('production_drill_intervals').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId).not('lithology','is',null),
    context.supabase.from('production_drill_intervals').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId).not('recovery_pct','is',null),
    context.supabase.from('production_drill_intervals').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId).not('rqd_pct','is',null),
    context.supabase.from('production_drill_hole_surveys').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId),
    context.supabase.from('production_monthly_plans').select('plan_code,period_start,period_end,status,total_mineral_to_plant_tons,total_waste_tons,total_movement_tons,target_cu_grade_pct,planned_advance_m,planned_drilling_m,prepared_by,geology_by,approved_by').eq('organization_id',context.organizationId).order('period_start',{ascending:false}).limit(3),
    context.supabase.from('legal_powder_magazine_permits').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId),
    context.supabase.from('compromisos_ambientales').select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId),
    context.supabase.from('canonical_hse_incidents_v1').select('id',{count:'exact',head:true}),
    context.supabase.from('canonical_hse_inspections_v1').select('id',{count:'exact',head:true}),
    context.supabase.from('canonical_hse_risks_v1').select('id',{count:'exact',head:true}),
  ]);

  const results=[holes,holesWithXY,holesWithOrientation,intervals,intervalsWithLithology,intervalsWithRecovery,intervalsWithRqd,surveys,plans,permits,environmentalCommitments,incidents,inspections,risks];
  const error=results.find(x=>x.error)?.error;
  if(error) return NextResponse.json({error:error.message},{status:500});

  const latestPlan=plans.data?.[0]||null;
  const geology={holes:holes.count||0,holesWithXY:holesWithXY.count||0,holesWithOrientation:holesWithOrientation.count||0,intervals:intervals.count||0,intervalsWithLithology:intervalsWithLithology.count||0,intervalsWithRecovery:intervalsWithRecovery.count||0,intervalsWithRqd:intervalsWithRqd.count||0,surveys:surveys.count||0};

  const items:Array<{key:string;title:string;status:Status;evidence:string;gap:string;scope:string}>=[
    {
      key:'method',
      title:'Método de explotación y plan minero',
      status:latestPlan?'partial':'missing',
      evidence:latestPlan?`${latestPlan.plan_code}: ${latestPlan.total_mineral_to_plant_tons||'—'} t mineral, ${latestPlan.total_waste_tons||'—'} t estéril, ${latestPlan.planned_advance_m||'—'} m avance, ${latestPlan.planned_drilling_m||'—'} m perforación.`:'Sin plan mensual canónico.',
      gap:'Falta asociar resolución aprobatoria SERNAGEOMIN, método autorizado, capacidad autorizada por faena y versión vigente.',
      scope:'Aplica a la operación minera; la categoría exacta depende de la capacidad autorizada y de la resolución de cada faena.',
    },
    {
      key:'geology',
      title:'Geología, topografía y caracterización del yacimiento',
      status:geology.holes>0&&geology.intervals>0?'partial':'missing',
      evidence:`${geology.holes} sondajes; ${geology.holesWithXY} con collar XY; ${geology.holesWithOrientation} con orientación; ${geology.intervals} intervalos; ${geology.intervalsWithLithology} con litología; ${geology.intervalsWithRecovery} con recuperación; ${geology.intervalsWithRqd} con RQD; ${geology.surveys} estaciones survey.`,
      gap:'Faltan coordenadas de collar, orientación validada, surveys, RQD y recuperación para sostener una caracterización técnica completa.',
      scope:'Relevante para método de explotación, estabilidad, planos/secciones y trazabilidad geológica.',
    },
    {
      key:'ventilation',
      title:'Ventilación de mina subterránea',
      status:'missing',
      evidence:'No se encontró una fuente canónica específica de caudales, circuitos, ventiladores o mediciones de aire en el conjunto revisado.',
      gap:'Incorporar proyecto/planos de ventilación, puntos de medición, caudales, equipos diésel, personal simultáneo y registros de monitoreo.',
      scope:'Aplica si Don Jaime/Peumo operan como mina subterránea bajo el método aprobado.',
    },
    {
      key:'statistics',
      title:'Estadísticas SIMIN y accidentabilidad',
      status:(incidents.count||0)>0||(inspections.count||0)>0?'partial':'missing',
      evidence:`${incidents.count||0} incidentes canónicos; ${inspections.count||0} inspecciones canónicas; ${risks.count||0} riesgos canónicos.`,
      gap:'No se encontró evidencia canónica específica de declaraciones E-100/E-200/E-300 ni sus comprobantes de envío.',
      scope:'SERNAGEOMIN fiscaliza accidentabilidad y producción a través de SIMIN.',
    },
    {
      key:'explosives',
      title:'Explosivos y polvorines',
      status:(permits.count||0)>0?'partial':'missing',
      evidence:`${permits.count||0} registros de permisos/vencimientos de polvorines en MOTIL.`,
      gap:'Validar vigencia documental, resolución fuente, capacidad autorizada y correspondencia exacta con instalación/faena.',
      scope:'Aplica a instalaciones y operaciones que usan explosivos.',
    },
    {
      key:'hse',
      title:'Seguridad, procedimientos y fiscalización',
      status:(incidents.count||0)>0||(inspections.count||0)>0||(risks.count||0)>0?'partial':'missing',
      evidence:`${incidents.count||0} incidentes, ${inspections.count||0} inspecciones y ${risks.count||0} riesgos en fuentes HSE canónicas; ${environmentalCommitments.count||0} compromisos ambientales tenant-scoped.`,
      gap:'Falta conectar documentación HSE tenant-scoped, inspecciones SERNAGEOMIN, hallazgos, respuestas, Libro SERNAGEOMIN y trazabilidad de cierre.',
      scope:'Aplica transversalmente al Reglamento de Seguridad Minera.',
    },
    {
      key:'closure',
      title:'Plan de cierre',
      status:'classify',
      evidence:'No se encontró en las fuentes canónicas revisadas una resolución de plan de cierre asociada a Don Jaime/Peumo.',
      gap:'Recuperar resolución vigente y capacidad autorizada por faena para determinar procedimiento simplificado o de aplicación general.',
      scope:'La Ley 20.551 exige plan de cierre; el procedimiento depende de la capacidad de extracción/beneficio por faena.',
    },
  ];

  return NextResponse.json({
    generatedAt:new Date().toISOString(),
    classification:{
      status:'unverified_capacity',
      latestOperationalPlan:latestPlan,
      note:'El plan operacional no sustituye la capacidad autorizada por SERNAGEOMIN ni permite clasificar por sí solo el procedimiento regulatorio.'
    },
    counts:{powderMagazinePermits:permits.count||0,environmentalCommitments:environmentalCommitments.count||0},
    items,
    source:'motil_canonical_readiness_v1'
  });
}
