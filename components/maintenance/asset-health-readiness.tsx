'use client';

import useSWR from 'swr';
import {
  Activity,
  AlertTriangle,
  ClipboardCheck,
  Gauge,
  PackageSearch,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { date, number } from '@/components/maintenance/asset-360/format';

type ConditionResponse = {
  generatedAt?: string;
  equipment?: Array<{
    assetId: string;
    evidence?: { total?: number; band?: 'high' | 'medium' | 'low' };
    runtimeReadings?: number;
    usageEvents?: number;
    conditionState?: 'insufficient' | 'normal' | 'review';
  }>;
  signals?: Array<{
    assetId: string;
    severity?: 'high' | 'medium';
    explanation?: string;
    nextAction?: string;
    latestAt?: string;
  }>;
};

const fetcher = async (url: string): Promise<ConditionResponse> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar inteligencia de condición');
  return payload;
};

function freshness(at?: string | null) {
  if (!at) return { label: 'Sin evidencia reciente', detail: 'No hay fecha defendible para la última evidencia.' };
  const timestamp = Date.parse(at);
  if (!Number.isFinite(timestamp)) return { label: 'Fecha por revisar', detail: 'La evidencia existe, pero su fecha no es utilizable.' };
  const ageDays = Math.max((Date.now() - timestamp) / 86_400_000, 0);
  if (ageDays <= 2) return { label: 'Actualizada', detail: `Última evidencia: ${date(at)}` };
  if (ageDays <= 7) return { label: 'Vigilar frescura', detail: `Última evidencia: ${date(at)}` };
  return { label: 'Evidencia antigua', detail: `Última evidencia: ${date(at)}` };
}

export function AssetHealthReadiness({
  assetId,
  operationalStatus,
  operationalStatusAt,
  activeWorkOrders,
  criticalOpen,
  overduePreventives,
  operationalBlockers,
  latestMeter,
  meterUnit,
  lastMeterAt,
  lastMaintenanceAt,
  pendingPartsCount,
  materialShortageCount,
  coverageAvailable,
  coverageTotal,
  latestEvidenceAt,
  unavailableSources,
  planningAction,
  recoveryFocused = false,
}: {
  assetId: string;
  operationalStatus?: string | null;
  operationalStatusAt?: string | null;
  activeWorkOrders: number;
  criticalOpen: number;
  overduePreventives: number;
  operationalBlockers: number;
  latestMeter?: number | string | null;
  meterUnit?: string | null;
  lastMeterAt?: string | null;
  lastMaintenanceAt?: string | null;
  pendingPartsCount: number;
  materialShortageCount: number;
  coverageAvailable: number;
  coverageTotal: number;
  latestEvidenceAt?: string | null;
  unavailableSources?: string[];
  planningAction?: string | null;
  recoveryFocused?: boolean;
}) {
  const { data: conditionData, error: conditionError } = useSWR<ConditionResponse>(
    assetId ? `/api/maintenance/condition-intelligence?assetId=${encodeURIComponent(assetId)}` : null,
    fetcher,
    { revalidateOnFocus: false },
  );

  const equipmentCondition = conditionData?.equipment?.find((row) => row.assetId === assetId) || null;
  const conditionSignal = conditionData?.signals?.find((row) => row.assetId === assetId) || null;
  const freshnessState = freshness(latestEvidenceAt);

  const conditionLabel = conditionError
    ? 'Condición no disponible'
    : conditionSignal
      ? 'Revisión requerida'
      : equipmentCondition?.conditionState === 'normal'
        ? 'Sin desviación detectada'
        : equipmentCondition?.conditionState === 'insufficient'
          ? 'Evidencia insuficiente'
          : 'Evaluando evidencia';

  const conditionDetail = conditionSignal?.explanation
    || (equipmentCondition?.conditionState === 'normal'
      ? 'La evidencia disponible no activa la regla robusta de revisión.'
      : 'No hay base suficiente para atribuir una condición mecánica.');

  const nextAction =
    criticalOpen > 0 || operationalBlockers > 0
      ? 'Resolver primero la OT crítica o bloqueada antes de ampliar el análisis.'
      : overduePreventives > 0
        ? 'Programar o resolver el preventivo vencido.'
        : conditionSignal?.nextAction
          ? conditionSignal.nextAction
          : materialShortageCount > 0 || pendingPartsCount > 0
            ? 'Revisar los repuestos pendientes antes de comprometer la siguiente intervención.'
            : freshnessState.label === 'Evidencia antigua' || freshnessState.label === 'Sin evidencia reciente'
              ? 'Actualizar la evidencia operacional o el horómetro antes de recomendar una intervención.'
              : !operationalStatus
                ? 'Validar el estado operacional del activo.'
                : planningAction
                  ? planningAction
                  : 'Revisar la próxima intervención planificada y mantener la evidencia al día.';

  const statusText = operationalStatus || 'Sin estado validado';
  const meterText = latestMeter == null
    ? 'Sin lectura defendible'
    : `${number(latestMeter, 1)} ${meterUnit || 'h'}`;

  return (
    <section className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
              Asset Health & Maintenance Readiness
            </p>
            <h2 className="mt-1 text-lg font-semibold">¿Qué requiere este equipo ahora?</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Resumen operacional basado en evidencia. No estima probabilidad de falla ni reemplaza la decisión de Mantenimiento.
            </p>
          </div>
          <Badge variant={criticalOpen > 0 || operationalBlockers > 0 || overduePreventives > 0 || conditionSignal ? 'destructive' : 'outline'}>
            {criticalOpen > 0 || operationalBlockers > 0 || overduePreventives > 0 || conditionSignal ? 'Requiere atención' : 'Sin excepción crítica'}
          </Badge>
        </div>
      </div>

      <div className="grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Activity className="h-4 w-4" />Estado operacional</div>
          <p className="mt-2 text-sm font-medium">{statusText}</p>
          <p className="mt-1 text-xs text-muted-foreground">{operationalStatusAt ? `Evidencia: ${date(operationalStatusAt)}` : 'Sin fecha de estado defendible'}</p>
        </div>
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Wrench className="h-4 w-4" />Trabajo de mantenimiento</div>
          <p className="mt-2 text-sm font-medium">{activeWorkOrders} OT activas</p>
          <p className="mt-1 text-xs text-muted-foreground">{lastMaintenanceAt ? `Última mantención cerrada: ${date(lastMaintenanceAt)}` : 'Sin cierre auditado enlazado'}</p>
        </div>
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Gauge className="h-4 w-4" />Horómetro / uso</div>
          <p className="mt-2 text-sm font-medium">{meterText}</p>
          <p className="mt-1 text-xs text-muted-foreground">{lastMeterAt ? `Registrado: ${date(lastMeterAt)}` : 'Sin lectura reciente defendible'}</p>
        </div>
        {!recoveryFocused && (
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><PackageSearch className="h-4 w-4" />Repuestos por resolver</div>
          <p className="mt-2 text-sm font-medium">{materialShortageCount + pendingPartsCount}</p>
          <p className="mt-1 text-xs text-muted-foreground">No se infiere criticidad sin evidencia explícita.</p>
        </div>
        )}
      </div>

      <div className="grid gap-px border-t border-border bg-border lg:grid-cols-3">
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4" />Cobertura y frescura</div>
          <p className="mt-2 text-sm font-medium">{coverageAvailable}/{coverageTotal} capas disponibles · {freshnessState.label}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {freshnessState.detail}{unavailableSources?.length ? ` · ${unavailableSources.length} fuente(s) no disponible(s)` : ''}
          </p>
        </div>
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><AlertTriangle className="h-4 w-4" />Señal de condición</div>
          <p className="mt-2 text-sm font-medium">{conditionLabel}</p>
          <p className="mt-1 text-xs text-muted-foreground">{conditionDetail}</p>
        </div>
        {!recoveryFocused && (
        <div className="bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><ClipboardCheck className="h-4 w-4" />Próxima acción</div>
          <p className="mt-2 text-sm font-medium">{nextAction}</p>
          <p className="mt-1 text-xs text-muted-foreground">Una sola acción priorizada; la ejecución sigue bajo autoridad humana.</p>
        </div>
        )}
      </div>
    </section>
  );
}
