import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';

export type GanttGateState = 'verified' | 'pending' | 'blocked';

export type GanttGate = {
  key: 'data' | 'flow' | 'access' | 'qa' | 'acceptance';
  label: string;
  state: GanttGateState;
  evidence?: string;
};

export type GanttWorkItem = {
  key: string;
  title: string;
  group?: string;
  startsOn: string;
  endsOn: string;
  owner: string;
  contributors: string[];
  assigneeRoleKeys: string[];
  acceptance: string;
  delivery?: { href: string; label: string };
  state: 'pending' | 'blocked';
};

export type GanttUnit = {
  key: string;
  name: string;
  phase: string;
  startsOn: string;
  endsOn: string;
  reviewedAt: string | null;
  sourceStatus: 'DERIVED' | 'PROVISIONAL' | 'N/D';
  gates: GanttGate[];
  workItems?: GanttWorkItem[];
  workPlanNote?: string;
  blocker?: string;
  nextDelivery: string;
};

const gates = (
  data: GanttGateState,
  flow: GanttGateState,
  access: GanttGateState,
  qa: GanttGateState,
  acceptance: GanttGateState,
  evidence: Partial<Record<GanttGate['key'], string>> = {},
): GanttGate[] => [
  { key: 'data', label: 'Archivos y datos', state: data, evidence: evidence.data },
  { key: 'flow', label: 'Tareas por faena', state: flow, evidence: evidence.flow },
  { key: 'access', label: 'Permisos por cargo', state: access, evidence: evidence.access },
  { key: 'qa', label: 'Prueba en producción', state: qa, evidence: evidence.qa },
  { key: 'acceptance', label: 'Visto bueno final', state: acceptance, evidence: evidence.acceptance },
];

export const ganttUnits: GanttUnit[] = [
  {
    key: 'mantenimiento',
    name: 'Mantenimiento',
    phase: 'Cierre previo',
    startsOn: '2026-11-16',
    endsOn: '2026-11-29',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Supabase MOTIL y conciliación operacional vigente.',
      flow: 'Flujo OT creación → ejecución → cierre → aprobación protegido por regresiones.',
      access: 'Alcance por cargo y supervisión endurecido en PR #384/#386.',
      qa: 'PR #386 y release posterior con CI/build/preview exacto verificados.',
      acceptance: 'Pendiente aceptación final por cargos reales en operación.',
    }),
    blocker: 'Falta aceptación operacional completa por cargos reales.',
    nextDelivery: 'Cerrar smoke por cargo y mantener regresiones de OT.',
  },
  {
    key: 'bodega',
    name: 'Bodega',
    phase: 'Cierre previo',
    startsOn: '2026-11-16',
    endsOn: '2026-11-29',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Migraciones decimales y conciliación de stock incorporadas.',
      flow: 'Recepción, vales QR y materiales de OT cubiertos por releases recientes.',
      access: 'Permisos y vista de Esteban protegidos por cargo.',
      qa: 'QA autenticado y releases #376–#382 verificados.',
      acceptance: 'Piloto de 10–15 materiales y puesta en marcha completa siguen pendientes.',
    }),
    blocker: 'Piloto operacional y conciliación final antes de go-live completo.',
    nextDelivery: 'Ejecutar piloto controlado de materiales asociados a OT.',
  },
  {
    key: 'minas',
    name: 'Minas',
    phase: 'Minas + Compras',
    startsOn: '2026-11-30',
    endsOn: '2026-12-11',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending',{
      data: 'Falta confirmar qué archivos se usarán y hasta qué fecha están actualizados.',
      flow: 'Falta comparar el plan con el trabajo real por separado en Don Jaime y Peumo.',
      access: 'Falta probar los permisos de cada cargo desde su propia sesión.',
      qa: 'Falta revisar en producción los datos reales junto a los responsables.',
      acceptance: 'Falta el visto bueno de las jefaturas de Mina e Ingeniería y Planificación.',
    }),
    workPlanNote: 'Seguimiento de entregas de MOTIL y de su validación por faena. Revisa el respaldo del desarrollo, la fecha comprometida y la decisión de cierre de cada hito.',
    workItems: [
      {
        key: 'minas-source-baseline', group: 'Planificación', title: 'Confirmar archivos y período de revisión',
        startsOn: '2026-11-30', endsOn: '2026-12-02', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Asistencia de Ingeniería y Planificación Minas'],
        assigneeRoleKeys: ['planning_lead', 'planning_assistant'],
        acceptance: 'Anotar el nombre del archivo, el período y la fecha del último dato. Si falta algo, dejarlo pendiente.', state: 'pending',
      },
      {
        key: 'minas-plan-don-jaime', group: 'Don Jaime', title: 'Validar el comparador de Don Jaime en MOTIL',
        startsOn: '2026-12-02', endsOn: '2026-12-04', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Asistencia de Ingeniería y Planificación Minas', 'Jefatura Mina Don Jaime'],
        assigneeRoleKeys: ['planning_lead', 'planning_assistant', 'mine_don_jaime'],
        acceptance: 'Verificar con la jefatura de Don Jaime el corte, la trazabilidad de las cifras y el aviso cuando falta un programa aprobado.', state: 'pending',
        delivery: { href: 'https://github.com/juanvialcomber/v0-erpminia/pull/422', label: 'Comparador integrado en MOTIL' },
      },
      {
        key: 'minas-plan-peumo', group: 'Peumo', title: 'Validar el comparador de Peumo en MOTIL',
        startsOn: '2026-12-02', endsOn: '2026-12-04', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Asistencia de Ingeniería y Planificación Minas', 'Jefatura Mina Peumo'],
        assigneeRoleKeys: ['planning_lead', 'planning_assistant', 'mine_peumo'],
        acceptance: 'Verificar con la jefatura de Peumo el corte, la trazabilidad de las cifras y el aviso cuando falta un programa aprobado.', state: 'pending',
        delivery: { href: 'https://github.com/juanvialcomber/v0-erpminia/pull/422', label: 'Comparador integrado en MOTIL' },
      },
      {
        key: 'minas-exceptions-don-jaime', group: 'Don Jaime', title: 'Revisar OT y equipos de Don Jaime',
        startsOn: '2026-12-03', endsOn: '2026-12-05', owner: 'Jefatura Mina Don Jaime',
        contributors: ['Jefatura de Taller Don Jaime', 'Mecánicos asignados a Don Jaime'],
        assigneeRoleKeys: ['mine_don_jaime', 'workshop_don_jaime', 'mechanic_don_jaime'],
        acceptance: 'Revisar sólo las OT y equipos de Don Jaime. Corregir al responsable equivocado o dejar el caso pendiente.', state: 'pending',
      },
      {
        key: 'minas-exceptions-peumo', group: 'Peumo', title: 'Revisar OT y equipos de Peumo',
        startsOn: '2026-12-03', endsOn: '2026-12-05', owner: 'Jefatura Mina Peumo',
        contributors: ['Jefatura de Taller Peumo', 'Mecánicos asignados a Peumo'],
        assigneeRoleKeys: ['mine_peumo', 'workshop_peumo', 'mechanic_peumo'],
        acceptance: 'Revisar sólo las OT y equipos de Peumo. Corregir al responsable equivocado o dejar el caso pendiente.', state: 'pending',
      },
      {
        key: 'minas-exceptions-san-pedro', group: 'Taller San Pedro', title: 'Revisar equipos de Taller San Pedro',
        startsOn: '2026-12-03', endsOn: '2026-12-05', owner: 'Jefatura de Taller San Pedro',
        contributors: ['Mecánicos asignados a San Pedro'],
        assigneeRoleKeys: ['workshop_san_pedro'],
        acceptance: 'Revisar los equipos de Taller San Pedro y anotar los casos que necesiten corrección.', state: 'pending',
      },
      {
        key: 'minas-role-qa-planning', group: 'Planificación', title: 'Probar MOTIL con el equipo de Planificación',
        startsOn: '2026-12-08', endsOn: '2026-12-10', owner: 'Asistencia de Ingeniería y Planificación Minas',
        contributors: ['Jefatura de Ingeniería y Planificación de Minas'],
        assigneeRoleKeys: ['planning_assistant', 'planning_lead'],
        acceptance: 'Entrar con cada cargo y confirmar que aparecen sus tareas, fuentes y permisos correctos.', state: 'pending',
      },
      {
        key: 'minas-role-qa-don-jaime', group: 'Don Jaime', title: 'Probar MOTIL con la jefatura de Don Jaime',
        startsOn: '2026-12-08', endsOn: '2026-12-10', owner: 'Jefatura Mina Don Jaime',
        contributors: ['Jefatura de Taller Don Jaime'],
        assigneeRoleKeys: ['mine_don_jaime', 'workshop_don_jaime'],
        acceptance: 'Probar desde la sesión de cada persona y confirmar que sólo ve las tareas y datos de su faena.', state: 'pending',
      },
      {
        key: 'minas-role-qa-peumo', group: 'Peumo', title: 'Probar MOTIL con la jefatura de Peumo',
        startsOn: '2026-12-08', endsOn: '2026-12-10', owner: 'Jefatura Mina Peumo',
        contributors: ['Jefatura de Taller Peumo'],
        assigneeRoleKeys: ['mine_peumo', 'workshop_peumo'],
        acceptance: 'Probar desde la sesión de cada persona y confirmar que sólo ve las tareas y datos de su faena.', state: 'pending',
      },
      {
        key: 'minas-validacion-recuperacion', group: 'Mantenimiento', title: 'Validar el primer ciclo de recuperación en Equipo 360',
        startsOn: '2026-12-11', endsOn: '2026-12-11', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Jefatura de Mantenimiento', 'Responsable operacional de la faena'],
        assigneeRoleKeys: ['planning_lead', 'planning_assistant'],
        acceptance: 'Comprobar la migración en producción, la relación falla–OT y un retorno respaldado por un reporte posterior validado y confirmación operacional.',
        state: 'pending',
        delivery: { href: 'https://github.com/juanvialcomber/v0-erpminia/pull/448', label: 'Vinculación falla–OT integrada en Equipo 360' },
      },
      {
        key: 'minas-acceptance', group: 'Cierre', title: 'Cerrar revisión y acordar el siguiente paso',
        startsOn: '2026-12-11', endsOn: '2026-12-11', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Jefatura Mina Don Jaime', 'Jefatura Mina Peumo', 'Responsable del proyecto'],
        assigneeRoleKeys: ['planning_lead', 'mine_don_jaime', 'mine_peumo', 'operations_manager'],
        acceptance: 'Revisar cada hallazgo con su respaldo. Dejar pendiente lo que no esté confirmado y anotar el siguiente paso.', state: 'pending',
      },
      {
        key: 'minas-geology-owner', group: 'Geología', title: 'Definir quién revisa Geología',
        startsOn: '2026-11-30', endsOn: '2026-12-04', owner: 'Jefatura de Ingeniería y Planificación de Minas',
        contributors: ['Asistencia de Ingeniería y Planificación Minas', 'Responsable de Geología'],
        assigneeRoleKeys: ['planning_lead', 'planning_assistant', 'geology'],
        acceptance: 'Definir responsable y confirmar su permiso en MOTIL antes de asignarle mediciones.', state: 'blocked',
      },
    ],
    blocker: 'Falta confirmar el período de los datos y el plan vigente; también falta definir quién revisa Geología.',
    nextDelivery: 'Revisar el período de los datos y los planes vigentes de Don Jaime y Peumo con sus jefaturas.',
  },
  {
    key: 'compras',
    name: 'Compras',
    phase: 'Minas + Compras',
    startsOn: '2026-11-30',
    endsOn: '2026-12-11',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Base canónica de compras/proveedores y contexto Laudus conectados.',
      flow: 'Seguimiento, cotización y Proveedor 360 activos.',
      access: 'Matriz fin_compras aplicada por cargo.',
      qa: 'PR #387/#388 con tests y build exactos.',
      acceptance: 'Falta muestra operacional completa desde necesidad hasta recepción.',
    }),
    blocker: 'Aceptación end-to-end con compra operacional real.',
    nextDelivery: 'Cerrar necesidad → aprobación → OC → recepción con evidencia.',
  },
  {
    key: 'planta',
    name: 'Planta',
    phase: 'Planta + Finanzas',
    startsOn: '2026-12-14',
    endsOn: '2026-12-25',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Actualizar el corte de turnos y leyes; conciliar tratamiento y stock Minas–Planta con fuentes del mismo período.',
  },
  {
    key: 'finanzas',
    name: 'Finanzas',
    phase: 'Planta + Finanzas',
    startsOn: '2026-12-14',
    endsOn: '2026-12-25',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Fuentes de obligaciones, contratos, compras y conciliación conectadas.',
      flow: 'Pagos y conciliación operativa disponibles.',
      access: 'Acceso Finanzas-Supervisor y controles humanos preservados.',
      qa: 'PR #387/#388 con suite completa y build verde.',
      acceptance: 'Validación formal de Finanzas/Gerencia pendiente.',
    }),
    blocker: 'Validación operacional con Daniel/Gerencia pendiente.',
    nextDelivery: 'Conciliar la exposición observada en Laudus con OC, recepción, factura y pago; separar excepciones para revisión de Finanzas.',
  },
  {
    key: 'laboratorio',
    name: 'Laboratorio',
    phase: 'Laboratorio + Geología',
    startsOn: '2026-12-28',
    endsOn: '2027-01-08',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Reconciliar fuentes químicas y definir flujo de laboratorio.',
  },
  {
    key: 'geologia',
    name: 'Geología',
    phase: 'Laboratorio + Geología',
    startsOn: '2026-12-28',
    endsOn: '2027-01-08',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Levantar baseline de decisiones y señales geológicas verificables.',
  },
  {
    key: 'despacho',
    name: 'Despacho',
    phase: 'Despacho + HSE',
    startsOn: '2027-01-11',
    endsOn: '2027-01-22',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Definir trazabilidad camión/lote/peso/humedad/ley.',
  },
  {
    key: 'hse',
    name: 'HSE',
    phase: 'Despacho + HSE',
    startsOn: '2027-01-11',
    endsOn: '2027-01-22',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Fuentes de capacitaciones, EPP e inspecciones conectadas.',
      flow: 'Flujos HSE visibles y simplificados.',
      access: 'Matriz Sostenibilidad/HSE aplicada.',
      qa: 'PR #387/#388 protege navegación y pantallas densas.',
      acceptance: 'Aceptación operacional transversal aún pendiente.',
    }),
    blocker: 'Falta aceptación integral por responsables HSE.',
    nextDelivery: 'Cerrar trazabilidad de capacitación/EPP y revisión por cargo.',
  },
  {
    key: 'rrhh',
    name: 'RRHH',
    phase: 'RRHH + Legal',
    startsOn: '2027-01-25',
    endsOn: '2027-02-05',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Personas y vínculos de acceso disponibles.',
      flow: 'Búsqueda y casos abiertos visibles.',
      access: 'Gerencia/admin y estados sin acceso protegidos.',
      qa: 'Regresiones de N/D y simplificación en #387.',
      acceptance: 'Validación operacional de RRHH pendiente.',
    }),
    blocker: 'Falta validación de usuarios responsables.',
    nextDelivery: 'Cerrar Ficha laboral 360 y workflow de competencias.',
  },
  {
    key: 'legal',
    name: 'Legal',
    phase: 'RRHH + Legal',
    startsOn: '2027-01-25',
    endsOn: '2027-02-05',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Contratos, avances y evidencia documental conectados.',
      flow: 'Avances/pagos y control contractual disponibles.',
      access: 'Roles admin/manager preservados.',
      qa: 'PR #387/#388 con regresiones y build verde.',
      acceptance: 'Revisión formal de Legal pendiente.',
    }),
    blocker: 'Validación por responsable Legal pendiente.',
    nextDelivery: 'Cerrar excepciones contrato–OC–factura–pago.',
  },
  {
    key: 'ingenieria',
    name: 'Ingeniería y Proyectos',
    phase: 'Transversal',
    startsOn: '2026-11-30',
    endsOn: '2027-02-19',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Evaluar cartera, presupuesto, programación y solicitudes con baseline verificable.',
  },
  {
    key: 'gerencia',
    name: 'Gerencia',
    phase: 'Gerencia y cierre',
    startsOn: '2027-02-08',
    endsOn: '2027-02-19',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','pending','verified','verified','pending',{
      data: 'Dashboard, Valor y fuentes ejecutivas existentes.',
      access: 'Acceso restringido a admin/manager.',
      qa: 'Shell ejecutivo y releases actuales pasan CI/build.',
      acceptance: 'Control de Avance del Gantt todavía en implementación.',
    }),
    blocker: 'Falta consolidar control ejecutivo y aceptación final.',
    nextDelivery: 'Publicar Control de Avance del Gantt y conectar actualización diaria.',
  },
];

export const minasGanttItems = ganttUnits.find(unit => unit.key === 'minas')?.workItems ?? [];

export function unitProgress(unit: GanttUnit): number | null {
  if (!unit.reviewedAt) return null;
  return unit.gates.filter((gate) => gate.state === 'verified').length * 20;
}

export function overallProgress(units: GanttUnit[] = ganttUnits): number | null {
  const reviewed = units.map((unit) => unitProgress(unit)).filter((value): value is number => value != null);
  if (!reviewed.length) return null;
  return Math.round(reviewed.reduce((sum, value) => sum + value, 0) / reviewed.length);
}

export function currentPhase(now = new Date()): string {
  const iso = currentChileDate(now);
  const active = ganttUnits.find((unit) => unit.phase !== 'Transversal' && unit.startsOn <= iso && unit.endsOn >= iso);
  return active?.phase ?? 'Fuera del rango planificado';
}
