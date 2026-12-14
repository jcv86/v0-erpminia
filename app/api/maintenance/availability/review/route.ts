import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext, hasMaintenanceWriteRole } from '@/lib/api/organization-context';
import { loadAvailabilityReview } from '@/lib/maintenance/load-availability-review';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }

  const cutoff = request.nextUrl.searchParams.get('corte');
  if (cutoff !== null) {
    const date = new Date(`${cutoff}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== cutoff) {
      return NextResponse.json({ error: 'La fecha de corte no es válida.' }, { status: 400 });
    }
  }

  try {
    const data = await loadAvailabilityReview(context, { cutoff: cutoff ?? undefined, includeEvidence: true });
    if (data.review.status === 'unavailable') {
      return NextResponse.json({ error: 'No se pudo comprobar el corte completo.' }, { status: 503 });
    }
    const canConfirmIdentity = access.canWrite && hasMaintenanceWriteRole(context.role)
      && process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED === 'true';
    return NextResponse.json({ ...data, canConfirmIdentity }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No fue posible consultar las excepciones.' }, { status: 503 });
  }
}
