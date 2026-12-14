'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatePanel } from '@/components/ui/state-panel';
import type { ReviewMine, ReviewSummary } from '@/lib/maintenance/reported-availability-review.mjs';

type ReviewResponse = { review: ReviewSummary; availableCutoffs: string[] };
const endpoint = '/api/maintenance/availability/review';
const number = new Intl.NumberFormat('es-CL');

const labels: Record<ReviewMine['state'], { title: string; next: string }> = {
  no_source: { title: 'Sin reporte del corte', next: 'Recuperar o vincular el reporte' },
  source_conflict: { title: 'Versiones en conflicto', next: 'Resolver la fuente oficial' },
  empty: { title: 'Sin equipos reportados', next: 'Revisar el contenido de la fuente' },
  review_required: { title: 'Evidencia por revisar', next: 'Resolver las excepciones' },
  approved: { title: 'Evidencia del corte aprobada', next: 'Consultar el respaldo' },
};
const priority: Record<ReviewMine['state'], number> = {
  no_source: 0, source_conflict: 1, empty: 2, review_required: 3, approved: 4,
};

function formatDate(date: string | null) {
  if (!date) return 'Sin fecha';
  const [year, month, day] = date.split('-');
  return year && month && day ? day + '/' + month + '/' + year : date;
}

async function fetchReview(url: string): Promise<ReviewResponse> {
  const response = await fetch(url, { cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'No fue posible consultar el corte.');
  return data;
}

export function AvailabilityDailyReadiness() {
  const { data, error, isLoading, mutate } = useSWR<ReviewResponse, Error>(
    endpoint, fetchReview, { shouldRetryOnError: false },
  );

  if (isLoading) return <StatePanel tone="loading" title="Cargando el estado de las faenas" />;
  if (error) return <StatePanel tone="error" title="No se pudo consultar el estado diario"
    description={error.message}
    actions={<Button type="button" variant="outline" onClick={() => void mutate()}>
      <RefreshCw className="size-4" aria-hidden="true" /> Reintentar
    </Button>} />;

  const review = data?.review;
  if (!review || review.status === 'unavailable') {
    return <StatePanel tone="warning" title="Corte sin verificar"
      description="No se publican conclusiones cuando falta evidencia del corte." />;
  }

  const sorted = [...review.mines].sort((a, b) =>
    priority[a.state] - priority[b.state] || a.mine.localeCompare(b.mine, 'es-CL'));
  const pending = sorted.filter(item => item.state !== 'approved').length;
  const stale = review.status === 'stale';
  return (
    <section className="space-y-4" aria-label="Estado diario de disponibilidad por faena">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Estado de los reportes por faena</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {review.cutoff ? 'Corte ' + formatDate(review.cutoff) : 'Sin corte reciente'}
            {' · '}{number.format(pending)} faenas con pendientes
            {' · '}{number.format(review.exceptionCount ?? 0)} excepciones
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/dashboard/mantenimiento/disponibilidad/revision">
            Abrir cola de excepciones <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>
      {stale && <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm">
        El último corte es anterior a hoy. Su estado no acredita disponibilidad actual.
      </p>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {sorted.map(item => {
          const exceptions = review.exceptions.filter(entry => entry.mine === item.mine).length;
          const state = labels[item.state];
          return (
            <Card key={item.mine} className="min-w-0 shadow-none">
              <CardHeader className="space-y-2 pb-2">
                <CardTitle className="text-base">{item.mine}</CardTitle>
                <Badge variant={item.state === 'approved' && !stale ? 'secondary' : 'outline'}
                  className="w-fit">{stale && item.state === 'approved' ? 'Reporte antiguo' : state.title}</Badge>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  Último reporte: {formatDate(item.latestReportDate)}
                </p>
                <p>{number.format(exceptions)} excepciones · {number.format(item.reported ?? 0)} equipos reportados</p>
                {item.reported !== null && <p className="text-muted-foreground">
                  {number.format(item.identityPending ?? 0)} sin identidad · {number.format(item.locationPending ?? 0)} ubicación
                  {' · '}{number.format(item.reviewPending ?? 0)} por revisar
                </p>}
                <p className="font-medium">{stale && item.state === 'approved'
                  ? 'Obtener el reporte de hoy' : state.next}</p>
                <Link className="inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"
                  href={'/dashboard/mantenimiento/disponibilidad/revision?faena=' + encodeURIComponent(item.mine)}>
                  Ver faena <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Este panel informa cobertura y revisiones. Un estado reportado no equivale a disponibilidad horaria ni habilita la conciliación productiva.
      </p>
    </section>
  );
}
