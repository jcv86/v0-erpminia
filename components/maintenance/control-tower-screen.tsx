'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import useSWR from 'swr';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Gauge,
  Monitor,
  Pause,
  Play,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Radio,
  ShieldAlert,
  TimerReset,
  Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { StatePanel } from '@/components/ui/state-panel';
import { cn } from '@/lib/utils';
import { AVAILABILITY_EXCEPTION_LABELS } from '@/lib/maintenance/reported-availability-review.mjs';
import type { ReviewSummary } from '@/lib/maintenance/reported-availability-review.mjs';
import type { DailyRecoveryFocus } from '@/lib/maintenance/daily-recovery-focus.mjs';
import type { RecoveryCommitmentPayload } from '@/lib/maintenance/recovery-commitments.mjs';

class TowerRequestError extends Error {
  constructor(readonly status: number) {
    super('No fue posible cargar la Torre de Control');
  }
}

const fetcher = async (url: string) => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new TowerRequestError(response.status);
  const payload = await response.json().catch(() => null);
  if (!payload?.generatedAt || !payload?.summary) throw new TowerRequestError(502);
  return payload;
};

const slides = [
  { key: 'analysis', label: 'Análisis operacional', question: '¿Qué requiere atención ahora?', icon: Activity },
  { key: 'stopped', label: 'Equipos detenidos', question: '¿Qué equipos están detenidos y qué los bloquea?', icon: ShieldAlert },
  { key: 'preventive', label: 'Mantenciones preventivas', question: '¿Qué mantenciones están vencidas o próximas?', icon: TimerReset },
  { key: 'schedule', label: 'Programación de trabajos', question: '¿Qué trabajo está atrasado o debe ejecutarse ahora?', icon: CalendarDays },
  { key: 'fleet', label: 'Control general de flota', question: '¿Dónde está concentrada la atención de la flota?', icon: Gauge },
  { key: 'management', label: 'Indicadores de gestión', question: '¿Cómo está respondiendo el área de mantenimiento?', icon: BarChart3 },
] as const;

const finiteNumber = (value: unknown) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const number = (value: unknown, digits = 1) => {
  const parsed = finiteNumber(value);
  return parsed === null ? '—' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: digits }).format(parsed);
};

const percentage = (value: unknown) => {
  const parsed = finiteNumber(value);
  return parsed !== null && parsed >= 0 && parsed <= 100 ? parsed : null;
};

const SANTIAGO_TIME_ZONE = 'America/Santiago';

const dateTime = (value: unknown) => {
  if (!value) return 'Sin actualización';
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return 'Sin actualización';
  return parsed.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: SANTIAGO_TIME_ZONE });
};

const shortDate = (value: unknown, withYear = false) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '—';
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return '—';
  const [year, month, day] = value.split('-');
  return withYear ? `${day}/${month}/${year}` : `${day}/${month}`;
};

const ageLabel = (hours: unknown) => {
  const value = finiteNumber(hours);
  if (value === null || value < 0) return 'sin fecha';
  if (value < 1) return 'ahora';
  if (value < 24) return `hace ${number(value)} h`;
  return `hace ${Math.floor(value / 24)} d`;
};

const priorityLabel = (value: unknown) => {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return 'Sin prioridad';
  if (raw.startsWith('P1')) return 'Crítica';
  if (raw.startsWith('P2')) return 'Alta';
  if (raw.startsWith('P3')) return 'Media';
  if (raw.startsWith('P4')) return 'Baja';
  if (raw.startsWith('P5')) return 'Programable';
  if (raw === 'CRITICAL' || raw === 'CRITICA' || raw === 'CRÍTICA') return 'Crítica';
  if (raw === 'HIGH' || raw === 'ALTA') return 'Alta';
  if (raw === 'MEDIUM' || raw === 'MEDIA') return 'Media';
  if (raw === 'LOW' || raw === 'BAJA') return 'Baja';
  return String(value);
};

const statusLabel = (value: unknown) => {
  const status = String(value || '').toLowerCase();
  if (status === 'completed' || status === 'closed') return 'Terminada';
  if (status === 'in_progress' || status === 'in-progress') return 'En ejecución';
  if (status === 'paused') return 'Pausada';
  if (status === 'open' || status === 'assigned' || status === 'pending' || status === 'planned') return 'Pendiente';
  return value ? String(value) : 'Sin estado';
};

const sourceLabel = (source: unknown) => {
  if (!source) return 'Sin fuente';
  if (source === 'email') return 'Correo';
  if (source === 'whatsapp') return 'WhatsApp';
  if (source === 'canonical_status') return 'Estado confirmado';
  if (source === 'work_order') return 'OT';
  if (source === 'planning_master') return 'Planificación';
  return 'Maestro';
};

const signalText = (row: any) => {
  if (row.latestSignalSource === 'email') return row.emailIssue || row.emailWork || row.emailReportedStatus || 'Actualización por correo';
  if (row.latestSignalSource === 'whatsapp') return row.whatsappDescription || 'Actualización por WhatsApp';
  if (row.latestSignalSource === 'work_order') return row.openWorkOrderNumbers?.length ? `OT abiertas: ${row.openWorkOrderNumbers.join(', ')}` : 'Actualización de OT';
  return row.canonicalStatusReason || row.recommendedAction || row.planningObservations || row.currentReportedStatus || 'Sin novedad operacional reciente';
};

export default function MaintenanceControlTowerPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/maintenance/control-tower', fetcher, {
    refreshInterval: 60_000,
    revalidateOnFocus: true,
    shouldRetryOnError: (failure) => ![401, 403].includes(failure.status),
  });
  const [slideIndex, setSlideIndex] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [secondsToNext, setSecondsToNext] = useState(30);
  const [isPlaying, setIsPlaying] = useState(true);
  const [rotationKey, setRotationKey] = useState(0);
  const rotationMs = 30_000;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(media.matches);
    sync();
    media.addEventListener?.('change', sync);
    return () => media.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const startedAt = Date.now();
    const clock = window.setInterval(() => {
      setNow(new Date());
      if (!isPlaying) return;
      const elapsed = Date.now() - startedAt;
      setSecondsToNext(Math.max(1, Math.ceil((rotationMs - elapsed) / 1000)));
    }, 1000);
    if (!isPlaying) {
      setSecondsToNext(30);
      return () => window.clearInterval(clock);
    }
    const timer = window.setTimeout(() => {
      setSlideIndex((current) => (current + 1) % slides.length);
      setRotationKey((current) => current + 1);
    }, rotationMs);
    return () => {
      window.clearInterval(clock);
      window.clearTimeout(timer);
    };
  }, [isPlaying, rotationKey, slideIndex]);

  const goToSlide = (direction: -1 | 1) => {
    setSlideIndex((current) => (current + direction + slides.length) % slides.length);
    setRotationKey((current) => current + 1);
    setSecondsToNext(30);
  };

  const togglePlayback = () => {
    setIsPlaying((current) => !current);
    setRotationKey((current) => current + 1);
    setSecondsToNext(30);
  };

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
    } else {
      await document.exitFullscreen?.();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target instanceof Element
        && event.target.closest('button, a, input, textarea, select, [tabindex], [contenteditable]'))) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToSlide(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToSlide(1);
      } else if (event.code === 'Space') {
        event.preventDefault();
        togglePlayback();
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!mounted) return null;

  if (isLoading) {
    return createPortal(<StatePanel tone="loading" title="Cargando Torre de Control" className="fixed inset-0 z-[9999] min-h-screen bg-background" />, document.body);
  }

  const denied = error?.status === 401 || error?.status === 403;
  if (error && (!data || denied)) {
    return createPortal(
      <StatePanel tone="error" title={denied ? 'Acceso a la Torre de Control' : 'No se pudo cargar la Torre de Control'}
        description={error.status === 401 ? 'Tu sesión expiró.' : denied ? 'Se requiere acceso a Mantenimiento Operacional.' : 'No se pudo obtener una actualización del servidor.'}
        actions={error.status === 401
          ? <a className="rounded-md border border-border px-4 py-2" href="/auth/login?redirect=%2Fmonitor%2Fmantenimiento">Iniciar sesión</a>
          : <button type="button" className="rounded-md border border-border px-4 py-2" onClick={() => void mutate().catch(() => undefined)}>Reintentar</button>}
        className="fixed inset-0 z-[9999] min-h-screen bg-background" />, document.body);
  }

  const slide = slides[slideIndex];
  const SlideIcon = slide.icon;
  const refreshDelayed = now.getTime() - Date.parse(data?.generatedAt) > 120_000;

  return createPortal(
    <div className="motil-control-tower fixed inset-0 z-[9999] flex h-[100dvh] min-h-0 w-screen flex-col gap-2 overflow-hidden bg-[var(--tower-canvas)] p-3 text-[var(--tower-ink)] 2xl:p-4">
      <style>{`
        @media (max-height: 820px) {
          .motil-control-tower .tower-screen-heading { font-size: 1.75rem; line-height: 2rem; }
        }
        @media (max-height: 700px) {
          .motil-control-tower .tower-review-row > div { padding-top: 0.25rem; padding-bottom: 0.25rem; font-size: 0.875rem; }
          .motil-control-tower .tower-screen-heading { font-size: 1.5rem; line-height: 1.75rem; }
          .motil-control-tower .tower-topline { display: none; }
        }
      `}</style>
      <header className="grid shrink-0 gap-2 border-b border-[var(--tower-border)] pb-2 sm:gap-3 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <div className="hidden flex-wrap items-center gap-3 text-sm font-semibold uppercase tracking-[0.10em] text-[var(--tower-ink-muted)] sm:flex">
            <Monitor className="h-4 w-4" />
            Compañía Minera La Patagua · Mantenimiento
            <span className="rounded-full bg-[var(--tower-copper-soft)] px-3 py-1 text-sm font-semibold normal-case tracking-normal text-[var(--tower-copper)]">Solo lectura</span>
          </div>
          <div className="mt-1 flex items-center gap-2 sm:gap-3">
            <SlideIcon className="h-5 w-5 shrink-0 text-[var(--tower-copper)] sm:h-7 sm:w-7" />
            <h1 className="tower-screen-heading font-heading text-2xl font-semibold tracking-[-0.025em] sm:text-4xl 2xl:text-5xl">{slide.label}</h1>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--tower-border)] bg-[var(--tower-surface)] px-2 py-1 text-xs font-medium text-[var(--tower-ink-muted)] sm:px-3 sm:text-sm">Vista {slideIndex + 1} de {slides.length}</span>
          </div>
          <p className="tower-topline mt-2 hidden text-lg font-medium text-[var(--tower-ink-muted)] sm:block 2xl:text-xl">{slide.question}</p>
        </div>
        <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs text-[var(--tower-ink-muted)] sm:pl-28 sm:text-sm lg:min-w-[480px]">
          <img src="/brand/motil-wordmark.png" alt="MOTIL" width={2094} height={610} className="absolute left-0 top-1 hidden h-8 w-[100px] object-contain object-left sm:block" />
          <span>Hora Santiago</span><strong className="text-xl font-semibold tabular-nums text-[var(--tower-ink)]">{now.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: SANTIAGO_TIME_ZONE })}</strong>
          <span>Correo mantención</span><span>{dateTime(data?.freshness?.latestEmailAt)}</span>
          <span>WhatsApp vinculado</span><span>{dateTime(data?.freshness?.latestPublishedWhatsAppAt)}</span>
          <span>Actualización pantalla</span><span>{dateTime(data?.generatedAt)}</span>
        </div>
      </header>

      {(error || refreshDelayed) && (
        <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-[var(--tower-copper)] px-3 py-1 text-sm text-[var(--tower-copper)]">
          <span>{error ? 'Actualización interrumpida' : 'Actualización atrasada'}. Última lectura {dateTime(data?.generatedAt)}.</span>
          <button type="button" onClick={() => void mutate().catch(() => undefined)} className="font-semibold underline">Actualizar datos</button>
        </div>
      )}
      <section className="grid shrink-0 grid-cols-3 gap-px overflow-hidden rounded-lg border border-[var(--tower-border)] bg-[var(--tower-border)] md:grid-cols-5">
        <TopMetric tone="copper" icon={AlertTriangle} label="Atención" value={data?.summary?.attentionAssets} />
        <TopMetric tone="ink" icon={ShieldAlert} label={data?.dailyRecovery?.state==='available'?'Fuera de servicio · reportados hoy':'Detenciones con señal vigente'} value={data?.dailyRecovery?.state==='available'?data.dailyRecovery.reported:data?.summary?.stoppedAssets} />
        <TopMetric tone="green" icon={Wrench} label="Órdenes abiertas" value={data?.summary?.openWorkOrders} />
        <TopMetric tone="copper" icon={TimerReset} label="Preventivas vencidas" value={data?.summary?.preventiveOverdue} />
        <TopMetric
          tone="green"
          icon={Radio}
          label="Entradas por revisar"
          value={Number(data?.summary?.pendingEmailMatches || 0) + Number(data?.summary?.pendingWhatsAppInputs || 0)}
        />
      </section>

      <main
        key={slide.key}
        tabIndex={0}
        aria-label={slide.label}
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-lg border border-[var(--tower-border)] bg-[var(--tower-surface)]',
          !reduceMotion && 'animate-in fade-in duration-300',
        )}
      >
        {slide.key === 'analysis' ? <AnalysisSlide data={data} /> : null}
        {slide.key === 'stopped' ? <StoppedSlide data={data} /> : null}
        {slide.key === 'preventive' ? <PreventiveSlide data={data} /> : null}
        {slide.key === 'schedule' ? <ScheduleSlide data={data} /> : null}
        {slide.key === 'fleet' ? <FleetSlide data={data} /> : null}
        {slide.key === 'management' ? <ManagementSlide data={data} /> : null}
      </main>

      <footer className="z-10 shrink-0 border-t border-[var(--tower-border)] bg-[var(--tower-canvas)] pt-2 pb-1">
        <div className="grid items-center gap-3 text-sm text-[var(--tower-ink-muted)] lg:grid-cols-[1fr_auto_1fr]">
          <div className="hidden items-center gap-2 sm:flex">
            <Clock3 className="h-4 w-4" />
            {isPlaying ? <>Próxima vista en {secondsToNext} s</> : <>Rotación en pausa</>} · datos cada {data?.refreshSeconds || 60} s
          </div>
          <div className="flex items-center justify-center gap-2" aria-label="Controles de Torre de Control">
            <button type="button" onClick={() => goToSlide(-1)} aria-label="Vista anterior" title="Anterior · Flecha izquierda" className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--tower-border)] bg-[var(--tower-surface)] text-[var(--tower-ink)] transition hover:bg-[var(--tower-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tower-copper)]">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" onClick={togglePlayback} aria-label={isPlaying ? 'Pausar rotación' : 'Reanudar rotación'} title={isPlaying ? 'Pausar · Espacio' : 'Reproducir · Espacio'} className="inline-flex h-12 min-w-16 items-center justify-center rounded-full border border-[var(--tower-copper)] bg-[var(--tower-copper-soft)] px-4 text-[var(--tower-copper)] transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tower-copper)]">
              {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
            </button>
            <button type="button" onClick={() => goToSlide(1)} aria-label="Vista siguiente" title="Siguiente · Flecha derecha" className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--tower-border)] bg-[var(--tower-surface)] text-[var(--tower-ink)] transition hover:bg-[var(--tower-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tower-copper)]">
              <ChevronRight className="h-5 w-5" />
            </button>
            <button type="button" onClick={() => void toggleFullscreen()} aria-label="Pantalla completa" title="Pantalla completa · F" className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--tower-border)] bg-[var(--tower-surface)] text-[var(--tower-ink)] transition hover:bg-[var(--tower-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tower-copper)]">
              <Maximize2 className="h-5 w-5" />
            </button>
          </div>
          <div className="hidden items-center justify-end gap-4 text-right sm:flex">
            <div className="flex items-center gap-1.5" aria-label="Progreso de vistas">
              {slides.map((item, index) => (
                <span key={item.key} className={cn('h-1.5 rounded-full transition-[width] duration-300', index === slideIndex ? 'w-8 bg-[var(--tower-copper)]' : 'w-3 bg-[var(--tower-border)]')} />
              ))}
            </div>
            <span>{data?.summary?.activeAssets || 0}/{data?.summary?.canonicalAssets || 0} equipos con señal actual</span>
          </div>
        </div>
      </footer>
    </div>,
    document.body,
  );
}

function AnalysisSlide({ data }: { data: any }) {
  const attention = Array.isArray(data?.attentionRows) ? data.attentionRows : [];
  const signals = Array.isArray(data?.recentSignals) ? data.recentSignals : [];

  return (
    <div className="grid h-full min-h-0 gap-3 p-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)] xl:items-start">
      <Panel title="Prioridades activas" subtitle="Lo que requiere seguimiento inmediato.">
        <div className="divide-y divide-[var(--tower-border)]">
          {attention.slice(0, 6).map((row: any) => (
            <div key={row.canonicalAssetId} className="grid gap-3 py-4 first:pt-0 md:grid-cols-[1fr_auto] md:items-center">
              <div className="min-w-0">
                <p className="text-xl font-semibold leading-tight text-balance">{row.assetName}</p>
                <p className="mt-1 line-clamp-2 text-base leading-snug text-[var(--tower-ink-muted)]">{signalText(row)}</p>
              </div>
              <div className="flex items-center gap-3">
                <PriorityPill
                  label={row.reportedStopped ? 'Crítica' : row.priorityRank <= 2 ? 'Alta' : priorityLabel(row.planningPriority || 'Atención')}
                  critical={Boolean(row.reportedStopped || row.priorityRank <= 2)}
                />
                <span className="hidden text-sm text-[var(--tower-ink-muted)] 2xl:inline">
                  {row.site} · {sourceLabel(row.latestSignalSource)} · {ageLabel(row.latestSignalAgeHours)}
                </span>
              </div>
            </div>
          ))}
          {attention.length === 0 ? <EmptyState title="Sin prioridades activas" text="No hay equipos que requieran atención inmediata con evidencia vigente." /> : null}
        </div>
      </Panel>

      <Panel title="Señales recientes" subtitle="Últimas actualizaciones operacionales con origen identificado.">
        <div className="divide-y divide-[var(--tower-border)]">
          {signals.slice(0, 6).map((signal: any) => (
            <div key={`${signal.canonicalAssetId}-${signal.at}-${signal.source}`} className="grid gap-3 py-4 first:pt-0 md:grid-cols-[180px_1fr] md:items-start">
              <div className="flex items-center gap-2 text-base font-semibold">
                <SourceMark source={signal.source} />
                <span>{sourceLabel(signal.source)}</span>
                <span className="font-normal text-[var(--tower-ink-muted)]">· {dateTime(signal.at).split(',').at(-1)?.trim()}</span>
              </div>
              <div>
                <p className="line-clamp-2 text-base font-medium">{signal.text || 'Actualización registrada'}</p>
                <p className="mt-1 text-sm text-[var(--tower-ink-muted)]">{signal.assetName} · {signal.site || 'Sin faena'}</p>
              </div>
            </div>
          ))}
          {signals.length === 0 ? <EmptyState title="Sin señales recientes" text="No hay nuevas actualizaciones operacionales en la ventana vigente." /> : null}
        </div>
      </Panel>
    </div>
  );
}

function StoppedSlide({ data }: { data: any }) {
  const daily:DailyRecoveryFocus|null|undefined=data?.dailyRecovery;
  const commitments:RecoveryCommitmentPayload|undefined=data?.recoveryCommitments;
  const committed=commitments?.state==='available'?commitments.items.filter(item=>item.status!=='done'):[];
  const committedById=new Map(committed.map(item=>[item.recovery_asset_id,item]));
  const commitmentLabel=(assetId:string)=>{
    const item=committedById.get(assetId);
    return item?' · '+(item.dueState==='overdue'?'Vencido ':'Compromiso ')+shortDate(item.due_date)+' · '+item.assigneeName+(item.dependency?' · '+item.dependency.label:''):'';
  };
  const hasDaily=daily?.state==='available';
  const dailyEntries=hasDaily?daily.entries:[];
  const dailyIds=new Set(dailyEntries.map(item=>item.assetId));
  const history=daily?.history;
  const outcomes=history?.state==='available'?history.entries.filter(item=>item.state!=='still_reported'):[];
  const validated=outcomes.filter(item=>item.state==='available_validated');
  const reportedReturns=outcomes.filter(item=>item.state==='available_review');
  const uncertain=outcomes.filter(item=>item.state==='no_update'||item.state==='conflict_or_unknown');
  const legacy=Array.isArray(data?.stoppedRows)?data.stoppedRows:[];
  const canonicalById=new Map<string,string|null>((Array.isArray(data?.rows)?data.rows:[]).map((row:any)=>[String(row.canonicalAssetId),row.canonicalStatus||null]));
  const otherRows=legacy.filter((row:any)=>!dailyIds.has(String(row.canonicalAssetId)));
  const rows=[
    ...dailyEntries.map(item=>[
      item.name,item.mine||'Faena por conciliar',canonicalById.get(item.assetId)||'Sin confirmación registrada',
      'Fuera de servicio informado · '+shortDate(daily?.date,true)+(item.observedSince?' · desde '+shortDate(item.observedSince):''),
      item.orderCount===null?'Por comprobar':item.orderNumbers.join(', ')||(item.orderCount?'OT candidata':'Sin OT identificada'),
      item.label+' · '+item.owner+' · '+item.nextAction+
        ((item.activityReviewOrders??0)>0?' · '+item.activityReviewOrders+' OT sin nuevo registro ≥48 h':'')+
        ((item.reservationOrders??0)>0?' · '+item.reservationOrders+' OT con reserva por entregar':'')+
        ((item.overduePurchases??0)>0?' · '+item.overduePurchases+' compras atrasadas':'')+commitmentLabel(item.assetId),
    ]),
    ...otherRows.map((row:any)=>[
      row.assetName,row.site,row.canonicalStatus || 'Sin confirmación registrada',
      (row.currentReportedStatus||signalText(row))+' · '+ageLabel(row.latestSignalAgeHours),
      row.openWorkOrderNumbers?.join(', ')||'Sin OT identificada',
      row.partsPending?'Repuesto pendiente informado · revisar con Mantenimiento':'Comprobar condición y avance · Mantenimiento',
    ]),
  ];
  const review: ReviewSummary | undefined = data?.availabilityReview;
  const reportedStops = review?.totals && review.mines.reduce((count, mine) => count + (mine.reportedUnavailable ?? 0), 0);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      <div className="grid gap-px overflow-hidden rounded-md border bg-border md:grid-cols-4">
        {hasDaily?<><SmallMetric label="Reportados fuera de servicio hoy" value={daily.reported}/>
          <SmallMetric label="Sin OT activa identificada" value={daily.withoutOrder}/>
          <SmallMetric label="OT candidatas por validar" value={daily.linkReview}/>
          <SmallMetric label="Detalle por comprobar" value={daily.unresolved}/></>:<>
          <SmallMetric label="Detenciones con señal vigente" value={data?.summary?.stoppedAssets}/>
          <SmallMetric label="Críticos con OT" value={data?.summary?.criticalOpenWorkOrders}/>
          <SmallMetric label="OT abiertas" value={data?.summary?.openWorkOrders}/>
          <SmallMetric label="Repuestos pendientes" value={data?.summary?.partsPendingAssets}/>
        </>}
      </div>
      {hasDaily?<p className="px-2 text-sm text-[var(--tower-ink-muted)]">Corte {shortDate(daily.date,true)} · focos de revisión del detalle consultado, no causas confirmadas de detención. {(daily.unresolved??0)>0?number(daily.unresolved,0)+' equipos sin detalle completo. ':''}{otherRows.length>0?'Incluye otras señales vigentes.':''}</p>:null}
      {!hasDaily&&reportedStops != null && !!review?.cutoff && (
        <p className="rounded-md border border-[var(--tower-border)] bg-[var(--tower-surface-muted)] px-4 py-2 text-sm text-[var(--tower-ink)]">
          Equipos informados como detenidos en el corte del {shortDate(review.cutoff, true)}: {number(reportedStops, 0)}.
        </p>
      )}
      {history?.state==='available'?<div className="space-y-1 px-2 text-sm text-[var(--tower-ink-muted)]">
        <p>Seguimiento 7 días: {number(validated.length,0)} disponibles en reporte validado · {number(reportedReturns.length,0)} disponibles informados por validar · {number(uncertain.length,0)} sin actualización o por conciliar.{(history.hiddenCount??0)>0?' '+number(history.hiddenCount,0)+' sin detalle.':''}</p>
        {outcomes.length>0?<p className="break-words">{outcomes.slice(0,4).map(item=>item.name+' · '+(item.state==='available_validated'?'Reporte validado':item.state==='available_review'?'Por validar':item.state==='no_update'?'Sin reporte de hoy':'Por conciliar')).join(' | ')}{outcomes.length>4?' · '+(outcomes.length-4)+' más':''}</p>:null}
      </div>:null}
      {history?.state==='unavailable'?<p className="px-2 text-sm text-[var(--tower-ink-muted)]">Seguimiento histórico no comprobado.</p>:null}
      {commitments?.state==='available'?<div className="space-y-1 px-2 text-sm text-[var(--tower-ink-muted)]">
        {(commitments.unverifiedCount??0)>0?<p>{number(commitments.unverifiedCount,0)} compromisos requieren validar la OT; no incluidos en los indicadores.</p>:null}
        <p className="font-medium">Compromisos: {number(commitments.metrics.open,0)} abiertos · {number(commitments.metrics.overdue,0)} vencidos · {number(commitments.metrics.confirmed,0)} retornos confirmados.</p>
        <p>Fecha original: {commitments.metrics.original?.due?commitments.metrics.original.onTime+'/'+commitments.metrics.original.due:'Sin base'} a tiempo · fecha vigente: {commitments.metrics.current?.due?commitments.metrics.current.onTime+'/'+commitments.metrics.current.due:'Sin base'} · {number(commitments.metrics.reprogrammed,0)} reprogramados.</p>
        {committed.filter(item=>!dailyIds.has(item.recovery_asset_id)).length>0?<p className="break-words">Otros compromisos activos: {committed.filter(item=>!dailyIds.has(item.recovery_asset_id)).slice(0,4).map(item=>item.assetName+' · '+shortDate(item.due_date)+' · '+item.assigneeName).join(' | ')}</p>:null}
      </div>:null}
      {commitments?.state==='unavailable'?<p className="px-2 text-sm text-[var(--tower-ink-muted)]">Compromisos no comprobados.</p>:null}
      <Panel title="Recuperación de equipos" subtitle="Estado confirmado, última señal y próxima revisión por área">
        {rows.length === 0?<div className="flex min-h-40 flex-col items-center justify-center rounded-md border border-[var(--tower-border)] bg-[var(--tower-surface-muted)] p-6 text-center" role="status">
          {hasDaily&&daily.reported===0&&data?.summary?.stoppedAssets === 0?<><CheckCircle2 className="h-9 w-9 text-emerald-600 dark:text-emerald-300" aria-hidden="true"/><p className="text-xl font-semibold text-[var(--tower-ink)]">Sin detenciones vigentes reportadas en las fuentes consultadas</p></>:<><p className="text-xl font-semibold text-[var(--tower-ink)]">Sin datos suficientes</p><p className="mt-2 text-sm text-[var(--tower-ink-muted)]">No hay evidencia suficiente para confirmar el estado de detenciones.</p></>}
          <p className="mt-2 max-w-xl text-sm text-[var(--tower-ink-muted)]">La ausencia de registros no confirma que toda la flota esté operativa.</p>
        </div>:<DataTable
            headers={['Equipo','Faena','Estado confirmado','Última señal','OT','Siguiente acción / área']}
            columnTemplate="1.8fr .75fr 1.15fr 1.45fr .65fr 1.2fr"
            rows={rows.slice(0, 8)}
          />}
        {rows.length>8?<p className="px-3 py-2 text-sm text-[var(--tower-ink-muted)]">Mostrando 8 de {rows.length} equipos con detalle.</p>:null}
      </Panel>
    </div>
  );
}

function PreventiveSlide({ data }: { data: any }) {
  const rows = Array.isArray(data?.preventiveRows) ? data.preventiveRows : [];
  const statusCounts = rows.reduce((acc: { overdue: number; dueSoon: number; review: number; monitored: number }, row: any) => {
    const status = String(row.reportedMpStatus || '');
    if (/vencid/i.test(status) || (row.remainingMeter != null && Number(row.remainingMeter) <= 0)) acc.overdue += 1;
    else if (/pr[oó]xim/i.test(status)) acc.dueSoon += 1;
    else if (/revisar fecha/i.test(status)) acc.review += 1;
    else acc.monitored += 1;
    return acc;
  }, { overdue: 0, dueSoon: 0, review: 0, monitored: 0 });
  const preventiveStatusRows = [
    { label: 'Vencidas', value: statusCounts.overdue, tone: 'critical' as const },
    { label: 'Próximas', value: statusCounts.dueSoon, tone: 'copper' as const },
    { label: 'Fecha por revisar', value: statusCounts.review, tone: 'ink' as const },
    { label: 'En seguimiento', value: statusCounts.monitored, tone: 'green' as const },
  ];

  return (
    <div className="grid h-full min-h-0 gap-3 p-3 xl:grid-cols-[1.35fr_.65fr] xl:[&>section]:min-h-0">
      <Panel title="Mantenciones preventivas" subtitle="Control por horas o kilómetros con información vigente">
        <div className="grid gap-px overflow-hidden rounded-md border bg-border md:grid-cols-4">
          <SmallMetric label="Vencidas" value={data?.summary?.preventiveOverdue} />
          <SmallMetric label="Próximas" value={data?.summary?.preventiveDueSoon} />
          <SmallMetric label="Revisar fecha" value={data?.summary?.preventiveDateReview} />
          <SmallMetric label="Equipos con base" value={data?.summary?.preventiveTracked} />
        </div>
        <div className="mt-2">
          <DataTable
            headers={['Equipo', 'Faena', 'Control por', 'Lectura', 'Próxima mantención', 'Estado preventivo']}
            columnTemplate="1.5fr .9fr .65fr .8fr .85fr 1.25fr"
            rows={rows.slice(0, 8).map((row: any) => [
              row.assetName,
              row.site,
              row.meterUnit || '—',
              row.currentMeter == null ? '—' : number(row.currentMeter),
              row.nextDueMeter == null ? '—' : number(row.nextDueMeter),
              row.reportedMpStatus || priorityLabel(row.planningPriority) || 'Sin estado',
            ])}
          />
        </div>
      </Panel>

      <Panel title="Estado de las preventivas" subtitle="Distribución real de los equipos con seguimiento vigente">
        <StatusBars rows={preventiveStatusRows} total={rows.length} />
        <div className="mt-2 grid gap-1">
          <BasisRow label="Horas" value={data?.lifecycle?.preventiveBasis?.hours || 0} />
          <BasisRow label="Kilómetros" value={data?.lifecycle?.preventiveBasis?.km || 0} />
          <BasisRow label="Anual" value={data?.lifecycle?.preventiveBasis?.annual || 0} />
          <BasisRow label="Otro tipo de control" value={data?.lifecycle?.preventiveBasis?.other || 0} />
        </div>
        <div className="mt-2 rounded-md border border-amber-500/25 bg-amber-500/5 p-4">
          <p className="text-base font-semibold">Plan preventivo vigente</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {data?.lifecycle?.approvedPreventiveSchedules || 0} planes activos · {String(data?.lifecycle?.approvedPreventiveSchedulesBasis || 'Sin información suficiente').replace('Sin base canónica', 'Sin información suficiente')}
          </p>
        </div>
      </Panel>
    </div>
  );
}

function ScheduleSlide({ data }: { data: any }) {
  const rows = Array.isArray(data?.workOrders) ? data.workOrders : [];
  const planned = Array.isArray(data?.weeklyPlanning?.rows) ? data.weeklyPlanning.rows : [];
  const today = String(data?.coordination?.today || '');
  const tomorrow = String(data?.coordination?.tomorrow || '');
  const open = rows
    .filter((row: any) => !['completed', 'closed', 'cancelled', 'canceled'].includes(String(row.status).toLowerCase()))
    .sort((a: any, b: any) => {
      const rank = (row: any) => row.overdue ? 0 : row.scheduledDate === today ? 1 : row.scheduledDate === tomorrow ? 2 : 3;
      return rank(a) - rank(b) || String(a.scheduledDate || '').localeCompare(String(b.scheduledDate || ''));
    });
  const plannedActive = planned.filter((row: any) => !['Finalizado', 'Reportado finalizado'].includes(String(row.stage || '')));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      <div className="grid gap-px overflow-hidden rounded-md border bg-border md:grid-cols-6">
        <SmallMetric label="Planificados" value={data?.summary?.weeklyPlannedWorks} />
        <SmallMetric label="Para hoy" value={data?.summary?.weeklyPlannedToday} />
        <SmallMetric label="Para mañana" value={data?.summary?.weeklyPlannedTomorrow} />
        <SmallMetric label="Sin OT" value={data?.summary?.weeklyPlannedUnlinked} />
        <SmallMetric label="OT abiertas" value={data?.summary?.openWorkOrders} />
        <SmallMetric label="Por revisar" value={data?.summary?.weeklyPlannedReview} />
      </div>
      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[1.2fr_.8fr]">
        <Panel
          title="Programa de ejecución"
          subtitle={`Plan semanal oficial · ${data?.weeklyPlanning?.sourceCount || 0} fuente(s) vigentes · planificación recibida de Ariel · no crea OT automáticamente`}
        >
          {plannedActive.length ? (
            <DataTable
              headers={['Fecha', 'Mina', 'Equipo', 'Trabajo', 'Responsable', 'Estado', 'OT']}
              columnTemplate=".65fr .8fr 1.25fr 1.8fr 1.1fr .9fr .75fr"
              rows={plannedActive.slice(0, 8).map((row: any) => [
                shortDate(row.plannedDate),
                row.mine,
                row.assetLabel,
                row.title,
                row.assignedName || 'Sin responsable',
                row.stage,
                row.linkedWorkOrderNumber || '—',
              ])}
            />
          ) : (
            <EmptyState title="Sin trabajos planificados vigentes" text="No hay filas activas en las fuentes semanales oficiales." />
          )}
        </Panel>
        <Panel
          title="Órdenes en ejecución"
          subtitle={`OT canónicas · Mañana por confirmar: ${data?.summary?.dueTomorrowNotReadyWorkOrders || 0} · stock informado de insumos de OT ${dateTime(data?.inventory?.latestAt)} · reservas de Bodega por separado`}
        >
          {open.length ? (
            <DataTable
              headers={['OT', 'Fecha', 'Equipo', 'Etapa', 'Preparación']}
              columnTemplate=".8fr .65fr 1.35fr 1.1fr 1.2fr"
              rows={open.slice(0, 8).map((row: any) => [
                row.workOrderNumber,
                shortDate(row.scheduledDate),
                row.assetName,
                `${row.overdue ? 'Vencida · ' : row.scheduledDate === today ? 'Hoy · ' : row.scheduledDate === tomorrow ? 'Mañana · ' : ''}${row.lifecycleStage || statusLabel(row.status)}`,
                row.executionReadiness || 'Por confirmar',
              ])}
            />
          ) : (
            <EmptyState title="Sin OT abiertas" text="La planificación puede existir sin haberse convertido aún en una OT." />
          )}
        </Panel>
      </div>
      <div className="grid gap-2 md:grid-cols-4">
        <BasisRow label="Fuentes semanales vigentes" value={data?.weeklyPlanning?.sourceCount || 0} />
        <BasisRow label="Insumos de OT vinculados a Bodega" value={data?.inventory?.matchedCanonicalSkus || 0} />
        <BasisRow label="Insumos de OT con stock disponible" value={data?.inventory?.positiveStockSkus || 0} />
        <BasisRow label="Insumos de OT por revisar" value={data?.inventory?.conflictedSkus || 0} />
      </div>
    </div>
  );
}

function FleetSlide({ data }: { data: any }) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const management = data?.management || {};
  const sites = useMemo(() => {
    const map = new Map<string, { total: number; stopped: number; operational: number; unknown: number; attention: number }>();
    for (const row of rows) {
      const site = row.site || 'Sin faena';
      const entry = map.get(site) || { total: 0, stopped: 0, operational: 0, unknown: 0, attention: 0 };
      entry.total++;
      if (row.reportedStopped) entry.stopped++;
      else if (/^(operativ[oa]|en servicio|disponible|funcionando|working|running)$/i.test(String(row.currentReportedStatus || '').trim())) entry.operational++;
      else entry.unknown++;
      if (row.openWorkOrders > 0 || row.priorityRank <= 2 || row.partsPending) entry.attention++;
      map.set(site, entry);
    }
    return [...map.entries()].map(([label, item]) => ({ label, ...item })).sort((a, b) => b.total - a.total);
  }, [rows]);

  const review: ReviewSummary | undefined = data?.availabilityReview;

  const reportedAvailability = management.availabilityMethod === 'reported_snapshot_v1'
    ? percentage(management.availabilityPct)
    : null;
  const reportedCoverage = management.availabilityMethod === 'reported_snapshot_v1'
    ? percentage(management.availabilityCoveragePct)
    : null;

  return (
    <div className="grid min-h-full items-start gap-3 p-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]">
      <Panel title="Control general de flota" subtitle="Reportes por faena y estado actual de los equipos"
        action={<Link className="shrink-0 text-sm font-semibold text-[var(--tower-copper)] underline underline-offset-4"
          href={review?.cutoff
            ? `/dashboard/mantenimiento/disponibilidad/revision?corte=${encodeURIComponent(review.cutoff)}`
            : '/dashboard/mantenimiento/disponibilidad/revision'}>Revisar excepciones</Link>}>
        <AvailabilityReviewPanel review={review} certified={reportedAvailability !== null} />
        {review?.publicationAllowed && reportedAvailability !== null ? (
          <div className="mb-3 grid gap-3 rounded-lg border border-[var(--tower-copper)]/30 bg-[var(--tower-copper-soft)] p-4 md:grid-cols-[1.4fr_.8fr_.8fr_.8fr]">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.08em] text-[var(--tower-ink-muted)]">Don Jaime · disponibilidad reportada</p>
              <p className="mt-1 text-4xl font-semibold tabular-nums text-[var(--tower-copper)]">{number(reportedAvailability, 1)}%</p>
              <p className="mt-1 text-sm text-[var(--tower-ink-muted)]">Snapshot diario · no equivale a disponibilidad horaria</p>
            </div>
            <div>
              <p className="text-sm text-[var(--tower-ink-muted)]">Cobertura</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{reportedCoverage === null ? '—' : `${number(reportedCoverage, 1)}%`}</p>
            </div>
            <div>
              <p className="text-sm text-[var(--tower-ink-muted)]">Indisponibles</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{number(management.availabilityCurrentUnavailable, 0)}</p>
            </div>
            <div>
              <p className="text-sm text-[var(--tower-ink-muted)]">Último corte</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{shortDate(management.availabilityLatestDate)}</p>
            </div>
          </div>
        ) : null}

        {sites.length === 0 ? <EmptyState title="Sin equipos clasificados por mina" text="No hay registros con fuente suficiente." /> : null}
        <div className="mt-3">
          <p className="mb-2 text-sm font-semibold text-[var(--tower-ink-muted)]">Estado actual de flota · Sin % derivado de este snapshot</p>
          <div className="space-y-1.5">
            {sites.slice(0, 8).map(site => (
              <div key={site.label} className="tower-detail-row rounded-md border border-border/60 px-3 py-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-base font-semibold">{site.label}</span>
                  <span className="text-sm text-[var(--tower-ink-muted)]">{site.total} equipos registrados</span>
                </div>
                <div className="mt-1 flex h-2 overflow-hidden rounded bg-muted">
                  <div className="bg-[var(--tower-green)]" style={{ width: String(site.total ? site.operational / site.total * 100 : 0) + '%' }} />
                  <div className="bg-destructive/80" style={{ width: String(site.total ? site.stopped / site.total * 100 : 0) + '%' }} />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-[var(--tower-ink-muted)]">
                  <span>{site.operational} operativos reportados</span><span>{site.stopped} detenidos</span><span>{site.unknown} sin estado confirmado</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Panel>
      <div className="grid min-w-0 gap-3">
        {!!review?.exceptions.length && (
          <Panel title={`Excepciones de reportes · ${number(review.exceptionCount, 0)}`}>
            <DataTable essential headers={['Faena', 'Equipo o fuente', 'Por revisar']} columnTemplate=".85fr 1.6fr 1fr"
              rows={review.exceptions.map(item => [item.mine, item.assetName, AVAILABILITY_EXCEPTION_LABELS[item.reason]])} />
          </Panel>
        )}
        <Panel title="Equipos que requieren atención" subtitle="Prioridad, OT, repuestos y señal reciente">
          <DataTable headers={['Equipo', 'Faena', 'Prioridad', 'OT', 'Repuestos', 'Fuente']} columnTemplate="1.55fr .9fr .9fr .55fr 1fr .85fr"
            rows={(data?.attentionRows || []).slice(0, 5).map((row: any) => [
              row.assetName, row.site, row.reportedStopped ? 'Detenido' : priorityLabel(row.planningPriority || 'Atención'),
              number(row.openWorkOrders, 0), row.partsPending ? 'Pendiente' : '—', sourceLabel(row.latestSignalSource),
            ])} />
        </Panel>
      </div>
    </div>
  );
}

function AvailabilityReviewPanel({ review, certified }: { review?: ReviewSummary; certified: boolean }) {
  if (!review || review.status === 'unavailable') return (
    <div className="mb-3 rounded-lg border border-dashed p-3 text-base text-[var(--tower-ink-muted)]">
      Revisión de disponibilidad no disponible · No se publica un porcentaje sin comprobar las fuentes.
    </div>
  );
  if (review.status === 'no_data') return (
    <div className="mb-3 rounded-lg border border-dashed p-3 text-base text-[var(--tower-ink-muted)]">
      Sin reportes diarios recientes · Disponibilidad N/D.
    </div>
  );
  const totals = review.totals;
  return (
    <div className="mb-3">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-base font-semibold">Revisión de disponibilidad por faena</p>
          <p className="text-sm text-[var(--tower-ink-muted)]">Corte {shortDate(review.cutoff, true)}{review.status === 'stale' ? ' · Pendiente el corte de hoy' : ''}</p>
        </div>
        {(!review.publicationAllowed || !certified) && <p className="text-lg font-semibold text-[var(--tower-copper)]">Disponibilidad N/D · {review.publicationAllowed ? "Sin base publicada" : "En revisión"}</p>}
      </div>
      <DataTable essential headers={['Faena y estado informado', 'Identificados', 'Sin identidad', 'Por ubicar', 'Sin reporte']} columnTemplate="2fr 1fr .8fr .8fr .8fr"
        rows={review.mines.map(mine => [
          <div key={mine.mine}>
            <p className="font-semibold">{mine.mine}</p>
            <p className="text-sm text-[var(--tower-ink-muted)]">
              {mine.state === 'source_conflict' && 'Versiones en conflicto'}
              {mine.state === 'no_source' && (mine.latestReportDate
                ? `Último reporte ${shortDate(mine.latestReportDate, true)}`
                : 'Sin fuente del corte')}
              {mine.state === 'empty' && 'Sin filas reportadas'}
              {(mine.state === 'approved' || mine.state === 'review_required')
                && `${number(mine.reportedAvailable, 0)} op. · ${number(mine.reportedUnavailable, 0)} det. · ${number(mine.standby, 0)} en espera`}
              {!!mine.unknown && ` · ${number(mine.unknown, 0)} sin estado`}
            </p>
          </div>,
          mine.reported ? `${number(mine.matched, 0)}/${number(mine.reported, 0)}` : '—',
          number(mine.identityPending, 0), number(mine.locationPending, 0), number(mine.missingBase, 0),
        ])} />
      {totals?.reported != null && totals.reported > 0 && totals.matched != null ? (
        <p className="mt-2 text-base font-semibold tabular-nums">{number(totals.matched, 0)} de {number(totals.reported, 0)} equipos identificados ({number(totals.matched / totals.reported * 100, 1)}%) · {number(totals.reviewPending, 0)} filas en revisión{totals.rejected ? ` · ${number(totals.rejected, 0)} rechazadas` : ''}</p>
      ) : <p className="mt-2 text-sm text-[var(--tower-ink-muted)]">{totals ? 'El corte no contiene equipos informados.' : 'Cobertura total pendiente de contar con una fuente por faena para el mismo corte.'}</p>}
      <p className="mt-1 text-sm text-[var(--tower-ink-muted)]">«Sin reporte» indica equipos esperados en la base que no aparecen en el reporte de la faena.</p>
    </div>
  );
}

function ManagementSlide({ data }: { data: any }) {
  const management = data?.management || {};
  const coordination = Array.isArray(data?.coordination?.byAssignee) ? data.coordination.byAssignee : [];
  const completed = Number(data?.summary?.completedWorkOrders || 0);
  const open = Number(data?.summary?.openWorkOrders || 0);
  const total = completed + open;
  const preventive = Number(management.preventiveCompleted || 0);
  const corrective = Number(management.correctiveCompleted || 0);
  const workMixTotal = preventive + corrective;

  return (
    <div className="grid h-full min-h-0 gap-3 p-3 xl:grid-cols-[1fr_1fr]">
      <Panel title="Indicadores de gestión" subtitle="Sólo cifras calculadas desde órdenes registradas">
        <div className="grid gap-3 md:grid-cols-4">
          <ManagementMetric label="Órdenes abiertas" value={number(data?.summary?.openWorkOrders, 0)} detail={open ? `${data?.summary?.overdueOpenWorkOrders || 0} vencidas` : 'Sin órdenes abiertas'} />
          <ManagementMetric label="Órdenes cerradas" value={number(data?.summary?.completedWorkOrders, 0)} detail={total ? `${total} registradas en total` : 'Sin órdenes en este resumen'} />
          <ManagementMetric label="En ejecución" value={data?.summary?.inProgressOpenWorkOrders ?? '—'} detail="Abiertas iniciadas o pausadas" />
          <ManagementMetric label="Sin responsable" value={data?.summary?.unassignedOpenWorkOrders ?? '—'} detail="Órdenes abiertas" />
        </div>
        <div className="mt-2 grid gap-2 xl:grid-cols-[1.1fr_.9fr]">
          <WorkOrderProgress completed={completed} open={open} />
          <HoursComparison planned={management.plannedHoursCompleted} actual={management.actualHoursCompleted} />
        </div>
      </Panel>

      <Panel title="Coordinación del equipo" subtitle="Carga abierta real por responsable">
        <AssigneeLoadChart rows={coordination.slice(0, 4)} />
        <div className="mt-2">
          <WorkMixChart preventive={preventive} corrective={corrective} />
        </div>
      </Panel>
    </div>
  );
}

function AssigneeLoadChart({ rows }: { rows: any[] }) {
  if (!rows.length) return <EmptyState title="Sin carga abierta" text="No hay órdenes abiertas asignadas para graficar." />;
  const maxOpen = Math.max(...rows.map((row) => Number(row.open || 0)), 1);
  return (
    <div className="space-y-2">
      {rows.map((row) => {
        const open = Number(row.open || 0);
        const overdue = Number(row.overdue || 0);
        const highCritical = Number(row.highCritical || 0);
        return (
          <div key={row.assignee}>
            <div className="mb-1.5 flex items-end justify-between gap-4">
              <div className="min-w-0">
                <p className="whitespace-normal break-words text-base font-semibold">{row.assignee}</p>
                <p className="mt-0.5 text-sm text-[var(--tower-ink-muted)]">
                  {overdue} vencidas · {row.dueToday || 0} hoy · {row.dueTomorrow || 0} mañana · {highCritical} alta/crítica
                </p>
              </div>
              <span className="text-2xl font-semibold tabular-nums">{open}</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-[var(--tower-surface-muted)]">
              <div className="h-full rounded-full bg-[var(--tower-copper)]" style={{ width: `${(open / maxOpen) * 100}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function WorkMixChart({ preventive, corrective }: { preventive: number; corrective: number }) {
  const total = preventive + corrective;
  if (!total) return <EmptyState title="Sin mezcla de trabajo suficiente" text="Se mostrará cuando existan órdenes cerradas clasificadas como preventivas o correctivas." />;
  const preventivePct = (preventive / total) * 100;
  const correctivePct = (corrective / total) * 100;
  return (
    <div className="rounded-lg border border-[var(--tower-border)] bg-[var(--tower-surface-muted)] p-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-[var(--tower-ink-muted)]">Tipo de trabajo terminado</p>
          <p className="mt-1 font-heading text-2xl font-semibold tracking-[-0.015em] tabular-nums">{total} órdenes cerradas clasificadas</p>
        </div>
      </div>
      <div className="mt-4 flex h-4 overflow-hidden rounded-full bg-[var(--tower-border)]">
        <div className="bg-[var(--tower-green)]" style={{ width: `${preventivePct}%` }} />
        <div className="bg-[var(--tower-copper)]" style={{ width: `${correctivePct}%` }} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[var(--tower-ink-muted)]">
        <ChartLegend tone="green" label={`${preventive} preventivas · ${number(preventivePct, 0)}%`} />
        <ChartLegend tone="copper" label={`${corrective} correctivas · ${number(correctivePct, 0)}%`} />
      </div>
    </div>
  );
}

function BasisRow({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex items-center justify-between rounded-md border bg-muted/10 px-3 py-2 text-sm">
      <span className="font-medium">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{number(value, 0)}</span>
    </div>
  );
}

function SourceHealth({ label, inputAt, publishedAt, pending }: { label: string; inputAt: unknown; publishedAt: unknown; pending: unknown }) {
  const pendingCount = Number(pending || 0);
  return (
    <div className="grid gap-1 rounded-md border bg-muted/10 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="font-semibold">{label}</span>
        <Badge variant={pendingCount > 0 ? 'secondary' : 'outline'}>
          {pendingCount > 0 ? `${pendingCount} por revisar` : 'al día'}
        </Badge>
      </div>
      <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
        <span>Entrada: {dateTime(inputAt)}</span>
        <span>Vinculado: {dateTime(publishedAt)}</span>
      </div>
    </div>
  );
}


function ChartLegend({ tone, label }: { tone: 'green' | 'copper' | 'critical'; label: string }) {
  const dotClass = tone === 'green'
    ? 'bg-[var(--tower-green)]'
    : tone === 'copper'
      ? 'bg-[var(--tower-copper)]'
      : 'bg-destructive';
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cn('h-2.5 w-2.5 rounded-full', dotClass)} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function PriorityPill({ label, critical }: { label: string; critical: boolean }) {
  return (
    <span className={cn(
      'rounded-md px-3 py-1.5 text-sm font-semibold',
      critical
        ? 'bg-[var(--tower-copper-soft)] text-[var(--tower-copper)]'
        : 'bg-[var(--tower-green-soft)] text-[var(--tower-green)]',
    )}>
      {label}
    </span>
  );
}

function SourceMark({ source }: { source: unknown }) {
  const isGreen = source === 'whatsapp' || source === 'canonical_status';
  return <span className={cn('h-2.5 w-2.5 rounded-full', isGreen ? 'bg-[var(--tower-green)]' : 'bg-[var(--tower-copper)]')} aria-hidden="true" />;
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-[var(--tower-border)] bg-[var(--tower-surface)]">
      <div className="border-b border-[var(--tower-border)] bg-[var(--tower-surface-muted)] px-3 py-2.5 sm:px-5 sm:py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="font-heading text-xl font-semibold tracking-[-0.015em] 2xl:text-2xl">{title}</h2>
          {action}
        </div>
        {subtitle ? <p className="mt-1 text-base text-[var(--tower-ink-muted)]">{subtitle}</p> : null}
      </div>
      <div className="p-3 sm:p-5">{children}</div>
    </section>
  );
}

function TopMetric({ icon: Icon, label, value, tone = 'ink' }: { icon: any; label: string; value: unknown; tone?: 'copper' | 'green' | 'ink' }) {
  const toneClass = tone === 'copper'
    ? 'text-[var(--tower-copper)]'
    : tone === 'green'
      ? 'text-[var(--tower-green)]'
      : 'text-[var(--tower-ink)]';
  return (
    <div className="min-w-0 bg-[var(--tower-surface)] px-2 py-2 sm:px-5 sm:py-4">
      <div className="flex items-center gap-1 text-xs font-semibold text-[var(--tower-ink)] sm:gap-2 sm:text-sm"><Icon className={cn('hidden h-5 w-5 shrink-0 sm:block', toneClass)} />{label}</div>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums sm:text-4xl 2xl:text-5xl', toneClass)}>{value == null ? '—' : number(value, 0)}</p>
    </div>
  );
}

function SmallMetric({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="bg-card px-5 py-4">
      <p className="text-sm font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-4xl font-semibold tabular-nums">{value == null ? '—' : number(value, 0)}</p>
    </div>
  );
}

function Insight({ tone, title, value, text }: { tone: 'critical' | 'warning' | 'neutral'; title: string; value: unknown; text: string }) {
  return (
    <div className={cn(
      'rounded-md border p-4',
      tone === 'critical' && 'border-destructive/30 bg-destructive/5',
      tone === 'warning' && 'border-amber-500/30 bg-amber-500/5',
      tone === 'neutral' && 'bg-muted/20',
    )}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-2xl font-semibold tabular-nums">{value == null ? '—' : number(value, 0)}</p>
      </div>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p>
    </div>
  );
}

function ManagementMetric({ label, value, detail }: { label: string; value: React.ReactNode; detail: string }) {
  return (
    <div className="rounded-md border bg-muted/10 p-4">
      <p className="text-sm font-medium uppercase tracking-[0.06em] text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-sm leading-snug text-muted-foreground">{detail}</p>
    </div>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex min-h-40 items-center justify-center rounded-md border border-dashed p-8 text-center">
      <div>
        <p className="text-base font-semibold">{title}</p>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

function DataTable({
  headers,
  rows,
  columnTemplate,
  essential = false,
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  columnTemplate?: string;
  essential?: boolean;
}) {
  const template = columnTemplate
    ? columnTemplate.split(' ').map(width => `minmax(0, ${width})`).join(' ')
    : `repeat(${headers.length}, minmax(0, 1fr))`;
  const scrollable = headers.length > 4;
  return (
    <div className="overflow-x-auto rounded-md border border-[var(--tower-border)]" tabIndex={scrollable ? 0 : undefined}>
      <div role="table" className={cn(headers.length === 5 && 'min-w-[25rem]', headers.length > 5 && 'min-w-[32rem]')}>
        <div
          role="row"
          className="grid bg-[var(--tower-surface-muted)] text-sm font-semibold uppercase tracking-[0.04em] text-[var(--tower-ink-muted)]"
          style={{ gridTemplateColumns: template }}
        >
          {headers.map((header) => (
            <div key={header} role="columnheader" className="min-w-0 px-2 py-2 leading-tight whitespace-normal [overflow-wrap:anywhere] sm:px-3">
              {header}
            </div>
          ))}
        </div>
        <div role="rowgroup" className="divide-y divide-[var(--tower-border)]">
          {rows.length === 0 ? (
            <div role="row">
              <div role="cell" aria-colspan={headers.length} className="px-3 py-6 text-center text-sm text-[var(--tower-ink-muted)]">
                Sin registros para esta vista.
              </div>
            </div>
          ) : rows.map((row, rowIndex) => (
            <div
              key={rowIndex}
              role="row"
              className={cn('grid items-center', essential && 'tower-review-row')}
              style={{ gridTemplateColumns: template }}
            >
              {row.map((cell, cellIndex) => (
                <div
                  key={cellIndex}
                  role="cell"
                  className={cn(
                    'min-w-0 px-2 py-2 text-sm leading-snug whitespace-normal [overflow-wrap:anywhere] sm:px-3 sm:text-base 2xl:text-lg',
                    cellIndex === 0 && 'font-semibold text-[var(--tower-ink)]',
                  )}
                >
                  {cell ?? '—'}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function StatusBars({
  rows,
  total,
}: {
  rows: Array<{ label: string; value: number; tone: 'critical' | 'copper' | 'green' | 'ink' }>;
  total: number;
}) {
  if (!total) return <EmptyState title="Sin base vigente" text="No hay preventivas con información actual suficiente para graficar." />;
  return (
    <div className="space-y-2">
      {rows.map((row) => {
        const pct = total > 0 ? (row.value / total) * 100 : 0;
        const barClass = row.tone === 'critical'
          ? 'bg-destructive'
          : row.tone === 'copper'
            ? 'bg-[var(--tower-copper)]'
            : row.tone === 'green'
              ? 'bg-[var(--tower-green)]'
              : 'bg-[var(--tower-ink-muted)]';
        return (
          <div key={row.label}>
            <div className="mb-1.5 flex items-baseline justify-between gap-4">
              <span className="text-base font-medium">{row.label}</span>
              <span className="text-base font-semibold tabular-nums">{row.value} <span className="font-normal text-[var(--tower-ink-muted)]">· {number(pct, 0)}%</span></span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-[var(--tower-surface-muted)]">
              <div className={cn('h-full rounded-full', barClass)} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
      <p className="pt-1 text-sm text-[var(--tower-ink-muted)]">{total} equipos con seguimiento preventivo vigente en esta vista.</p>
    </div>
  );
}

function WorkOrderProgress({ completed, open }: { completed: number; open: number }) {
  const total = completed + open;
  if (!total) return <EmptyState title="Sin órdenes registradas" text="No existe información suficiente para mostrar avance." />;
  const completedPct = (completed / total) * 100;
  return (
    <div className="rounded-lg border border-[var(--tower-border)] bg-[var(--tower-surface-muted)] p-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-[var(--tower-ink-muted)]">Estado de órdenes registradas</p>
          <p className="mt-1 font-heading text-3xl font-semibold tracking-[-0.02em] tabular-nums">{completed} de {total} cerradas</p>
        </div>
        <p className="text-2xl font-semibold tabular-nums text-[var(--tower-green)]">{number(completedPct, 0)}%</p>
      </div>
      <div className="mt-4 flex h-4 overflow-hidden rounded-full bg-[var(--tower-border)]">
        <div className="bg-[var(--tower-green)]" style={{ width: `${completedPct}%` }} />
        <div className="bg-[var(--tower-copper)]" style={{ width: `${100 - completedPct}%` }} />
      </div>
      <div className="mt-3 flex items-center gap-5 text-sm text-[var(--tower-ink-muted)]">
        <ChartLegend tone="green" label={`${completed} cerradas`} />
        <ChartLegend tone="copper" label={`${open} abiertas`} />
      </div>
    </div>
  );
}

function HoursComparison({ planned, actual }: { planned: unknown; actual: unknown }) {
  const plannedValue = finiteNumber(planned);
  const actualValue = finiteNumber(actual);
  if (plannedValue === null || plannedValue <= 0 || actualValue === null || actualValue < 0) {
    return <EmptyState title="Horas sin base suficiente" text="Se muestran cuando las órdenes cerradas tienen horas planificadas y reales registradas." />;
  }
  const max = Math.max(plannedValue, actualValue, 1);
  const delta = actualValue - plannedValue;
  return (
    <div className="rounded-lg border border-[var(--tower-border)] bg-[var(--tower-surface-muted)] p-5">
      <p className="text-sm font-semibold text-[var(--tower-ink-muted)]">Horas de órdenes cerradas</p>
      <div className="mt-4 space-y-4">
        <MetricBar label="Planificadas" value={plannedValue} max={max} tone="copper" />
        <MetricBar label="Reales" value={actualValue} max={max} tone="green" />
      </div>
      <p className="mt-4 text-sm text-[var(--tower-ink-muted)]">
        Diferencia registrada: <span className="font-semibold text-[var(--tower-ink)]">{delta >= 0 ? '+' : ''}{number(delta, 1)} h</span>
      </p>
    </div>
  );
}

function MetricBar({ label, value, max, tone }: { label: string; value: number; max: number; tone: 'copper' | 'green' }) {
  const width = max > 0 ? (value / max) * 100 : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-base">
        <span>{label}</span>
        <span className="font-semibold tabular-nums">{number(value, 1)} h</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-[var(--tower-border)]">
        <div
          className={cn('h-full rounded-full', tone === 'green' ? 'bg-[var(--tower-green)]' : 'bg-[var(--tower-copper)]')}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

function BarList({ rows }: { rows: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="font-medium">{row.label}</span>
            <span className="tabular-nums text-muted-foreground">{row.value}</span>
          </div>
          <div className="h-3 overflow-hidden rounded bg-muted">
            <div className="h-full bg-[var(--tower-copper)]" style={{ width: `${(row.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function DonutLike({ primary, secondary, primaryLabel, secondaryLabel }: { primary: number; secondary: number; primaryLabel: string; secondaryLabel: string }) {
  const total = Math.max(1, primary + secondary);
  const primaryPct = (primary / total) * 100;
  return (
    <div className="grid items-center gap-5 md:grid-cols-[180px_1fr]">
      <div
        className="mx-auto grid h-44 w-44 place-items-center rounded-full"
        style={{ background: `conic-gradient(hsl(var(--primary)) 0 ${primaryPct}%, hsl(var(--muted)) ${primaryPct}% 100%)` }}
      >
        <div className="grid h-28 w-28 place-items-center rounded-full bg-background text-center">
          <div><p className="text-3xl font-semibold tabular-nums">{primary + secondary}</p><p className="text-sm font-medium uppercase tracking-[0.08em] text-muted-foreground">Órdenes</p></div>
        </div>
      </div>
      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between border-b pb-2"><span>{primaryLabel}</span><span className="font-semibold">{primary}</span></div>
        <div className="flex items-center justify-between border-b pb-2"><span>{secondaryLabel}</span><span className="font-semibold">{secondary}</span></div>
      </div>
    </div>
  );
}
