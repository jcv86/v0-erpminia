import { NextRequest, NextResponse } from 'next/server';
import { resolveAuthContext } from '@/lib/api/auth-session';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { LAPATAGUA_ORGANIZATION_ID } from '@/lib/api/lapatagua-eecc-portal';

export const dynamic = 'force-dynamic';

const BUCKET = 'module-documents';

// GET /api/carpeta-arranque/[id]/download?slot=<slot_index>
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await resolveAuthContext(request);
  if (!auth) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const organizationId = auth.organizationId || auth.user.organization_id;
  if (organizationId !== LAPATAGUA_ORGANIZATION_ID) {
    return NextResponse.json({ error: 'Sin acceso a esta organización' }, { status: 403 });
  }

  const [legal, hse] = await Promise.all([
    getModuleAccessLevel(auth.user.id, auth.role, MODULE_KEYS.LEGAL_EECC),
    getModuleAccessLevel(auth.user.id, auth.role, MODULE_KEYS.HSE_DOCUMENTACION),
  ]);
  if (legal === 'SR' && hse === 'SR') return NextResponse.json({ error: 'Sin permiso de lectura documental' }, { status: 403 });
  const { id: carpetaId } = await params;
  const slotIndex = Number(request.nextUrl.searchParams.get('slot'));
  const download = request.nextUrl.searchParams.get('download') === '1';
  const preview = request.nextUrl.searchParams.get('preview') === '1';

  if (!Number.isSafeInteger(slotIndex) || slotIndex < 1) {
    return NextResponse.json({ error: 'slot es requerido' }, { status: 400 });
  }

  const supabase = getSupabaseServerClient();

  const { data: folder, error: folderError } = await supabase
    .from('carpetas_arranque')
    .select('organization_id, empresa_rut')
    .eq('id', carpetaId)
    .maybeSingle();

  if (folderError || !folder || (folder.organization_id && folder.organization_id !== organizationId)) {
    return NextResponse.json({ error: 'Carpeta no disponible' }, { status: 404 });
  }

  // Legacy folders require a matching active contractor in the caller's organization.
  if (!folder.organization_id) {
    if (!folder.empresa_rut) return NextResponse.json({ error: 'Carpeta no disponible' }, { status: 404 });
    const { data: company, error: companyError } = await supabase
      .from('eecc')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .eq('rut', folder.empresa_rut)
      .limit(1)
      .maybeSingle();
    if (companyError || !company) {
      return NextResponse.json({ error: 'Carpeta fuera de la organización' }, { status: 403 });
    }
  }

  const { data: doc, error } = await supabase
    .from('carpeta_documentos')
    .select('file_path, file_name')
    .eq('carpeta_id', carpetaId)
    .eq('slot_index', slotIndex)
    .maybeSingle();

  if (error || !doc || !doc.file_path) {
    return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
  }

  if (preview && !doc.file_name?.toLowerCase().endsWith('.pdf')) {
    return NextResponse.json({ error: 'Vista previa disponible para PDF' }, { status: 415 });
  }

  const { data: signedData, error: signError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(doc.file_path, 300, download ? { download: doc.file_name || true } : undefined);

  if (signError || !signedData.signedUrl) {
    return NextResponse.json({ error: 'Error al generar URL de descarga' }, { status: 500 });
  }

  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  if (preview) {
    const range = request.headers.get('range');
    const file = await fetch(signedData.signedUrl, {
      cache: 'no-store',
      headers: range ? { Range: range } : undefined,
    }).catch(() => null);
    if (!file?.ok || !file.body) {
      return NextResponse.json({ error: 'No se pudo abrir el PDF' }, { status: 502, headers });
    }

    const responseHeaders = new Headers({
      ...headers,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
    for (const header of ['accept-ranges', 'content-length', 'content-range']) {
      const value = file.headers.get(header);
      if (value) responseHeaders.set(header, value);
    }

    return new NextResponse(file.body, { status: file.status, headers: responseHeaders });
  }
  if (download) return NextResponse.redirect(signedData.signedUrl, { headers });

  return NextResponse.json({ url: signedData.signedUrl, file_name: doc.file_name }, { headers });
}
