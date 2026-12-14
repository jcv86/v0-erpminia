// Sección "Disponibilidad" de la ficha 360 operacional.
// Extraída de asset-360-overview.tsx; consume las primitivas y helpers
// compartidos del mismo directorio.

import { Activity, Timer, Wrench } from 'lucide-react';
import { date, number } from './format';
import type { AssetDailyReports } from '@/lib/maintenance/asset-daily-reports';
import { IdentityItem, SectionSummary } from './primitives';

export type Asset360OperationalState = {
  operational_status?: string | null;
  criticality?: string | null;
  location?: string | null;
  recognized_cost_event_count?: number | string | null;
  last_cost_at?: string | null;
  recognized_cost_clp_lifetime?: number | string | null;
  recognized_cost_clp_ytd?: number | string | null;
  recognized_cost_clp_12m?: number | string | null;
  work_order_count?: number | string | null;
  open_work_order_count?: number | string | null;
  recorded_downtime_hours?: number | string | null;
  drilling_report_count?: number | string | null;
  drilled_meters?: number | string | null;
  last_drilling_date?: string | null;
  sensor_count?: number | string | null;
  sensor_reading_count?: number | string | null;
  evidence_domain_count?: number | string | null;
  availability_evidence_status?: string | null;
  availability_pct?: number | string | null;
  last_availability_date?: string | null;
  availability_days_30d?: number | string | null;
  scheduled_minutes_30d?: number | string | null;
  downtime_minutes_30d?: number | string | null;
} | null;

export function Asset360AvailabilitySection({
  operationalState,
  generatedAt,
  dailyReports,
}: {
  operationalState: Asset360OperationalState | undefined;
  generatedAt: string | null | undefined;
  dailyReports?: AssetDailyReports;
}) {
  const hasAvailabilityEvidence = Boolean(
    operationalState?.last_availability_date ||
    operationalState?.availability_pct != null ||
    operationalState?.recorded_downtime_hours != null ||
    Number(operationalState?.open_work_order_count || 0) > 0
  );

  if (!hasAvailabilityEvidence && !dailyReports) return null;
  const latest = dailyReports?.rows[0];

  return (
    <details className="group rounded-lg border border-border bg-card">
      <SectionSummary
        title="Disponibilidad"
        hint={dailyReports?.latestDate
          ? `Reporte diario · ${date(dailyReports.latestDate)}${dailyReports.latestConflict ? ' · Por conciliar' : ''}`
          : operationalState?.last_availability_date
          ? `${operationalState.availability_pct != null ? `${number(operationalState.availability_pct, 1)}%` : 'Sin base'} · ${operationalState.open_work_order_count || 0} OT abiertas`
          : 'Sin base de disponibilidad'}
      />
      <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2 lg:grid-cols-3">
        <IdentityItem
          icon={Activity}
          label="Disponibilidad"
          value={operationalState?.availability_pct != null ? `${number(operationalState.availability_pct, 1)}%` : 'Sin base'}
          meta={operationalState?.last_availability_date
            ? `Fecha de corte ${date(operationalState.last_availability_date)}`
            : operationalState?.availability_evidence_status || (operationalState?.availability_days_30d ? 'Período: últimos 30 días' : 'Sin fecha de corte')}
        />
        <IdentityItem
          icon={Timer}
          label="Detención registrada"
          value={operationalState?.recorded_downtime_hours != null ? `${number(operationalState.recorded_downtime_hours, 1)} h` : 'Sin base'}
          meta={generatedAt ? `Acumulado al corte ${date(generatedAt)}` : null}
        />
        <IdentityItem
          icon={Wrench}
          label="OT abiertas"
          value={operationalState?.open_work_order_count}
          meta={generatedAt ? `Estado consultado ${date(generatedAt)}` : null}
        />
      </div>
      {dailyReports && (
        <div className="space-y-3 border-t border-border p-4">
          <div>
            <h3 className="text-sm font-semibold">Reportes diarios del equipo</h3>
            <p className="text-xs text-muted-foreground">Últimos 90 días · Evidencia de operación, no modifica el estado validado ni el horómetro oficial.</p>
          </div>
          {dailyReports.state === 'unavailable' ? (
            <p className="text-sm text-muted-foreground">No fue posible consultar los reportes. Intenta actualizar la ficha.</p>
          ) : dailyReports.state === 'empty' ? (
            <p className="text-sm text-muted-foreground">Sin reportes diarios con identidad reconciliada en este período.</p>
          ) : (
            <>
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">Última señal reportada · {date(dailyReports.latestDate)}</p>
                <p className="mt-1 text-sm font-medium">{dailyReports.latestConflict ? 'Versiones o registros en conflicto: revisar' : latest?.reportedStatus || 'Estado no informado'}</p>
              </div>
              <details className="group rounded-md border border-border">
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Ver más · historial de reportes</summary>
                <div className="divide-y divide-border border-t px-3">
                {dailyReports.rows.map(report => (
                  <div key={report.id} className="space-y-1 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="font-medium">{date(report.date)} · {report.mine}</span>
                      <span className="text-xs text-muted-foreground">{report.review === 'conflict' ? 'Por conciliar' : report.review === 'validated_report' ? 'Reporte validado' : 'Por validar'}</span>
                    </div>
                     {report.whatsappCrosscheck && <p className="text-xs text-muted-foreground">
                       {report.whatsappCrosscheck.state==='unavailable'?'Cruce WhatsApp no disponible':
                         report.whatsappCrosscheck.state==='no_match'?'WhatsApp: sin vínculo exacto en la ventana de 30 días':
                         `WhatsApp: ${report.whatsappCrosscheck.messageCount} mensajes vinculables por revisar · ${report.whatsappCrosscheck.registeredActivityCount} con fecha de actividad registrada.`}
                       {report.whatsappCrosscheck.state==='review_required'?' La coincidencia de patente y fecha de envío no valida el estado.':''}
                     </p>}
                    <p>{report.reportedStatus || 'Estado no informado'}{report.meterValue != null && <> · Lectura reportada {number(report.meterValue, 2)} {report.meterUnit || '(unidad no informada)'}</>}</p>
                    {report.detail && <p className="break-words text-muted-foreground">{report.detail}</p>}
                    {report.workPerformed && <p className="break-words text-muted-foreground">Trabajo reportado: {report.workPerformed}</p>}
                    {report.partRequired && <p className="break-words text-muted-foreground">Repuesto reportado: {report.partRequired}</p>}
                    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer font-medium">Ver respaldo</summary>
                      <p className="mt-1 break-words">{report.file} · {report.sheet}, fila {report.row}{report.messageUrl && <> · <a href={report.messageUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Correo original</a></>}</p>
                    </details>
                  </div>
                ))}
              </div>
                <p className="px-3 py-2 text-xs text-muted-foreground">Mostrando {dailyReports.rows.length} de {dailyReports.total} observaciones vinculadas en el período.</p>
              </details>
            </>
          )}
        </div>
      )}
    </details>
  );
}
