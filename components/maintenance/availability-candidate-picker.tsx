'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { parseAvailabilityCandidateQuery } from '@/lib/maintenance/availability-candidate-search.mjs';

type Candidate = {
  id: string;
  asset_code: string | null;
  name: string | null;
  license_plate: string | null;
  location: string | null;
  asset_type: string | null;
  validation_status: string | null;
  matches: Array<{ field: string; value: string; terms: string[] }>;
};
type SearchResult = { candidates: Candidate[]; truncated: boolean };
type Target = { rowId: string; sourceId: string; rowHash: string; revision: string };
type Props = { reportedName: string; mine: string; target?: Target; canConfirmIdentity?: boolean; evidence?: ReactNode; onDecision?: (message: string) => void };

function HighlightedText({ value, field, matches }: { value: string; field: string; matches: Candidate['matches'] }) {
  const terms = [...new Set(matches.filter(match => match.field === field).flatMap(match => match.terms))]
    .sort((left, right) => right.length - left.length);
  if (terms.length === 0) return value;

  const matcher = new RegExp(terms.join('|'), 'giu');
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;

  for (const result of value.matchAll(matcher)) {
    const text = result[0];
    const start = result.index ?? cursor;
    nodes.push(value.slice(cursor, start));
    nodes.push(
      <mark key={field + index} className="rounded bg-amber-200 px-0.5 text-foreground dark:bg-amber-900">
        {text}
      </mark>,
    );
    cursor = start + text.length;
    index += 1;
  }

  if (index === 0) return value;
  nodes.push(value.slice(cursor));
  return <>{nodes}</>;
}


export function AvailabilityCandidatePicker({ reportedName, mine, target, canConfirmIdentity = false, evidence, onDecision }: Props) {
  const group = useId();
  const [query, setQuery] = useState(reportedName);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [finished, setFinished] = useState(false);
  const busy = useRef(false);
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const validQuery = parseAvailabilityCandidateQuery(query);
  const canConfirm = canConfirmIdentity && !!target;
  const canSubmit = canConfirm && !!selected && reason.trim().length >= 10 && reason.trim().length <= 500 && !loading && !saving && !finished;

  async function search() {
    if (!validQuery || loading || busy.current || finished) return;
    setLoading(true);
    setError('');
    setResult(null);
    setSelected('');
    try {
      const response = await fetch(`/api/maintenance/availability/review/candidates?q=${encodeURIComponent(validQuery)}`, { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) throw new Error('No tienes acceso a Mantenimiento Operacional.');
      if (!response.ok) throw new Error('No fue posible consultar el maestro de equipos.');
      const data: SearchResult = await response.json();
      if (!Array.isArray(data.candidates)) throw new Error('Respuesta del maestro no válida.');
      setResult(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No fue posible consultar el maestro de equipos.');
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    if (!canSubmit || !target || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const searchQuery = parseAvailabilityCandidateQuery(query);
      if (!searchQuery) {
        setError('Búsqueda de candidato inválida. Vuelve a buscar antes de confirmar.');
        return;
      }
      const decision = { ...target, assetId: selected, searchQuery, reason: reason.trim() };
      const key = JSON.stringify(decision);
      const requestId = pending.current?.key === key ? pending.current.requestId : crypto.randomUUID();
      pending.current = { key, requestId };
      const response = await fetch('/api/maintenance/availability/review/reconcile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...decision, requestId }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        setFinished(true);
        const message = 'La evidencia cambió. Revisa nuevamente el corte antes de confirmar.';
        setError(message);
        onDecision?.(message);
        return;
      }
      const matchedFields = data?.receipt?.matchedFields;
      const validMatches = Array.isArray(matchedFields) && matchedFields.length > 0
        && matchedFields.every(match => ['Código', 'Nombre', 'Patente'].includes(match?.field)
          && typeof match?.value === 'string' && match.value.length > 0
          && Array.isArray(match?.terms) && match.terms.length > 0
          && match.terms.every((term: unknown) => typeof term === 'string' && term.length > 0));
      if (!response.ok || typeof data?.receipt?.decisionId !== 'string' || !validMatches) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'No se pudo comprobar el comprobante. Reintenta sin cambiar la selección.');
      }
      setFinished(true);
      const matchSummary = matchedFields.map((match: { field: string; value: string; terms: string[] }) =>
        `${match.field}: “${match.value}” (términos: ${match.terms.join(', ')})`).join(' · ');
      onDecision?.(`Identidad confirmada. Comprobante: coincidió en ${matchSummary}. El estado y la ubicación siguen sujetos a revisión.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo comprobar la decisión. Reintenta la misma solicitud.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <details name="availability-equipment-review" className="min-w-0 pt-1">
      <summary className="cursor-pointer py-2 text-sm font-medium text-primary">Revisar equipo</summary>
      <div className="max-w-2xl space-y-3 pb-2">
        {evidence && <div className="space-y-1"><p className="text-sm font-medium">Respaldo del reporte</p>{evidence}</div>}
        <p className="text-sm text-muted-foreground">Encuentra el equipo que corresponde al reporte de {mine}.</p>
        <form className="space-y-2" onSubmit={event => { event.preventDefault(); void search(); }}>
        <label className="grid gap-1 text-sm">
          Código, patente o nombre
          <input type="search" maxLength={120} disabled={loading || saving || finished} value={query}
            onChange={event => { setQuery(event.target.value); setResult(null); setSelected(''); setError(''); }}
            className="min-w-0 w-full rounded-md border bg-background px-2 py-2" />
        </label>
        <p className="text-xs text-muted-foreground">Combina palabras del nombre, código o patente en cualquier orden. La búsqueda exige todos los términos y solo propone candidatos para revisión.</p>
        {!validQuery && <p className="text-xs text-muted-foreground">Usa entre 2 y 80 caracteres: letras, números, espacios o guiones.</p>}
        <Button type="submit" size="sm" variant={selected ? 'outline' : 'default'} disabled={!validQuery || loading || saving || finished}>
          {loading ? 'Buscando…' : 'Buscar equipo'}
        </Button>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <fieldset className="min-w-0 divide-y" disabled={loading || saving || finished}>
            <legend className="pb-2 text-sm font-medium">Posibles coincidencias</legend>
            {result.candidates.length === 0 && <p className="text-muted-foreground">No se encontraron coincidencias.</p>}
            {result.truncated && <p className="text-muted-foreground">Primeros 20 resultados. Refina la búsqueda para ver otros candidatos.</p>}
            {result.candidates.map(candidate => (
              <label key={candidate.id} className="flex min-h-11 cursor-pointer items-start gap-3 py-3">
                <input type="radio" name={group} checked={selected === candidate.id} onChange={() => setSelected(candidate.id)} className="mt-1" />
                <span className="min-w-0 break-words">
                  <span className="block font-medium">
                    <HighlightedText value={candidate.name || 'Equipo sin nombre'} field="Nombre" matches={candidate.matches} />
                    {' · '}
                    <HighlightedText value={candidate.asset_code || 'Sin código'} field="Código" matches={candidate.matches} />
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {candidate.license_plate && <><HighlightedText value={candidate.license_plate} field="Patente" matches={candidate.matches} /> · </>}
                    {candidate.location || 'Sin ubicación'}
                    {candidate.asset_type && <> · {candidate.asset_type}</>}
                    {candidate.validation_status && <> · {candidate.validation_status}</>}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    Coincidió en: {candidate.matches.map(match => `${match.field}: “${match.value}” · ${match.terms.join(', ')}`).join(' · ')}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {!canConfirm && <p className="text-sm text-muted-foreground">Puedes buscar equipos, pero no confirmar la identidad en esta revisión.</p>}
        {canConfirm && selected && !finished && (
          <div className="space-y-3">
            <label className="grid gap-1 text-sm">
              ¿Por qué es el mismo equipo?
              <textarea rows={2} minLength={10} maxLength={500} disabled={saving} value={reason}
                onChange={event => setReason(event.target.value)}
                className="min-w-0 w-full rounded-md border bg-background px-2 py-2" />
            </label>
            <p className="text-sm text-muted-foreground">Indica el respaldo (mínimo 10 caracteres). Confirmar sólo identifica el equipo; su estado y ubicación siguen pendientes de revisión.</p>
            <Button type="button" size="sm" disabled={!canSubmit} onClick={() => void confirm()}>
              {saving ? 'Confirmando…' : 'Confirmar identidad'}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}
