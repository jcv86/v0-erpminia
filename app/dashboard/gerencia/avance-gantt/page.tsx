'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, AlertTriangle, CalendarDays, CheckCircle2, CircleDashed, Clock3, UserRound } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import useSWR from 'swr';
import { useAuth } from '@/hooks/use-auth';
import Link from 'next/link';
import type { GanttLiveEvidence } from '@/lib/gerencia/gantt-live-evidence';
import type { MinasGanttReview } from '@/lib/gerencia/minas-gantt-types';
import { currentPhase, ganttUnits, overallProgress, unitProgress, type GanttUnit } from '@/lib/gerencia/gantt-progress';
import { developmentTasksForUnit } from '@/lib/gerencia/gantt-development-plan.mjs';

type GanttAssignee = { fullName: string; roleKey: string };
type GanttAssigneeResponse = { assignees: GanttAssignee[] };

async function fetchAssignees(url: string): Promise<GanttAssigneeResponse> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error('No se pudo verificar el equipo activo.');
  return response.json();
}

function usersForRoleKeys(roleKeys: string[], assignees: GanttAssignee[] = []) {
  return [...new Set(assignees.filter((person) => roleKeys.includes(person.roleKey)).map((person) => person.fullName))];
}


type AcceptanceReview = {
  id: string;
  unit_key: string;
  decision: 'accepted' | 'changes_requested';
  reviewer_profile_id: string;
  reviewer_name: string;
  comment: string;
  evidence_reference: string | null;
  created_at: string;
};

const date = new Intl.DateTimeFormat('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
const reviewDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' });

function stateLabel(state: 'verified' | 'pending' | 'blocked') {
  if (state === 'verified') return 'Completo';
  if (state === 'blocked') return 'Bloqueado';
  return 'Pendiente';
}

function sourceStatusLabel(status: GanttUnit['sourceStatus']) {
  if (status === 'N/D') return 'Sin revisión';
  if (status === 'PROVISIONAL') return 'Provisional';
  return 'Calculado';
}

const sourceStateLabels: Record<string,string> = { missing:'Sin documento', conflict:'Fuentes contradictorias', unavailable:'Consulta no disponible' };
const programStateLabels: Record<string,string> = { received:'Recibido · pendiente de aprobación', approved:'Aprobado para el período', missing:'Sin programa documentado', conflict:'Programas en conflicto', unavailable:'Consulta no disponible' };
const purchaseStateLabels: Record<string,string> = { awaiting_quote:'Por cotizar', awaiting_award:'Por adjudicar', awaiting_receipt:'Por recibir', ready_for_issue:'Listas para entrega', received:'Recibidas', closed:'Cerradas', cancelled:'Anuladas', canceled:'Anuladas' };

function cutoffLabel(value:string|null) {
  return value ? date.format(new Date(value+'T12:00:00')) : 'Sin fecha';
}
const evidenceNumber=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const amountLabel=(value:number|null|undefined)=>typeof value==='number'&&Number.isFinite(value)?evidenceNumber.format(value):'Sin respaldo';

function OperationalEvidence({unitKey,evidence}:{unitKey:string;evidence:GanttLiveEvidence|null}) {
  if(!['minas','compras','planta','finanzas'].includes(unitKey))return null;
  if(!evidence)return <p className="text-xs text-muted-foreground">No se pudo consultar el respaldo operacional de esta revisión.</p>;
  if(unitKey==='minas'){
    const m=evidence.minas;
    if(!m)return <p className="text-xs text-muted-foreground">Los respaldos de Minas requieren acceso al módulo Producción.</p>;
    return <div className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">Evidencia operacional · {cutoffLabel(evidence.day)}</h4><Link className="text-sm font-medium underline underline-offset-4" href="/dashboard/produccion/minas">Revisar cierre y programa</Link></div>
      <dl className="grid gap-3 sm:grid-cols-3">
        {([['Stock Minas–Planta',m.stock],['Estadísticas de producción',m.statistics]] as const).map(([label,source])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{source.state==='available'?cutoffLabel(source.end):sourceStateLabels[source.state]??'No disponible'}</dd>{source.file?<p className="mt-1 break-words text-xs text-muted-foreground">{source.file}</p>:null}{source.end&&source.end<evidence.day?<p className="text-xs text-muted-foreground">Corte anterior a la jornada.</p>:null}</div>)}
        <div><dt className="text-xs text-muted-foreground">Programa vigente al día</dt><dd className="mt-1 font-medium">{programStateLabels[m.program.state]??'No disponible'}</dd>{m.program.start&&m.program.end?<p className="mt-1 text-xs text-muted-foreground">{cutoffLabel(m.program.start)} – {cutoffLabel(m.program.end)}</p>:null}{m.program.source?<p className="break-words text-xs text-muted-foreground">{m.program.source}</p>:null}</div>
      </dl>
      {m.balance?<details className="rounded-md border px-3 py-2">
        <summary className="cursor-pointer font-medium">Balance Minas–Planta · {m.balance.balancedDays}/{m.balance.expectedDays} días con balance de fuente</summary>
        <p className="mt-2 text-xs text-muted-foreground">{cutoffLabel(m.balance.start)} – {cutoffLabel(m.balance.end)} · toneladas</p>
        <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {([['Stock inicial',m.balance.openingTons],['Extracción Peumo',m.balance.peumoTons],['Extracción Don Jaime',m.balance.donJaimeTons],['Transporte informado',m.balance.transportTons],['Consumo',m.balance.consumptionTons],['Ajustes de apertura',m.balance.adjustmentsTons],['Stock final informado',m.balance.closingTons],['Diferencia residual',m.balance.residualTons]] as const).map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{amountLabel(value)}</dd></div>)}
        </dl>
        {m.balance.exceptions.length>0?<div className="mt-3 border-t pt-2"><p className="font-medium">Excepciones del período ({m.balance.exceptions.length})</p><ul className="mt-1 space-y-1 text-xs">{m.balance.exceptions.map(item=><li key={item.date}>{cutoffLabel(item.date)} · {item.status==='source_balanced'?'Ajuste de apertura':item.status==='difference'?'Diferencia de balance':'Respaldo incompleto'}{item.adjustmentTons!==null&&item.adjustmentTons!==0?' · '+amountLabel(item.adjustmentTons)+' t':''}</li>)}</ul></div>:null}
        <p className="mt-2 text-xs text-muted-foreground">Conciliación documental, no recepción física independiente ni aprobación del ajuste.</p>
      </details>:null}
      <p className="text-xs text-muted-foreground">El corte y el programa son respaldo de revisión. Un borrador no habilita una comparación con plan aprobado ni acredita cumplimiento.</p>
    </div>;
  }
  if(unitKey==='planta'){
    const p=evidence.planta;
    if(!p)return <p className="text-xs text-muted-foreground">Los respaldos de Planta requieren acceso a Producción.</p>;
    return <div className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">Punto de partida · Planta</h4><Link className="text-sm font-medium underline underline-offset-4" href="/dashboard/produccion/planta-metalurgia#reportes-planta">Revisar reportes metalúrgicos</Link></div>
      {p.state==='available'?<><p>Último corte metalúrgico: <strong>{cutoffLabel(p.cutoff)}</strong>.</p><p>{amountLabel(p.days)} días con registros en el mes del corte · {amountLabel(p.shifts)} turnos identificados · {amountLabel(p.assayed)} con análisis reportado.</p>{p.cutoff&&p.cutoff<evidence.day?<p className="text-xs text-muted-foreground">Fuente anterior a la jornada. Actualizar reportes y conciliar consumo con Minas–Planta.</p>:null}</>:<p className="text-muted-foreground">{p.state==='missing'?'Sin corte metalúrgico registrado.':'Cobertura metalúrgica no verificable.'}</p>}
      <p className="text-xs text-muted-foreground">Los turnos con análisis no certifican el cierre de producción.</p>
    </div>;
  }
  if(unitKey==='finanzas'){
    const p=evidence.finanzas;
    if(!p)return <p className="text-xs text-muted-foreground">Los respaldos financieros requieren acceso a Finanzas.</p>;
    return <div className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">Punto de partida · Finanzas</h4><Link className="text-sm font-medium underline underline-offset-4" href="/dashboard/finanzas/compras">Conciliar OC, recepción, factura y pago</Link></div>
      {p.state==='available'?<p><strong>{amountLabel(p.observedRows)}</strong> registros de facturas Laudus con saldo pendiente en CLP, al momento de consulta.</p>:<p className="text-muted-foreground">No se pudo comprobar la exposición financiera observada.</p>}
      <p className="text-xs text-muted-foreground">Lectura de Laudus. No constituye una cuenta por pagar aprobada en MOTIL ni autoriza pagos. Conciliar factura, OC, recepción y pago.</p>
    </div>;
  }
  const p=evidence.compras;
  if(!p)return <p className="text-xs text-muted-foreground">Los respaldos de Compras requieren acceso al módulo Compras.</p>;
  return <div className="space-y-2 border-t pt-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">Seguimiento operacional · {cutoffLabel(evidence.day)}</h4><Link className="text-sm font-medium underline underline-offset-4" href="/dashboard/compras/flujo">Revisar flujo de compras</Link></div>
    {p.state==='available'?<><p>{p.total?.toLocaleString('es-CL')} solicitudes de origen operacional (todos los estados, no solo este período).{p.excludedUatRequests!==null&&p.excludedUatRequests>0?' '+amountLabel(p.excludedUatRequests)+' solicitudes de prueba excluidas.':''}</p>{p.stages.length?<dl className="flex flex-wrap gap-x-6 gap-y-2">{p.stages.map(stage=><div key={stage.status}><dt className="text-xs text-muted-foreground">{purchaseStateLabels[stage.status]??'Otro estado: '+stage.status}</dt><dd className="mt-1 font-medium tabular-nums">{stage.count.toLocaleString('es-CL')}</dd></div>)}</dl>:null}</>:<p className="text-muted-foreground">{p.state==='conflict'?'Hay solicitudes con estados contradictorios.':'No fue posible comprobar toda la cobertura de compras.'}</p>}
    <p className="text-xs text-muted-foreground">Una solicitud lista para entrega no es una entrega realizada; ninguna etapa sustituye el visto bueno del área.</p>
  </div>;
}

export default function GanttProgressPage() {
  const { user, loading, role } = useAuth();
  const [reviews, setReviews] = useState<AcceptanceReview[]>([]);
  const [milestoneReviews, setMilestoneReviews] = useState<MinasGanttReview[] | null>(null);
  const [operationalEvidence, setOperationalEvidence] = useState<GanttLiveEvidence | null>(null);
  const [reviewableUnitKeys, setReviewableUnitKeys] = useState<string[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const phase = currentPhase();
  const canViewRoster = ['superadmin', 'admin', 'manager'].includes(role || '');
  const { data: roster, error: rosterError } = useSWR<GanttAssigneeResponse>(
    user && canViewRoster ? '/api/gerencia/gantt/minas-assignees' : null,
    fetchAssignees,
    { revalidateOnFocus: true, dedupingInterval: 60_000 },
  );

  useEffect(() => {
    if (loading) return;
    if (!user) { setLoadingReviews(false); return; }
    let active = true;
    fetch('/api/gerencia/gantt-acceptance', { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'No fue posible cargar el Gantt.');
        if (!active) return;
        setReviews(Array.isArray(payload.reviews) ? payload.reviews : []);
        setOperationalEvidence(payload.operationalEvidence ?? null);
        setMilestoneReviews(Array.isArray(payload.milestoneReviews) ? payload.milestoneReviews : null);
        setReviewableUnitKeys(Array.isArray(payload.reviewableUnitKeys) ? payload.reviewableUnitKeys : []);
      })
      .catch((error) => { if (active) setLoadError(error instanceof Error ? error.message : 'No fue posible cargar el Gantt.'); })
      .finally(() => { if (active) setLoadingReviews(false); });
    return () => { active = false; };
  }, [loading, user]);

  const latestByUnit = useMemo(() => {
    const latest = new Map<string, AcceptanceReview>();
    for (const review of reviews) if (!latest.has(review.unit_key)) latest.set(review.unit_key, review);
    return latest;
  }, [reviews]);
  const displayUnits = useMemo(() => ganttUnits.map((unit): GanttUnit => {
    const latest = latestByUnit.get(unit.key);
    if (!latest) return unit;
    const state = latest.decision === 'accepted' ? 'verified' : 'blocked';
    const decisionLabel = latest.decision === 'accepted' ? 'Aceptada' : 'Correcciones solicitadas';
    const evidence = `${decisionLabel} por ${latest.reviewer_name} el ${reviewDate.format(new Date(latest.created_at))}. ${latest.comment}${latest.evidence_reference ? ` Evidencia: ${latest.evidence_reference}` : ''}`;
    return { ...unit, gates: unit.gates.map((gate) => gate.key === 'acceptance' ? { ...gate, state, evidence } : gate) };
  }), [latestByUnit]);
  const reviewedUnits = displayUnits.filter((unit) => unit.reviewedAt).length;
  const displayOverall = overallProgress(displayUnits);

  async function submitReview(event: FormEvent<HTMLFormElement>, unitKey: string, workItemKey?: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setSaving(workItemKey ?? unitKey);
    setFormError('');
    setFormSuccess('');
    try {
      const response = await fetch('/api/gerencia/gantt-acceptance', {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ unitKey, workItemKey, dueOn: formData.get('dueOn'), decision: formData.get('decision'), comment: formData.get('comment'), evidenceReference: formData.get('evidenceReference') }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'No se pudo guardar la revisión.');
      if (workItemKey) {
        setMilestoneReviews(current => [payload.review, ...(current ?? [])]);
      } else {
        setReviews(current => [payload.review, ...current]);
      }
      form.reset();
      setFormSuccess('Revisión guardada en el historial.');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'No se pudo guardar la revisión.');
    } finally { setSaving(null); }
  }

  if (loading || loadingReviews) return <div className="flex min-h-[50vh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-b-primary" /></div>;
  if (!user || loadError) return <div className="flex min-h-[50vh] items-center justify-center p-4"><Card className="max-w-md border-destructive/30 bg-destructive/5"><CardContent className="flex gap-3 p-4"><AlertCircle className="h-5 w-5 shrink-0 text-destructive" /><div><h2 className="font-semibold text-destructive">Acceso no disponible</h2><p className="mt-1 text-sm text-muted-foreground">{loadError || 'Inicia sesión para consultar el avance Gantt.'}</p></div></CardContent></Card></div>;

  return (
    <div className="space-y-6">
      <header className="border-b pb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Gerencia · Plan de trabajo</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Tareas y avances</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">El avance sin revisión no se interpreta como 0%; significa que aún falta revisar. Aquí puedes ver qué falta en cada área, quién lo revisa y cuál es el siguiente paso.</p>
        {reviewableUnitKeys.length ? <p className="mt-2 text-sm font-medium">Tu permiso de revisor está limitado a: Minas.</p> : null}
      </header>

      <section className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-2 xl:grid-cols-4">
        <div className="bg-card p-5"><p className="text-xs text-muted-foreground">Avance de áreas revisadas</p><p className="mt-1 text-3xl font-semibold tracking-tight">{displayOverall == null ? 'N/D' : `${displayOverall}%`}</p><p className="mt-1 text-xs text-muted-foreground">Promedio de las áreas que ya tienen una revisión.</p></div>
        <div className="bg-card p-5"><p className="text-xs text-muted-foreground">Etapa actual</p><p className="mt-1 text-xl font-semibold tracking-tight">{phase}</p><p className="mt-1 text-xs text-muted-foreground"></p></div>
        <div className="bg-card p-5"><p className="text-xs text-muted-foreground">Áreas revisadas</p><p className="mt-1 text-xl font-semibold tracking-tight">{reviewedUnits} de {displayUnits.length} áreas</p><p className="mt-1 text-xs text-muted-foreground">Las áreas sin revisión no se cuentan en el promedio.</p></div>
        <div className="bg-card p-5"><p className="text-xs text-muted-foreground">Cómo se calcula</p>{/* Regla de cálculo del modelo: 5 gates × 20%. La interfaz lo explica como cinco revisiones iguales. */}<p className="mt-1 text-xl font-semibold tracking-tight">5 revisiones iguales</p><p className="mt-1 text-xs text-muted-foreground">Archivos · Tareas · Permisos · Prueba · Visto bueno.</p></div>
      </section>

      <section className="overflow-hidden rounded-lg border bg-card" aria-label="Avance por área">
        <div className="border-b px-5 py-4"><h2 className="text-lg font-semibold">Áreas</h2><p className="text-sm text-muted-foreground">Revisa las tareas pendientes y el siguiente paso de cada área.</p></div>
        <div className="divide-y">
          {displayUnits.map((unit) => {
            const progress = unitProgress(unit);
            const progressLabel = progress == null ? 'N/D' : `${progress}%`;
            const verified = unit.gates.filter((gate) => gate.state === 'verified').length;
            const blocked = unit.gates.some((gate) => gate.state === 'blocked');
            const latest = latestByUnit.get(unit.key);
            const closedMilestones = unit.workItems?.filter(item =>
              milestoneReviews?.find(review => review.work_item_key === item.key)?.decision === 'accepted',
            ).length;
            const canReview = reviewableUnitKeys.includes(unit.key);
            const developmentTasks = developmentTasksForUnit(unit.key);
            return <article key={unit.key} className="space-y-4 px-5 py-5">
              <div className="grid gap-4 lg:grid-cols-[220px_1fr_100px] lg:items-center">
                <div><div className="flex items-center gap-2"><h3 className="font-semibold">{unit.name}</h3><span className="rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{sourceStatusLabel(unit.sourceStatus)}</span></div><p className="mt-1 text-xs text-muted-foreground">{unit.phase}</p><p className="mt-1 text-xs text-muted-foreground">{date.format(new Date(`${unit.startsOn}T12:00:00`))} → {date.format(new Date(`${unit.endsOn}T12:00:00`))}</p></div>
                <div><div className="mb-2 flex items-center justify-between gap-3 text-xs"><span className="text-muted-foreground">{verified} de 5 revisiones completas</span><span className="font-medium">{progress == null ? 'Sin revisión' : progressLabel}</span></div><Progress value={progress ?? 0} aria-label={progress == null ? `${unit.name}: sin evaluación` : `${unit.name}: ${progress}%`} /></div>
                <div className="text-right">{blocked ? <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3.5 w-3.5" />Bloqueado</span> : progress == null ? <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><CircleDashed className="h-3.5 w-3.5" />Sin revisión</span> : progress === 100 ? <span className="inline-flex items-center gap-1 text-xs font-medium"><CheckCircle2 className="h-3.5 w-3.5" />Completo</span> : <span className="inline-flex items-center gap-1 text-xs font-medium"><Clock3 className="h-3.5 w-3.5" />En curso</span>}</div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{unit.gates.map((gate) => <details key={gate.key} className="rounded-md border bg-muted/10 px-3 py-2"><summary className="cursor-pointer text-xs font-medium">{gate.label}<span className="ml-2 text-[10px] text-muted-foreground">{stateLabel(gate.state)}</span></summary><p className="mt-2 text-xs text-muted-foreground">{gate.evidence || 'Sin evidencia registrada todavía.'}</p></details>)}</div>
              <div className="grid gap-3 rounded-md bg-muted/25 px-4 py-3 text-sm md:grid-cols-2"><div><p className="text-xs font-medium text-muted-foreground">Siguiente paso</p><p className="mt-1">{unit.nextDelivery}</p></div><div><p className="text-xs font-medium text-muted-foreground">Qué lo detiene</p><p className="mt-1">{unit.blocker || 'Sin bloqueo registrado.'}</p></div></div>
              <OperationalEvidence unitKey={unit.key} evidence={operationalEvidence} />
              {developmentTasks.length ? <section className="space-y-3" aria-label={`Plan de programación de ${unit.name}`}>
                <div><h4 className="font-semibold">Plan de programación · {unit.name}</h4><p className="text-xs text-muted-foreground">{developmentTasks.length} tareas propuestas dentro de la etapa original. Las fuentes identificadas son un punto de partida: hay que verificar cada Excel antes de programar. Este plan no acredita avance, aceptación ni autoriza al worker autónomo.</p></div>
                <div className="grid gap-3 xl:grid-cols-2">{developmentTasks.map(task => <article key={task.key} className="rounded-md border p-3 text-xs">
                  <div className="flex items-start justify-between gap-3"><h5 className="text-sm font-medium">{task.title}</h5><span className="shrink-0 rounded-full border px-2 py-0.5 font-medium">{task.priority} · propuesta</span></div>
                  <p className="mt-2 text-muted-foreground"><span className="font-medium text-foreground">Clave:</span> {task.key}</p>
                  <p className="mt-1 text-muted-foreground"><span className="font-medium text-foreground">Fuente ({task.sourceState === 'metadata' ? 'metadatos identificados' : 'por confirmar'}):</span> {task.source}</p>
                  <p className="mt-1 text-muted-foreground"><span className="font-medium text-foreground">Depende de:</span> {task.dependsOn.length ? task.dependsOn.join(', ') : 'Inventario inicial'}</p>
                  <p className="mt-2 border-t pt-2 text-muted-foreground"><span className="font-medium text-foreground">Criterio verificable:</span> {task.criterion}</p>
                </article>)}</div>
              </section> : null}
                {unit.workItems?.length ? (
                  <section className="space-y-3" aria-label={`Tareas de ${unit.name}`}>
                    <div>
                      <h4 className="font-semibold">Hitos de desarrollo de {unit.name}</h4>
                      {milestoneReviews !== null ? <p className="text-sm font-medium">{closedMilestones} de {unit.workItems.length} hitos cerrados con respaldo</p> : null}
                      <p className="mt-1 text-xs text-muted-foreground">{unit.workPlanNote}</p>
                      {milestoneReviews === null ? <p className="mt-1 text-sm text-muted-foreground">Historial de hitos no disponible.</p> : null}
                      {formSuccess ? <p role="status" className="mt-1 text-sm text-emerald-700">{formSuccess}</p> : null}
                      {formError ? <p role="alert" className="mt-1 text-sm text-destructive">{formError}</p> : null}
                    </div>
                    <div className="grid gap-3 xl:grid-cols-2">
                      {unit.workItems.map((item) => {
                        const names = usersForRoleKeys(item.assigneeRoleKeys, roster?.assignees);
                        const history = (milestoneReviews ?? []).filter(review => review.work_item_key === item.key).slice(0, 5);
                        const current = history[0];
                        const dueOn = current?.due_on ?? item.endsOn;
                        const status = current?.decision === 'accepted' ? 'Cerrado'
                          : current?.decision === 'changes_requested' ? 'Con correcciones'
                          : item.state === 'blocked' ? 'Bloqueado'
                          : milestoneReviews === null ? 'Estado sin verificar' : 'Pendiente';
                        const overdue = milestoneReviews !== null && current?.decision !== 'accepted'
                          && dueOn < (operationalEvidence?.day ?? '');
                        return (
                          <article key={item.key} className="rounded-md border p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>{item.group ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{item.group}</p> : null}<h5 className="text-sm font-medium">{item.title}</h5></div>
                            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${item.state === 'blocked' ? 'border-destructive/40 text-destructive' : 'text-muted-foreground'}`}>
                              {status}{overdue ? ' · vencido' : ''}
                            </span>
                          </div>
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />Vence {cutoffLabel(dueOn)}{dueOn !== item.endsOn ? ` · fecha original ${cutoffLabel(item.endsOn)}` : ''}</p>
                          <p className="mt-2 flex items-start gap-1.5 text-xs"><UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span><span className="font-medium">Responsable:</span> {item.owner}</span></p>
                          <p className="mt-1 pl-5 text-xs text-muted-foreground"><span className="font-medium">Apoyan:</span> {item.contributors.join(' · ')}</p>
                          <p className="mt-1 pl-5 text-xs text-muted-foreground"><span className="font-medium">Usuarios activos vinculados:</span> {!canViewRoster ? 'La lista de usuarios no está disponible para tu cargo.' : rosterError ? 'No se pudo cargar la lista ahora.' : !roster ? 'Cargando usuarios…' : names.length ? names.join(' · ') : 'No hay usuarios asignados a estos cargos.'}</p>
                          <p className="mt-2 border-t pt-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">Aceptación:</span> {item.acceptance}</p>
                          {item.delivery ? <a className="mt-2 inline-block text-xs font-medium text-primary underline underline-offset-4" href={item.delivery.href}>{item.delivery.label}</a> : null}
                          {history.length ? <details className="mt-2 text-xs">
                            <summary className="cursor-pointer">Últimas revisiones · {current.reviewer_name}</summary>
                            <ul className="mt-2 space-y-2">{history.map(review => <li key={review.id}>
                              <p className="font-medium">{reviewDate.format(new Date(review.created_at))} · {review.decision === 'accepted' ? 'Cerrado' : 'Correcciones'}</p>
                              <p>{review.comment}</p>
                              {review.evidence_reference ? <p className="break-words">Respaldo {review.evidence_reference}</p> : null}
                            </li>)}</ul>
                          </details> : null}
                          {canReview && milestoneReviews !== null ? <details className="mt-2 text-xs">
                            <summary className="cursor-pointer font-medium">Revisar hito</summary>
                            <form key={current?.id ?? item.key} className="mt-2 grid gap-2" onSubmit={event => void submitReview(event, unit.key, item.key)}>
                              <label className="grid gap-1">Decisión<select name="decision" required defaultValue="" className="rounded border bg-background p-2">
                                <option value="" disabled>Selecciona una decisión</option><option value="accepted">Cerrar con respaldo</option><option value="changes_requested">Pedir correcciones</option>
                              </select></label>
                              <label className="grid gap-1">Fecha vigente<input type="date" name="dueOn" min={item.startsOn} defaultValue={dueOn} required className="rounded border bg-background p-2" /></label>
                              <label className="grid gap-1">Comentario<textarea name="comment" required minLength={10} maxLength={4000} className="rounded border bg-background p-2" /></label>
                              <label className="grid gap-1">Respaldo requerido al cerrar<input name="evidenceReference" maxLength={1000} className="rounded border bg-background p-2" /></label>
                              <Button size="sm" className="w-fit" type="submit" disabled={saving !== null}>{saving === item.key ? 'Guardando…' : 'Guardar revisión'}</Button>
                            </form>
                          </details> : null}
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                <p className="text-[11px] text-muted-foreground">Última revisión: {latest ? reviewDate.format(new Date(latest.created_at)) : unit.reviewedAt ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(unit.reviewedAt)) : 'pendiente'}.</p>
              {canReview ? <div className="rounded-lg border bg-card p-4 sm:p-5"><div><h4 className="font-semibold">Revisar Minas</h4><p className="mt-1 text-xs text-muted-foreground">Después de revisar los datos y sus respaldos, elige una decisión. MOTIL guardará quién revisó, cuándo y su comentario en el historial.</p></div>
                <form className="mt-4 grid gap-3" onSubmit={(event) => void submitReview(event, unit.key)}><div className="grid gap-3 sm:grid-cols-[220px_1fr]"><label className="grid gap-1 text-xs font-medium">Decisión<select name="decision" required defaultValue="" className="h-10 rounded-md border bg-background px-3 text-sm"><option value="" disabled>Elige después de revisar la evidencia</option><option value="accepted">Dar visto bueno</option>{/* La decisión guardada conserva el nombre del flujo: Solicitar correcciones. */}<option value="changes_requested">Pedir cambios</option></select></label><label className="grid gap-1 text-xs font-medium">Respaldo (opcional)<input name="evidenceReference" maxLength={1000} className="h-10 rounded-md border bg-background px-3 text-sm" placeholder="Enlace o nombre del documento" /></label></div><label className="grid gap-1 text-xs font-medium">Comentario<textarea name="comment" required minLength={10} maxLength={4000} rows={3} className="rounded-md border bg-background px-3 py-2 text-sm" placeholder="Resume qué revisaste y qué falta." /></label><div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={saving !== null}>{saving === unit.key ? 'Guardando…' : 'Guardar revisión'}</Button>{formSuccess ? <p role="status" className="text-sm text-emerald-700">{formSuccess}</p> : null}{formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}</div></form>
                {reviews.filter((review) => review.unit_key === unit.key).length ? <div className="mt-5 border-t pt-4"><h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Historial de revisiones</h5><ol className="mt-3 space-y-3">{reviews.filter((review) => review.unit_key === unit.key).map((review) => <li key={review.id} className="rounded-md border px-3 py-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{review.decision === 'accepted' ? 'Aceptada' : 'Correcciones solicitadas'}</strong><time className="text-xs text-muted-foreground">{reviewDate.format(new Date(review.created_at))}</time></div><p className="mt-1">{review.comment}</p>{review.evidence_reference ? <p className="mt-1 text-xs text-muted-foreground">Evidencia: {review.evidence_reference}</p> : null}<p className="mt-2 text-xs text-muted-foreground">Revisó {review.reviewer_name}</p></li>)}</ol></div> : null}
              </div> : null}
            </article>;
          })}
        </div>
      </section>
    </div>
  );
}

