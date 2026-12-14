export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import {
  resolvePortalSession,
  verifySubcontractorCookieValue,
} from '@/lib/subcontractor-session';

const REVIEWERS_EMAIL = ['eliasfernandez@lapatagua.cl'];

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifySubcontractorCookieValue(
    request.cookies.get('subcontractor_token')?.value
  );
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const { id: carpetaId } = await params;
  const supabase = getSupabaseServerClient();
  const access = await resolvePortalSession(supabase, session.user);
  if (!access) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (!access.carpeta) {
    return NextResponse.json({ error: access.warning }, { status: 409 });
  }

  if (access.carpeta.id !== carpetaId) {
    return NextResponse.json({ error: 'Carpeta no autorizada' }, { status: 403 });
  }

  const { data: carpeta, error: carpetaError } = await supabase
    .from('carpetas_arranque')
    .select('*, carpeta_documentos(id, file_name, l1_status, l2_status)')
    .eq('id', carpetaId)
    .single();

  if (carpetaError || !carpeta) {
    return NextResponse.json({ error: 'Carpeta no encontrada' }, { status: 404 });
  }

  if (!['pendiente', 'rechazado'].includes(carpeta.status)) {
    return NextResponse.json({ error: 'La carpeta ya fue enviada a revision' }, { status: 400 });
  }

  const docsWithFiles = carpeta.carpeta_documentos.filter((d: { file_name: string | null }) => d.file_name);
  if (carpeta.status === 'rechazado') {
    const remaining = carpeta.carpeta_documentos.filter((d: { l1_status: string | null; l2_status: string | null }) => d.l1_status === 'no_cumple' || d.l2_status === 'no_cumple');
    if (remaining.length) return NextResponse.json({ error: 'Corrige todos los documentos observados antes de reenviar' }, { status: 409 });
  }
  if (docsWithFiles.length === 0) {
    return NextResponse.json({ error: 'Debes cargar al menos un documento antes de enviar' }, { status: 400 });
  }

  const { data: submitted, error: updateError } = await supabase
    .from('carpetas_arranque')
    .update({ status: 'en_revision_l1', submitted_at: new Date().toISOString() })
    .eq('id', carpetaId)
    .eq('status', carpeta.status)
    .select('submitted_at')
    .maybeSingle();

  if (updateError) return NextResponse.json({ error: 'No se pudo enviar la carpeta' }, { status: 500 });
  if (!submitted?.submitted_at) {
    return NextResponse.json({ error: 'La carpeta cambió de estado. Actualiza antes de volver a enviarla.' }, { status: 409 });
  }

  const emailBody = `
La empresa "${carpeta.empresa_nombre}" envió su Carpeta de Arranque para revisión.

Documentos cargados: ${docsWithFiles.length}/${carpeta.carpeta_documentos.length}

Por favor ingresa al sistema para revisar y validar los documentos.

Carpeta ID: ${carpetaId}
Contacto EECC: ${carpeta.contacto_email || 'Sin correo'}
  `.trim();

  await Promise.allSettled(
    REVIEWERS_EMAIL.map((to) =>
      fetch(`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/sostenibilidad/notifications/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          subject: `Nueva Carpeta de Arranque lista para revision: ${carpeta.empresa_nombre}`,
          body: emailBody,
          type: 'carpeta_arranque_submitted',
        }),
      })
    )
  );

  return NextResponse.json({ message: 'Carpeta enviada a revisión', docsCount: docsWithFiles.length, submitted_at: submitted.submitted_at });
}
