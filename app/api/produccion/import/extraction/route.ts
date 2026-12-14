import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { extractionFileLimit, parseExtractionStatistics } from '@/lib/production/extraction-statistics';
import { readPreparedMinasMail, markPreparedMinasMailImported } from '@/lib/production/minas-mail-intake';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const latest = await context.supabase.from('production_source_documents')
    .select('source_file,period_end')
    .eq('organization_id', context.organizationId).eq('canonical_role', 'canonical')
    .ilike('source_file', 'ESTADISTICAS DE PRODUCCION %.xlsx')
    .not('period_end', 'is', null).order('period_end', { ascending: false }).limit(1).maybeSingle();
  if (latest.error) return failure('No se pudo consultar el corte canónico.', 503);
  let prepared: Array<{ id: string; filename: string; source_cutoff_date: string | null; email_sent_at: string | null }> = [];
  let mailWarning = false;
  if (access.canWrite) {
    let query = context.supabase.from('motil_email_source_manifest').select('id,filename,source_cutoff_date,email_sent_at')
      .eq('organization_id', context.organizationId).eq('domain', 'production').eq('download_state','downloaded').eq('ingest_state','prepared');
    if (latest.data?.period_end) query = query.gt('source_cutoff_date',latest.data.period_end);
    const mail = await query.order('source_cutoff_date',{ascending:false}).limit(10);
    if (mail.error) mailWarning = true;
    else prepared = mail.data ?? [];
  }
  return NextResponse.json({ current: latest.data, canWrite: access.canWrite, prepared, mailWarning }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (Number(request.headers.get('content-length')) > extractionFileLimit + 16 * 1024) {
    return failure('El archivo supera el límite de 4 MiB.', 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const manifestId = form?.get('manifestId');
  const intent = form?.get('intent');
  const fromMail = typeof manifestId === 'string' && manifestId.length > 0;
  if ((intent !== 'preview' && intent !== 'import') || (fromMail && file) || (!fromMail && (!(file instanceof File) || !file.size))) {
    return failure('Selecciona un archivo XLSX o un correo preparado y una acción válida.', 400);
  }
  if (file instanceof File && file.size > extractionFileLimit) return failure('El archivo supera el límite de 4 MiB.', 413);
  let mail: Awaited<ReturnType<typeof readPreparedMinasMail>> | null = null;
  if (fromMail) {
    try { mail = await readPreparedMinasMail(context.supabase, context.organizationId, manifestId); }
    catch { return failure('El correo preparado no está disponible o tiene una versión en conflicto. Revisa su origen.',409); }
  }
  const filename = mail?.filename ?? (file as File).name;
  let parsed: ReturnType<typeof parseExtractionStatistics>;
  try {
    parsed = parseExtractionStatistics(filename, mail?.bytes ?? Buffer.from(await (file as File).arrayBuffer()));
    if (mail && (parsed.sha256 !== mail.row.source_sha256 || parsed.cutoff !== mail.row.source_cutoff_date)) return failure('El archivo de correo no coincide con el corte preparado.',409);
  } catch (error) {
    return failure(error instanceof Error ? error.message : 'El XLSX de extracción no pudo abrirse.', 422);
  }
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  if (parsed.cutoff > today) return failure('El corte de extracción es posterior a la fecha actual.', 422);
  const { records, ...summary } = parsed;
  if (intent === 'preview') return NextResponse.json({ ...summary, recordCount: records.length });

  const reference = mail?.reference ?? form?.get('reference');
  if (typeof reference !== 'string' || reference.trim().length < 5 || reference.trim().length > 500) {
    return failure('Indica el correo, documento o registro de origen de La Patagua.', 422);
  }
  if (form?.get('sha256') !== parsed.sha256) return failure('El archivo cambió. Vuelve a generar la vista previa.', 409);

  const saved = await context.supabase.rpc('import_production_extraction_statistics', {
    p_org: context.organizationId, p_actor: context.userId, p_file: parsed.sourceFile,
    p_sha256: parsed.sha256, p_cutoff: parsed.cutoff, p_sheet: parsed.sheetName,
    p_original_name: filename, p_reference: reference.trim(), p_rows: records,
  });
  if (saved.error || !saved.data) return failure('No se pudo confirmar la materialización de extracción.', 503);
  if (saved.data.status === 'conflict') {
    return failure('Ya existe un corte igual o posterior, o el documento ya registrado requiere reconciliación.', 409);
  }
  if (saved.data.status !== 'imported' && saved.data.status !== 'already_imported' && saved.data.status !== 'reconciled') {
    return failure('No se pudo confirmar la materialización de extracción.', 503);
  }
  const mailReconciled = mail ? await markPreparedMinasMailImported(context.supabase, context.organizationId, mail.row) : null;
  return NextResponse.json({ ...summary, status: saved.data.status, recordCount: saved.data.recordCount, correctedCount: saved.data.correctedCount, mailReconciled });
}
