export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { getPortalAttemptKey, verifyPortalCredential } from '@/lib/api/lapatagua-eecc-portal';
import {
  buildSubcontractorSessionPayload,
  createSubcontractorCookieValue,
  findPortalAccount,
  resolvePortalAccess,
  normalizeRutDigits,
} from '@/lib/subcontractor-session';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rutInput = typeof body?.rut === 'string' ? body.rut : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const rut = normalizeRutDigits(rutInput);

    if (!/^[0-9]{1,8}[0-9K]$/.test(rut)) {
      return NextResponse.json({ error: 'El RUT es obligatorio' }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    const attemptKey = getPortalAttemptKey(rut, request);
    const { data: attempts, error: attemptError } = await supabase.rpc('eecc_portal_login_attempt', {
      p_attempt_key: attemptKey, p_success: false,
    });
    if (attemptError) return NextResponse.json({ error: 'Acceso no disponible' }, { status: 503 });
    const attempt = Array.isArray(attempts) ? attempts[0] : attempts;
    if (!attempt?.allowed) return NextResponse.json({ error: 'Demasiados intentos' }, {
      status: 429, headers: { 'Retry-After': String(attempt?.retry_after_seconds || 1800) },
    });
    const account = await findPortalAccount(supabase, rut);
    const valid = await verifyPortalCredential(password, account?.password_hash);
    if (!account || !valid) {
      return NextResponse.json({ error: 'Credenciales inválidas' }, { status: 401 });
    }

    const access = await resolvePortalAccess(supabase, rut, account);
    if (!access) return NextResponse.json({ error: 'Credenciales inválidas' }, { status: 401 });
    const { eecc, carpeta, warning } = access;
    const { error: resetError } = await supabase.rpc('eecc_portal_login_attempt', {
      p_attempt_key: attemptKey, p_success: true,
    });
    if (resetError) return NextResponse.json({ error: 'Acceso no disponible' }, { status: 503 });

    const sessionPayload = buildSubcontractorSessionPayload({
      rut,
      eeccId: eecc.id,
      accountRevision: account.revision,
      eeccName: eecc.name,
      contactoEmail: eecc.email || undefined,
      maxAgeSeconds: 8 * 60 * 60,
    });

    const cookieValue = await createSubcontractorCookieValue(sessionPayload);
    const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';

    const response = NextResponse.json({
      success: true,
      session: {
        rut,
        eecc: {
          id: eecc.id,
          name: eecc.name,
          rut: eecc.rut,
          representative: eecc.representative,
          email: eecc.email,
          phone: eecc.phone,
          is_active: eecc.is_active,
          notes: eecc.notes,
        },
        carpeta,
        can_upload: Boolean(carpeta),
        warning,
      },
    });

    response.cookies.set('subcontractor_token', cookieValue, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 60 * 60,
    });

    return response;
  } catch (error) {
    console.error('[portal-subcontratistas] login error:', error);
    return NextResponse.json({ error: 'No se pudo iniciar sesion' }, { status: 500 });
  }
}
