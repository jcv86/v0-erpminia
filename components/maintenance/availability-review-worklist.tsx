'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft, Monitor } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/ui/state-panel';
import { AvailabilityCandidatePicker } from '@/components/maintenance/availability-candidate-picker';
import {
  AVAILABILITY_EXCEPTION_LABELS,
  REVIEW_MINES,
} from '@/lib/maintenance/reported-availability-review.mjs';
import type { IdentityDecisionReceipt, ReviewEvidence, ReviewSummary } from '@/lib/maintenance/reported-availability-review.mjs';

type WorklistData = { review: ReviewSummary; availableCutoffs: string[]; canConfirmIdentity?: boolean };
type HistoryEntry = { receipt: IdentityDecisionReceipt };
type HistoryData = { enabled: boolean; items: HistoryEntry[]; total: number; page: number; pageSize: number };

const endpoint = '/api/maintenance/availability/review';
const fieldClass = 'h-10 min-w-0 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const number = new Intl.NumberFormat('es-CL');
const dateTime = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santiago' });

function formatCutoff(value: string | null) {
  if (!value) return 'sin corte';
  const [year, month, day] = value.split('-');
  return year && month && day ? `${day}/${month}/${year}` : value;
}

async function fetchWorklist(url: string): Promise<WorklistData> {
  const response = await fetch(url, { cache: 'no-store' });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Se requiere una sesión con acceso a Mantenimiento Operacional.');
  }
  if (response.status === 400) throw new Error('La fecha de corte no es válida.');
  if (!response.ok) throw new Error('No fue posible consultar el corte. Intenta nuevamente.');
  return response.json();
}

function EvidenceReferences({ evidence }: { evidence: ReviewEvidence[] }) {
  return (
    <div className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
      {evidence.length ? evidence.map((source, sourceIndex) => (
        <div key={sourceIndex}>
          {source.messageUrl
            ? <a href={source.messageUrl} target="_blank" rel="noopener noreferrer"
                className="font-medium text-primary underline underline-offset-4"
                aria-label={'Abrir correo original de ' + source.file}>{source.file}</a>
            : <p className="font-medium">{source.file}</p>}
          <p className="text-muted-foreground">
            {[source.sheet, source.row === null ? null : 'Fila ' + number.format(source.row)].filter(Boolean).join(' · ')}
          </p>
        </div>
      )) : <p className="text-muted-foreground">Sin respaldo registrado.</p>}
    </div>
  );
}

function receiptEvidence(receipt: IdentityDecisionReceipt): ReviewEvidence[] {
  const source = receipt.sourceReference;
  return [{
    file: source.file ?? 'Reporte sin nombre',
    sheet: source.sheet,
    row: source.row,
    messageUrl: source.messageUrl,
  }];
}

function formatDecisionReceipt(receipt: IdentityDecisionReceipt) {
  const source = receipt.sourceReference;
  const evidence = receiptEvidence(receipt);
  return [
    'MOTIL — Comprobante de identidad',
    'ID de decisión: ' + receipt.id,
    'Faena: ' + source.mine,
    'Fecha del reporte: ' + formatCutoff(source.reportedDate),
    'Equipo reportado: ' + (receipt.reportedAssetName || 'Equipo sin nombre'),
    'Confirmó: ' + receipt.actorName,
    'Fecha: ' + dateTime.format(new Date(receipt.decidedAt)),
    'Motivo registrado:',
    receipt.reason,
    'Coincidencias:',
    ...receipt.matchedFields.map(match =>
      '- ' + match.field + ': "' + match.value.replace(/\s+/gu, ' ').trim()
        + '" | términos: ' + match.terms.join(', ')),
    'Respaldo:',
    ...evidence.flatMap(item => [
      '- ' + [item.file, item.sheet, item.row === null ? null : 'fila ' + number.format(item.row)]
        .filter(Boolean).join(' · '),
      item.messageUrl ? '  ' + item.messageUrl : '  Enlace original no disponible',
    ]),
    ...(source.manifestId ? ['Manifiesto de origen: ' + source.manifestId] : []),
  ].join('\n');
}

function csvCell(value: string) {
  // Spreadsheet apps interpret cells starting with these characters as formulas.
  const safe = /^[\s]*[=+\-@]/u.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/gu, '""') + '"';
}

function formatReceiptsCsv(items: ReviewSummary['exceptions']) {
  const headers = [
    'ID de decisión', 'Fecha del reporte', 'Faena', 'Equipo reportado', 'Confirmó',
    'Fecha de decisión (Chile)', 'Motivo registrado', 'Campos y valores coincidentes',
    'Archivo, hoja y fila de origen', 'Enlace al reporte original', 'Manifiesto de origen',
  ];
  const rows = items.flatMap(item => {
    const receipt = item.decisionReceipt;
    if (!receipt) return [];
    const source = receipt.sourceReference;
    const evidence = receiptEvidence(receipt)[0];
    return [[
      receipt.id,
      source.reportedDate,
      source.mine,
      receipt.reportedAssetName || 'Equipo sin nombre',
      receipt.actorName,
      dateTime.format(new Date(receipt.decidedAt)),
      receipt.reason,
      receipt.matchedFields.map(match =>
        match.field + ': "' + match.value + '" | términos: ' + match.terms.join(', ')).join('\n'),
      [evidence.file, evidence.sheet, evidence.row === null ? null : 'fila ' + number.format(evidence.row)]
        .filter(Boolean).join(' · '),
      evidence.messageUrl ?? '',
      source.manifestId ?? '',
    ]];
  });
  return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n');
}

export function DecisionReceiptActions({ receipt }: { receipt: IdentityDecisionReceipt }) {
  const [status, setStatus] = useState('');

  async function copyReceipt() {
    try {
      await navigator.clipboard.writeText(formatDecisionReceipt(receipt));
      setStatus('Comprobante copiado.');
    } catch {
      setStatus('No se pudo copiar el comprobante.');
    }
  }

  function downloadReceipt() {
    try {
      const content = formatDecisionReceipt(receipt);
      const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'motil-comprobante-' + receipt.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.txt';
      document.body.appendChild(link);
      try {
        link.click();
        setStatus('Comprobante descargado.');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch {
      setStatus('No se pudo descargar el comprobante.');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <Button type="button" size="sm" variant="outline" onClick={() => void copyReceipt()}>
        Copiar comprobante
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={downloadReceipt}>
        Descargar .txt
      </Button>
      {status && <span role="status" className="text-xs text-muted-foreground">{status}</span>}
    </div>
  );
}

export function AvailabilityReviewWorklist({ initialCutoff, initialMine = '' }: { initialCutoff: string; initialMine?: string }) {
  const [cutoff, setCutoff] = useState(initialCutoff);
  const [mine, setMine] = useState(initialMine);
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [decisionNotice, setDecisionNotice] = useState('');
  const { data, error, isLoading, mutate } = useSWR<WorklistData, Error>(
    cutoff ? `${endpoint}?corte=${encodeURIComponent(cutoff)}` : endpoint,
    fetchWorklist,
    { shouldRetryOnError: false },
  );

  function changeCutoff(value: string) {
    setDecisionNotice('');
    setCutoff(value);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('corte', value);
    else url.searchParams.delete('corte');
    window.history.replaceState(null, '', url);
  }

  function changeMine(value: string) {
    setMine(value);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('faena', value);
    else url.searchParams.delete('faena');
    window.history.replaceState(null, '', url);
  }

  const query = search.trim().toLocaleLowerCase('es-CL');
  const review = data?.review;
  const matches = (review?.exceptions ?? []).map((item, index) => ({
    item, key: JSON.stringify([review?.cutoff, item.mine, item.assetName, item.reason, item.target?.rowId, item.target?.revision, item.evidence, index]),
  })).filter(({ item }) =>
    (!mine || item.mine === mine) && (!reason || item.reason === reason)
    && (!query || [item.assetName, ...(item.evidence ?? []).map(source => source.file)]
      .some(value => value.toLocaleLowerCase('es-CL').includes(query))),
  );
  const visibleReceipts = matches.map(({ item }) => item).filter(item => item.decisionReceipt);
  const receiptCount = visibleReceipts.length;

  function downloadReceiptsCsv() {
    if (!review || !receiptCount) return;
    try {
      const url = URL.createObjectURL(new Blob([formatReceiptsCsv(visibleReceipts)], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'motil-comprobantes-' + (review.cutoff?.replace(/[^0-9-]/gu, '_') ?? 'sin-corte') + '.csv';
      document.body.appendChild(link);
      try {
        link.click();
        setDecisionNotice(number.format(receiptCount) + ' comprobantes descargados del corte ' + formatCutoff(review.cutoff) + '.');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch {
      setDecisionNotice('No se pudo descargar el CSV de comprobantes.');
    }
  }

  const dates = data?.availableCutoffs ?? [];
  const missingMines = review?.mines.filter(item => item.state === 'no_source') ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/dashboard/mantenimiento/disponibilidad" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" /> Disponibilidad
        </Link>
        <Button asChild variant="outline" size="sm">
          <Link href="/monitor/mantenimiento"><Monitor className="size-4" aria-hidden="true" /> Torre de Control</Link>
        </Button>
      </div>

      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Excepciones de disponibilidad</h1>
        <p className="mt-2 text-sm text-muted-foreground">Revisa los equipos pendientes usando su reporte original. Confirmar una identidad no aprueba la disponibilidad.</p>
        <Link href="/dashboard/mantenimiento/disponibilidad/revision/historial" className="mt-2 inline-block text-sm font-medium text-primary underline underline-offset-4">
          Historial de comprobantes
        </Link>
      </div>

      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" aria-label="Filtros principales">
          <label className="grid gap-1.5 text-sm font-medium">
            Equipo o archivo
            <input className={fieldClass} type="search" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Faena
            <select className={fieldClass} value={mine} onChange={event => changeMine(event.target.value)}>
              <option value="">Todas las faenas</option>
              {REVIEW_MINES.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer py-2 font-medium text-primary">
            Más filtros{cutoff ? ' · ' + formatCutoff(cutoff) : ''}
            {reason ? ' · ' + AVAILABILITY_EXCEPTION_LABELS[reason as keyof typeof AVAILABILITY_EXCEPTION_LABELS] : ''}
          </summary>
          <div className="grid gap-3 pb-2 sm:grid-cols-2">
            <label className="grid gap-1.5 font-medium">
              Fecha de corte
              <select className={fieldClass} value={cutoff} onChange={event => changeCutoff(event.target.value)}>
                <option value="">Último corte disponible</option>
                {cutoff && !dates.includes(cutoff) && <option value={cutoff}>{formatCutoff(cutoff)}</option>}
                {dates.map(date => <option key={date} value={date}>{formatCutoff(date)}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 font-medium">
              Motivo
              <select className={fieldClass} value={reason} onChange={event => setReason(event.target.value)}>
                <option value="">Todos los motivos</option>
                {Object.entries(AVAILABILITY_EXCEPTION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
        </details>
      </div>

      {decisionNotice && <p role="status" className="rounded-md border bg-muted/40 px-4 py-3 text-sm">{decisionNotice}</p>}
      {error ? (
        <StatePanel tone="error" title="No se pudo cargar la revisión" description={error.message}
          actions={<Button type="button" variant="outline" onClick={() => void mutate().catch(() => undefined)}>Reintentar</Button>} />
      ) : isLoading ? (
        <StatePanel tone="loading" title="Cargando excepciones" />
      ) : !review?.cutoff ? (
        <StatePanel title={cutoff ? 'Sin reportes para esta fecha' : 'Sin reportes recientes'}
          description="La bandeja consulta los últimos 30 días." />
      ) : (
        <section className="space-y-3" aria-label="Resultados de la revisión">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">Corte del {formatCutoff(review.cutoff)}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {number.format(matches.length)} de {number.format(review.exceptionCount ?? 0)} excepciones
              </p>
              <Button type="button" size="sm" variant="outline" disabled={!receiptCount} onClick={downloadReceiptsCsv}>
                Descargar comprobantes visibles CSV ({number.format(receiptCount)})
              </Button>
            </div>
          </div>
          {missingMines.length > 0 && (
            <p className="rounded-md border bg-muted/40 px-4 py-3 text-sm">
              Sin reporte para este corte en {missingMines.map(item => item.mine).join(', ')}.
            </p>
          )}
          {matches.length ? (
            <ul aria-label="Equipos y reportes por revisar" className="divide-y border-y">
              {matches.map(({ item, key }) => {
                const reviewable = ['identity', 'duplicate_identity', 'location'].includes(item.reason);
                const evidence = item.evidence ?? [];
                const receipt = item.decisionReceipt;
                return (
                  <li key={key} className="min-w-0 py-4">
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium [overflow-wrap:anywhere]">{item.assetName}</p>
                      <p className="text-sm text-muted-foreground">
                        {item.mine} · {AVAILABILITY_EXCEPTION_LABELS[item.reason]}
                      </p>
                      {!evidence.length && <p className="text-sm text-muted-foreground">Sin respaldo registrado.</p>}
                    </div>
                    {receipt && (
                      <details className="min-w-0 pt-1">
                        <summary className="cursor-pointer py-2 text-sm font-medium text-primary">Ver comprobante de identidad</summary>
                        <div className="space-y-1 pb-2 text-sm text-muted-foreground">
                          <p>Equipo reportado al confirmar: {receipt.reportedAssetName || 'Equipo sin nombre'}</p>
                          <p>Reporte: {formatCutoff(receipt.sourceReference.reportedDate)} · {receipt.sourceReference.mine}</p>
                          <p>Confirmó: {receipt.actorName}</p>
                          <p>Motivo registrado: {receipt.reason}</p>
                          <p>Fecha: {dateTime.format(new Date(receipt.decidedAt))}</p>
                          <ul className="list-inside list-disc">
                            {receipt.matchedFields.map((match, index) => (
                              <li key={match.field + index}>{match.field}: “{match.value}” · términos: {match.terms.join(', ')}</li>
                            ))}
                          </ul>
                          <EvidenceReferences evidence={receiptEvidence(receipt)} />
                          <DecisionReceiptActions receipt={receipt} />
                        </div>
                      </details>
                    )}
                    {reviewable ? (
                      <AvailabilityCandidatePicker reportedName={item.assetName} mine={item.mine}
                        target={item.target} canConfirmIdentity={data?.canConfirmIdentity === true}
                        evidence={evidence.length ? <EvidenceReferences evidence={evidence} /> : undefined}
                        onDecision={message => { setDecisionNotice(message); void mutate().catch(() => undefined); }} />
                    ) : evidence.length ? (
                      <details className="min-w-0 pt-1">
                        <summary className="cursor-pointer py-2 text-sm font-medium text-primary">Ver respaldo</summary>
                        <EvidenceReferences evidence={evidence} />
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <StatePanel title={review.exceptionCount ? 'Ninguna excepción coincide con los filtros' : 'Sin excepciones en este corte'}
              actions={review.exceptionCount ? <Button type="button" variant="outline" onClick={() => { changeMine(''); setReason(''); setSearch(''); }}>Limpiar filtros</Button> : undefined} />
          )}
        </section>
      )}
    </div>
  );
}


export function AvailabilityDecisionHistory() {
  const [page, setPage] = useState(0);
  const { data, error, isLoading } = useSWR<HistoryData, Error>(
    '/api/maintenance/availability/review/history?pagina=' + page,
    async url => {
      const response = await fetch(url, { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) {
        throw new Error('Se requiere una sesión con acceso a Mantenimiento Operacional.');
      }
      if (!response.ok) throw new Error('No fue posible consultar el historial.');
      return response.json();
    },
    { shouldRetryOnError: false },
  );

  return (
    <div className="space-y-5">
      <Link href="/dashboard/mantenimiento/disponibilidad/revision"
        className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Volver a excepciones
      </Link>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Historial de comprobantes</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Decisiones de identidad guardadas, incluso si el equipo ya no aparece entre las excepciones.
        </p>
      </div>
      {error ? <StatePanel tone="error" title="No se pudo cargar el historial" description={error.message} />
        : isLoading ? <StatePanel tone="loading" title="Cargando comprobantes" />
        : !data?.enabled ? <StatePanel title="Historial aún no habilitado"
            description="La conciliación sigue bloqueada hasta certificar los controles de producción." />
        : !data.items.length && page === 0 ? <StatePanel title="Sin comprobantes registrados" />
        : (
          <section aria-label="Decisiones de identidad registradas" className="space-y-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {number.format(data.total)} comprobantes registrados
            </p>
            <ul className="divide-y border-y">
              {data.items.map(({ receipt }) => (
                <li key={receipt.id} className="min-w-0 space-y-2 py-4 text-sm [overflow-wrap:anywhere]">
                  <p className="font-medium">{receipt.reportedAssetName || 'Equipo sin nombre'} · {receipt.sourceReference.mine}</p>
                  <p className="text-muted-foreground">
                    Reporte {formatCutoff(receipt.sourceReference.reportedDate)} · Confirmó {receipt.actorName}
                    {' · '}{dateTime.format(new Date(receipt.decidedAt))}
                  </p>
                  <details>
                    <summary className="cursor-pointer py-1 font-medium text-primary">Ver comprobante</summary>
                    <div className="space-y-2 pt-2">
                      <p>ID: {receipt.id}</p>
                      <p>Motivo registrado: {receipt.reason}</p>
                      <ul className="list-inside list-disc">
                        {receipt.matchedFields.map((match, index) => (
                          <li key={match.field + index}>{match.field}: “{match.value}” · términos: {match.terms.join(', ')}</li>
                        ))}
                      </ul>
                      <EvidenceReferences evidence={receiptEvidence(receipt)} />
                      <DecisionReceiptActions receipt={receipt} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-3">
              <Button type="button" size="sm" variant="outline" disabled={page === 0}
                onClick={() => setPage(value => value - 1)}>Anterior</Button>
              <span className="text-sm text-muted-foreground">Página {page + 1}</span>
              <Button type="button" size="sm" variant="outline"
                disabled={(page + 1) * data.pageSize >= data.total}
                onClick={() => setPage(value => value + 1)}>Siguiente</Button>
            </div>
          </section>
        )}
    </div>
  );
}
