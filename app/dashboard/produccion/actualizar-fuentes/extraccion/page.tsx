'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatePanel } from '@/components/ui/state-panel';

const endpoint = '/api/produccion/import/extraction';
const tons = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });

type SourceStatus = { canWrite: boolean; current: { source_file: string; period_end: string } | null; prepared?: Array<{ id: string; filename: string; source_cutoff_date: string | null; email_sent_at: string | null }>; mailWarning?: boolean };
type Preview = {
  cutoff: string; sha256: string; sheetName: string; sourceFile: string; recordCount: number;
  summaries: Array<{ mine: string; actual: number; expected: number; monthly: number }>;
};
type ImportResult = Preview & { status: 'already_imported' | 'imported' | 'reconciled'; correctedCount?: number; mailReconciled?: boolean | null };
const importMessages: Record<ImportResult['status'], string> = {
  already_imported: 'El original ya estaba materializado.', imported: 'Corte materializado.', reconciled: 'Teórico al corte reconciliado con el original.',
};

async function responseJson<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? 'No fue posible consultar la extracción.');
  return result;
}

export default function ImportExtractionStatisticsPage() {
  const { data, error, isLoading, mutate } = useSWR<SourceStatus>(endpoint, async (url: string) => responseJson<SourceStatus>(await fetch(url)));
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState('');
  const [manifestId, setManifestId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);

  async function submit(intent: 'preview' | 'import', selectedMail?: string) {
    const mailId = selectedMail ?? manifestId;
    if ((!file && !mailId) || busy || (intent === 'import' && !preview)) return;
    setBusy(intent);
    setFailure('');
    if (intent === 'preview') {
      setPreview(null);
      setResult(null);
    }
    const form = new FormData();
    if (mailId) form.set('manifestId', mailId);
    else if (file) form.set('file', file);
    form.set('intent', intent);
    if (intent === 'import' && preview) {
      form.set('sha256', preview.sha256);
      if (!mailId) form.set('reference', reference);
    }
    try {
      const response = await fetch(endpoint, { method: 'POST', body: form });
      if (intent === 'preview') setPreview(await responseJson<Preview>(response));
      else {
        setResult(await responseJson<ImportResult>(response));
        void mutate();
      }
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : 'La operación de extracción no pudo completarse.');
    } finally {
      setBusy(null);
    }
  }

  return <main className="max-w-4xl space-y-6">
    <header className="space-y-2 border-b pb-5">
      <h1 className="text-3xl font-semibold tracking-tight">Estadísticas de extracción</h1>
      <p className="text-sm text-muted-foreground">Revisa los cortes recibidos por correo o carga el XLSX original de La Patagua. Comprueba el real, el teórico al corte y el programa mensual antes de materializar.</p>
      <Button variant="outline" size="sm" asChild><Link href="/dashboard/produccion/actualizar-fuentes">Volver a fuentes operacionales</Link></Button>
    </header>
    {isLoading && <StatePanel tone="loading" title="Consultando el corte de extracción" />}
    {error && <StatePanel tone="error" title="No se pudo consultar el corte" description={error.message} />}
    {data && <section className="rounded-lg border p-4">
      <h2 className="font-semibold">Último corte canónico</h2>
      <p className="break-words text-sm text-muted-foreground">{data.current ? `${data.current.period_end} · ${data.current.source_file}` : 'Sin documento de extracción registrado.'}</p>
      {!data.canWrite && <p className="mt-2 text-sm">Tu acceso a Producción es de solo lectura.</p>}
    </section>}
    {data?.canWrite && <section className="space-y-4 rounded-lg border p-4">
      <div className="space-y-2">
        <h2 className="font-semibold">Recibidos por correo</h2>
        {data.mailWarning && <p role="alert" className="text-sm text-muted-foreground">No fue posible consultar los correos preparados.</p>}
        {!data.mailWarning && !data.prepared?.length && <p className="text-sm text-muted-foreground">Sin nuevos cortes preparados por correo.</p>}
        {data.prepared?.map(source => <div key={source.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
          <span className="min-w-0 break-words text-sm">{source.source_cutoff_date} · {source.filename}</span>
          <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => {
            setFile(null); setManifestId(source.id); setReference(''); setPreview(null); setResult(null); setFailure('');
            void submit('preview', source.id);
          }}>{manifestId === source.id && busy === 'preview' ? 'Validando…' : 'Revisar corte'}</Button>
        </div>)}
      </div>
      <div className="space-y-2">
        <Label htmlFor="extraction-file">Archivo original (.xlsx, hasta 4 MiB)</Label>
        <Input id="extraction-file" type="file" accept=".xlsx" disabled={Boolean(busy)} onChange={event => {
          setFile(event.target.files?.[0] ?? null);
          setManifestId(null);
          setPreview(null);
          setResult(null);
          setFailure('');
        }} />
      </div>
      <Button type="button" variant="outline" disabled={!file || Boolean(busy)} onClick={() => void submit('preview')}>
        {busy === 'preview' ? 'Validando archivo…' : 'Validar y previsualizar'}
      </Button>
      {preview && <div className="space-y-4">
        <div>
          <h2 className="font-semibold">Corte {preview.cutoff}</h2>
          <p className="text-sm text-muted-foreground">Hoja {preview.sheetName} · {preview.recordCount} registros</p>
          <p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {preview.sha256}</p>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-96 text-left text-sm">
          <thead className="border-b"><tr><th scope="col" className="p-2">Mina</th><th scope="col" className="p-2">Extraído (TMS)</th><th scope="col" className="p-2">Teórico al corte (TMS)</th><th scope="col" className="p-2">Plan mensual (TMS)</th></tr></thead>
          <tbody>{preview.summaries.map(mine => <tr key={mine.mine} className="border-b"><th scope="row" className="p-2 font-medium">{mine.mine}</th><td className="p-2">{tons.format(mine.actual)}</td><td className="p-2">{tons.format(mine.expected)}</td><td className="p-2">{tons.format(mine.monthly)}</td></tr>)}</tbody>
        </table></div>
        {!result && <div className="space-y-2">
          {manifestId ? <p className="text-sm text-muted-foreground">Referencia al correo original vinculada automáticamente.</p> : <>
            <Label htmlFor="extraction-reference">Referencia documental de La Patagua</Label>
            <Input id="extraction-reference" placeholder="Correo original o identificador del documento" value={reference} maxLength={500} disabled={Boolean(busy)} onChange={event => setReference(event.target.value)} />
          </>}
          <Button type="button" disabled={(!manifestId && reference.trim().length < 5) || Boolean(busy)} onClick={() => void submit('import')}>
            {busy === 'import' ? 'Materializando…' : 'Confirmar y materializar'}
          </Button>
        </div>}
      </div>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {result && <p role="status" className="text-sm">
        {importMessages[result.status]} Se confirmaron {result.recordCount} registros del corte {result.cutoff}.{' '}
        {result.correctedCount ? `Indicadores corregidos · ${result.correctedCount}. ` : null}
        {result.mailReconciled === false && 'El corte quedó importado; su referencia de correo se conciliará en la próxima revisión. '}
        <Link className="underline" href="/dashboard/produccion/inteligencia">Ver avance por mina</Link>
      </p>}
    </section>}
  </main>;
}
