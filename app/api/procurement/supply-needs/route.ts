export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { partitionSupplyNeeds, supplyNeedDisposition } from '@/lib/procurement/supply-need-eligibility.mjs';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId) return fail('Organización no verificable', 403);

  try {
    const { data, error } = await context.supabase
      .schema('intelligence')
      .from('work_order_supply_status')
      .select('*')
      .eq('organization_id', context.organizationId)
      .in('supply_status', ['open', 'pending', 'ready_for_procurement'])
      .gt('shortage_lines', 0)
      .order('required_date', { ascending: true, nullsFirst: false }).limit(501);

    if (error) throw error;

    const rows = data || [];
    if (rows.length > 500) return fail('La cola excede el límite de verificación; revisar cobertura.', 503);
    const orderIds: string[] = [...new Set<string>(rows.map(row => String(row.work_order_id)).filter(Boolean))];
    const orders = orderIds.length ? await context.supabase.from('maintenance_work_orders')
      .select('id,organization_id,status,closed_at').eq('organization_id', context.organizationId).in('id', orderIds).limit(501) : { data: [], error: null };
    if (orders.error) throw orders.error;
    return NextResponse.json({ ...partitionSupplyNeeds(rows, orders.data || []), canEdit: access.canWrite,
      semantics: 'Los faltantes registrados de OT activas requieren revisión de stock antes de comprar. Los de OT terminadas permanecen como conciliación histórica.',
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[procurement/supply-needs]', error instanceof Error ? error.name : 'query_error');
    return fail('No se pudo verificar la necesidad de abastecimiento', 503);
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS, true);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId) return fail('Organización no verificable', 403);

  try {
    const body = await request.json().catch(() => null);
    if (typeof body?.supplyNeedId !== 'string' || !uuid.test(body.supplyNeedId)) return fail('Falta una necesidad válida', 400);
    const needResult = await context.supabase.schema('intelligence').from('work_order_supply_status')
      .select('*').eq('organization_id', context.organizationId).eq('supply_need_id', body.supplyNeedId).maybeSingle();
    if (needResult.error) throw needResult.error;
    const need = needResult.data;
    if (!need) return fail('Necesidad no encontrada', 404);
    const orderResult = await context.supabase.from('maintenance_work_orders')
      .select('id,organization_id,status,closed_at').eq('organization_id', context.organizationId).eq('id', need.work_order_id).maybeSingle();
    if (orderResult.error) throw orderResult.error;
    const disposition = supplyNeedDisposition(need, orderResult.data);
    if (disposition !== 'active' && disposition !== 'linked') return fail('La necesidad corresponde a una OT terminada o requiere conciliación; no puede generar una nueva compra.', 409);
    const requestedByName = context.userName || context.userEmail || null;

    const { data, error } = await context.supabase.rpc('convert_supply_need_to_intake_request', {
      p_supply_need_id: body.supplyNeedId,
      p_requested_by: context.userId,
      p_requested_by_name: requestedByName,
    });

    if (error) {
      if (error.code === '55000') return fail('La necesidad cambió o la OT ya no está activa. Actualiza la bandeja.', 409);
      if (error.code === '42501') return fail('Sin autorización para esta necesidad.', 403);
      throw error;
    }

    const { data: intake, error: intakeError } = await context.supabase
      .from('procurement_intake_flow')
      .select('*')
      .eq('organization_id', context.organizationId)
      .eq('id', data)
      .single();

    if (intakeError) throw intakeError;

    return NextResponse.json({ intake }, { status: disposition === 'linked' ? 200 : 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[procurement/supply-needs]', error instanceof Error ? error.name : 'query_error');
    return fail('No se pudo verificar la necesidad de abastecimiento', 503);
  }
}
