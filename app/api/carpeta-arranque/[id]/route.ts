import { NextRequest, NextResponse } from 'next/server';
import { resolveAuthContext } from '@/lib/api/auth-session';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { LAPATAGUA_ORGANIZATION_ID } from '@/lib/api/lapatagua-eecc-portal';

export const dynamic = 'force-dynamic';

// GET /api/carpeta-arranque/[id]  — full detail with all 19 document slots
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await resolveAuthContext(request);
  if (!auth) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if ((auth.organizationId || auth.user.organization_id) !== LAPATAGUA_ORGANIZATION_ID) return NextResponse.json({ error: 'Sin acceso a esta organización' }, { status: 403 });
  const [legal, hse] = await Promise.all([
    getModuleAccessLevel(auth.user.id, auth.role, MODULE_KEYS.LEGAL_EECC),
    getModuleAccessLevel(auth.user.id, auth.role, MODULE_KEYS.HSE_DOCUMENTACION),
  ]);
  if (legal === 'SR' && hse === 'SR') return NextResponse.json({ error: 'Sin permiso sobre la carpeta' }, { status: 403 });

  const { id } = await params;
  const supabase = getSupabaseServerClient();

  const { data: carpeta, error } = await supabase
    .from('carpetas_arranque')
    .select(`
      *,
      carpeta_documentos ( * )
    `)
    .eq('id', id)
    .order('slot_index', { referencedTable: 'carpeta_documentos', ascending: true })
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 404 });

  // Normalise shape: expose documentos as top-level array for component convenience
  const { carpeta_documentos: documentos, ...rest } = carpeta as typeof carpeta & { carpeta_documentos: unknown[] };
  return NextResponse.json({ carpeta: rest, documentos });
}
