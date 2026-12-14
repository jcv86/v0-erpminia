import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api/guard';
import { hashPortalCredential, LAPATAGUA_ORGANIZATION_ID } from '@/lib/api/lapatagua-eecc-portal';
import { getModuleAccessLevel, isAdminRole, MODULE_KEYS } from '@/lib/api/module-access';
import { currentCompliancePeriod, findActivePortalCompany, normalizeRutDigits } from '@/lib/subcontractor-session';
import { CARPETA_ARRANQUE_DOCUMENTS, IAS_PORTAL_REVIEWER_EMAIL, IAS_PORTAL_RUT } from '@/lib/carpeta-arranque';
import { getSupabaseServerClient } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

async function loadCompany(request: NextRequest, id: string) {
  const auth = await requireAuth(request);
  if (!auth.authorized || !auth.user) {
    return { response: auth.response || NextResponse.json({ error: 'No autenticado' }, { status: 401 }) } as const;
  }
  const isAdmin = isAdminRole(auth.role);
  if (auth.organizationId !== LAPATAGUA_ORGANIZATION_ID) {
    return { response: NextResponse.json({ error: 'Sin permiso para administrar el portal' }, { status: 403 }) } as const;
  }
  const canRotateIas = !isAdmin &&
    auth.user.email?.trim().toLowerCase() === IAS_PORTAL_REVIEWER_EMAIL &&
    await getModuleAccessLevel(auth.user.id, auth.role, MODULE_KEYS.LEGAL_EECC) === 'ED';
  if (!isAdmin && !canRotateIas) {
    return { response: NextResponse.json({ error: 'Sin permiso para administrar el portal' }, { status: 403 }) } as const;
  }
  const supabase = getSupabaseServerClient();
  const company = await findActivePortalCompany(supabase, id);
  if (!company) {
    return { response: NextResponse.json({ error: 'Empresa activa no encontrada' }, { status: 404 }) } as const;
  }
  const rut = normalizeRutDigits(company.rut);
  if (!isAdmin && rut !== IAS_PORTAL_RUT) {
    return { response: NextResponse.json({ error: 'Sin permiso para administrar el portal' }, { status: 403 }) } as const;
  }
  if (!/^[0-9]{1,8}[0-9K]$/.test(rut)) {
    return { response: NextResponse.json({ error: 'La empresa necesita un RUT válido' }, { status: 409 }) } as const;
  }
  return { supabase, rut, actorId: auth.user.id, isAdmin };
}

async function loadSettings(supabase: ReturnType<typeof getSupabaseServerClient>, id: string, rut: string) {
  const period = currentCompliancePeriod();
  const [folders, account] = await Promise.all([
    supabase.rpc('eecc_portal_folders', { p_organization_id: LAPATAGUA_ORGANIZATION_ID, p_rut: rut, p_period: period }),
    supabase.from('eecc_portal_accounts').select('folder_id, enabled, revision, rut').eq('eecc_id', id).maybeSingle(),
  ]);
  if (folders.error) throw folders.error;
  if (account.error) throw account.error;
  return {
    period,
    folders: (folders.data || []) as { id: string; empresa_nombre: string }[],
    account: account.data && {
      folder_id: account.data.folder_id, enabled: account.data.enabled, revision: account.data.revision,
      requires_password: !account.data.enabled || account.data.rut !== rut,
    },
  };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const context = await loadCompany(request, id);
    if (context.response) return context.response;
    const settings = await loadSettings(context.supabase, id, context.rut);
    if (!context.isAdmin && (!settings.account?.enabled || settings.account.requires_password)) {
      return NextResponse.json({ error: 'La cuenta de IAS debe estar habilitada para cambiar su clave' }, { status: 409 });
    }
    return NextResponse.json({ ...settings, canManageAccount: context.isAdmin });
  } catch (error) {
    console.error('[eecc-portal-access] read error:', error);
    return NextResponse.json({ error: 'No se pudo consultar el acceso al portal' }, { status: 503 });
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  if (!request.headers.get('content-type')?.match(/^application\/json(?:;|$)/i)) {
    return NextResponse.json({ error: 'Formato no admitido' }, { status: 415 });
  }
  try {
    const { id } = await params;
    const context = await loadCompany(request, id);
    if (context.response) return context.response;
    if (!context.isAdmin) return NextResponse.json({ error: 'Sin permiso para crear carpetas' }, { status: 403 });
    const { supabase, actorId } = context;
    const { data, error } = await supabase.rpc('eecc_portal_prepare_folder', {
      p_eecc_id: id, p_organization_id: LAPATAGUA_ORGANIZATION_ID, p_actor: actorId,
      p_documents: CARPETA_ARRANQUE_DOCUMENTS,
    });
    if (error?.code === '22023') {
      return NextResponse.json({ error: 'Completa el RUT y el correo de contacto de la empresa' }, { status: 409 });
    }
    if (error) throw error;
    return NextResponse.json({ folderId: data });
  } catch (error) {
    console.error('[eecc-portal-access] folder creation error:', error);
    return NextResponse.json({ error: 'No se pudo preparar la carpeta del período' }, { status: 503 });
  }
}

export async function PUT(request: NextRequest, { params }: Params) {
  if (!request.headers.get('content-type')?.match(/^application\/json(?:;|$)/i)) {
    return NextResponse.json({ error: 'Formato no admitido' }, { status: 415 });
  }
  try {
    const { id } = await params;
    const context = await loadCompany(request, id);
    if (context.response) return context.response;
    const { supabase, rut } = context;
    const body = await request.json().catch(() => null);
    if (!body || typeof body.enabled !== 'boolean' || (body.password != null && typeof body.password !== 'string')) {
      return NextResponse.json({ error: 'Configuración inválida' }, { status: 400 });
    }

    const { folders, account } = await loadSettings(supabase, id, rut);
    if (body.revision !== (account?.revision ?? null)) {
      return NextResponse.json({ error: 'El acceso cambió. Vuelve a abrir la configuración.' }, { status: 409 });
    }
    const password: string = body.password ?? '';
    if (!context.isAdmin) {
      if (!body.enabled || !account?.enabled || account.requires_password || body.folderId !== account.folder_id) {
        return NextResponse.json({ error: 'Legal solo puede cambiar la clave de la cuenta activa de IAS' }, { status: 403 });
      }
      if (password.length < 16 || password.length > 512 || !password.trim()) {
        return NextResponse.json({ error: 'La clave debe tener entre 16 y 512 caracteres' }, { status: 400 });
      }
      const result = await supabase.from('eecc_portal_accounts')
        .update({ password_hash: await hashPortalCredential(password), revision: randomUUID() })
        .eq('eecc_id', id)
        .eq('rut', rut)
        .eq('enabled', true)
        .eq('revision', account.revision)
        .select('eecc_id')
        .maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) return NextResponse.json({ error: 'El acceso cambió. Vuelve a abrir la configuración.' }, { status: 409 });
      return NextResponse.json({ success: true });
    }

    if (!body.enabled && !account) return NextResponse.json({ success: true });
    const needsPassword = body.enabled && (!account || account.requires_password);
    if ((needsPassword || password.length > 0) && (password.length < 16 || password.length > 512 || !password.trim())) {
      return NextResponse.json({ error: 'La clave debe tener entre 16 y 512 caracteres' }, { status: 400 });
    }
    if (body.enabled && !folders.some((folder) => folder.id === body.folderId)) {
      return NextResponse.json({ error: 'Selecciona una carpeta de esta empresa y del período actual' }, { status: 409 });
    }

    const changes: Record<string, unknown> = { enabled: body.enabled, revision: randomUUID() };
    if (body.enabled) {
      Object.assign(changes, { rut, folder_id: body.folderId });
      if (password) changes.password_hash = await hashPortalCredential(password);
    }
    const result = account
      ? await supabase.from('eecc_portal_accounts').update(changes).eq('eecc_id', id).eq('revision', account.revision).select('eecc_id').maybeSingle()
      : await supabase.from('eecc_portal_accounts').insert({ ...changes, eecc_id: id }).select('eecc_id').single();
    if (result.error?.code === '23505' || (!result.error && !result.data)) {
      return NextResponse.json({ error: 'El acceso cambió o ya existe una cuenta para este RUT' }, { status: 409 });
    }
    if (result.error) throw result.error;
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[eecc-portal-access] write error:', error);
    return NextResponse.json({ error: 'No se pudo guardar el acceso al portal' }, { status: 503 });
  }
}
