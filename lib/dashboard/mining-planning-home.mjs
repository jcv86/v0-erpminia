import { compareReportedExtraction } from '../production/engineering-plan-period.mjs';
const CLOSURE = '/dashboard/produccion/minas';
const PROGRAM = CLOSURE + '#monthly-heading';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const calendarDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function resolveMiningPlanningRole(cargo) {
  const normalized = String(cargo ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (normalized === 'jefe ing. pla mina' || normalized === 'jefe ing pla mina') return 'mining_planning_lead';
  if (normalized === 'asistente ingenieria y planificacion minas') return 'mining_planning_support';
  return null;
}

// Gantt's existing API permits review through the specific ED grant, not LEC.
export function miningPlanningLinks(canView, canEdit) {
  return [
    canView('prod_operaciones') && {label:'Programa mensual',href:PROGRAM,detail:'Documento, vigencia y comparación al corte.'},
    canView('prod_operaciones') && {label:'Mina / Sector',href:'/dashboard/produccion/inteligencia',detail:'Extracción y desviaciones por mina y sector.'},
    canView('prod_topografia') && {label:'Topografía',href:'/dashboard/produccion/topografia',detail:'Levantamientos y brechas del plan.'},
    canView('prod_sondaje_produccion') && {label:'Sondaje de producción',href:'/dashboard/produccion/sondaje/produccion',detail:'Ejecución y reportes operacionales.'},
    canView('prod_sondaje_exploracion') && {label:'Sondaje de exploración',href:'/dashboard/produccion/sondaje/exploracion',detail:'Consultar el módulo de campañas.'},
    canView('prod_geologia') && {label:'Geología',href:'/dashboard/produccion/geologia',detail:'Evidencia geológica y sondajes canónicos.'},
    canEdit('gerencia_gantt_acceptance') && {label:'Avance Gantt',href:'/dashboard/gerencia/avance-gantt',detail:'Revisión autorizada de Minas.'},
  ].filter(Boolean);
}

export function buildMiningPlanningHome(data, role) {
  const lead = role === 'mining_planning_lead';
  const selectedDate = calendarDay(data.selectedDate) ? data.selectedDate : null;
  const sourceCutoff = calendarDay(data.sourceCutoff) ? data.sourceCutoff : null;
  const history = Array.isArray(data.history) ? data.history : [];
  const pending = history.filter(day => (day.workflowPending ?? day.needsReview) === true && calendarDay(day.date)).sort((a,b) => b.date.localeCompare(a.date));
  const priorities = [];
  if (!selectedDate) {
    priorities.push({key:'closure',title:'No hay cierre diario disponible',detail:'Consulta los documentos de origen; no se puede acreditar el cierre.',href:CLOSURE});
  } else if (pending.length) {
    const day = pending[0];
    const title = day.workflowState === 'submitted' ? (lead ? 'Cierre recibido para revisión' : 'Cierre enviado a jefatura') : day.workflowState === 'returned' ? 'Cierre devuelto para completar' : day.status === 'difference' ? 'Diferencia en el cierre' : day.status === 'pending_evidence' ? 'Falta información del cierre' : 'Ajuste de apertura por revisar';
    priorities.push({key:'closure',title,detail:(day.workflowState==='submitted'?(lead?'Revisar la explicación y decidir si corresponde devolverla o registrar revisión.':'Jefatura tiene los antecedentes; puedes consultar su estado.'):(lead?'Revisar evidencia y criterio de conciliación.':'Preparar respaldo y conciliar la diferencia.'))+' '+pending.length+' día(s) por revisar.',date:day.date,href:CLOSURE+'?date='+encodeURIComponent(day.date)});
  } else if (data.balance?.status !== 'source_balanced') {
    priorities.push({key:'closure',title:'Cierre sin conciliación acreditada',detail:'Revisar la evidencia del día antes de concluir.',date:selectedDate,href:CLOSURE});
  }
  const program = data.receivedProgram;
  const programState = data.planConflict ? 'conflict' : program?.state ?? 'unavailable';
  if (programState !== 'approved') {
    const title = programState === 'received' ? 'Programa recibido · pendiente de validación' : programState === 'conflict' ? 'Programas en conflicto' : programState === 'missing' ? 'Sin programa documentado del período' : 'Programa no disponible';
    priorities.push({key:'program',title,detail:programState === 'received' ? (lead ? 'Revisar el documento y confirmar su vigencia por el flujo autorizado.' : 'Preparar antecedentes para la revisión de jefatura.') : 'Consultar la fuente antes de evaluar cumplimiento.',href:PROGRAM});
  }
  const reviewMines=(data.restrictions?.mines??[]).filter(mine=>mine.signals.some(signal=>signal.key!=='program'&&['review','missing','unavailable'].includes(signal.state)));
  if(reviewMines.length){priorities.push({key:'restrictions',title:'Restricciones por revisar',detail:reviewMines.map(mine=>mine.name).join(' y ')+'. '+(lead?'Contrastar disponibilidad, sondajes y avance antes de decidir.':'Preparar antecedentes en las fuentes autorizadas.'),date:data.restrictions.asOf,href:CLOSURE+'#restricciones'});}
  const receiptVerified = data.balance?.independentReceiptVerified === true;
  if (selectedDate && !receiptVerified) {
    priorities.push({key:'receipt',title:'Recepción física sin acreditación independiente',detail:lead ? 'Revisar respaldo de Planta; el transporte informado no acredita recepción.' : 'Recuperar el respaldo de recepción de Planta sin volver a digitar el transporte.',href:CLOSURE+'#respaldo-cierre'});
  }
  const monthly = data.monthlySummary;
  const monthlyRows = monthly?.status === 'reported' && calendarDay(monthly.cutoff)
    ? ['peumo','don_jaime'].map(key => {
      const row = monthly.rows?.find(value => value.key === key);
      const actual = finite(row?.actual?.amount) ? row.actual : null;
      const expected = finite(row?.expected?.amount) ? row.expected : null;
      const comparison = compareReportedExtraction(actual,expected,null);
      return {key,name:key === 'peumo' ? 'Peumo' : 'Don Jaime',actual,expected,
        compliance:comparison.compliance !== null && finite(row?.compliance) ? comparison.compliance : null,
        gap:comparison.gap !== null && finite(row?.gap) ? comparison.gap : null,
        monthProgress:row?.monthProgress??null,remaining:row?.remaining??null,projection:row?.projection??null,closureCoverage:row?.closureCoverage};
    }) : [];
  return {selectedDate,sourceCutoff,isHistorical:!!sourceCutoff && sourceCutoff !== data.planDate,
    historyCount:history.length,pendingCount:pending.length,priorities:priorities.slice(0,3),receiptVerified,
    closingReported:selectedDate && finite(data.balance?.closingReported) ? data.balance.closingReported : null,
    monthlyRows,monthlyCutoff:monthlyRows.length ? monthly.cutoff : null,
    programState,programCode:program?.code ?? null,programSource:program?.source ?? null,
    programStart:program?.start ?? null,programEnd:program?.end ?? null};
}
