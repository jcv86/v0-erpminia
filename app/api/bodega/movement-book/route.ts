export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const QUANTITY = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,6})?$/;

async function getContext(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return { ok: false as const, response: access.response };
  const context = await getOrganizationContext(request);
  if (!context.ok) return { ok: false as const, response: context.response };
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId) {
    return { ok: false as const, response: NextResponse.json({ error: 'No se pudo verificar tu organización.' }, { status: 403 }) };
  }
  return { ok: true as const, context };
}

async function centralWarehouse(context: Extract<Awaited<ReturnType<typeof getOrganizationContext>>, { ok: true }>) {
  const { data, error } = await context.supabase.from('warehouses').select('id,name,code')
    .eq('organization_id', context.organizationId).eq('code', '002').maybeSingle();
  if (error) throw error;
  return data;
}

async function canPost(context: Extract<Awaited<ReturnType<typeof getOrganizationContext>>, { ok: true }>, warehouseId: string) {
  const [{ data: assignment, error: assignmentError }, { data: profile, error: profileError }] = await Promise.all([
    context.supabase.from('bodega_stock_verifier_assignments').select('id,expires_at')
      .eq('organization_id', context.organizationId).eq('warehouse_id', warehouseId)
      .eq('profile_id', context.userId).eq('is_active', true).maybeSingle(),
    context.supabase.from('profiles').select('status').eq('id', context.userId)
      .eq('organization_id', context.organizationId).maybeSingle(),
  ]);
  if (assignmentError) throw assignmentError;
  if (profileError) throw profileError;
  return profile?.status === 'active' && !!assignment
    && (!assignment.expires_at || Date.parse(assignment.expires_at) > Date.now());
}

export async function GET(request: NextRequest) {
  const gate = await getContext(request);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  try {
    const warehouse = await centralWarehouse(context);
    if (!warehouse) return NextResponse.json({ error: 'Bodega Central (002) no está configurada.' }, { status: 503 });
    const requestedPage = Number(request.nextUrl.searchParams.get('page') || 0);
    const page = Number.isFinite(requestedPage) ? Math.min(1000, Math.max(0, Math.trunc(requestedPage))) : 0;
    const pageSize = 100;
    const [{ data: entries, error: entriesError }, { data: openings, error: openingsError }, { data: pilotStock, error: stockError }, { data: counts, error: countsError }, canWrite] = await Promise.all([
      context.supabase.from('bodega_motil_movement_book_queue_v1')
        .select('id,book_sequence,canonical_product_id,product_code,product_name,unit_of_measure,movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,ledger_balance,count_id,reference_doc,reference_id,reason,actor_profile_id,actor_auth_user_id,created_at')
        .eq('organization_id', context.organizationId).eq('warehouse_id', warehouse.id)
        .order('book_sequence', { ascending: false }).range(page * pageSize, page * pageSize + pageSize),
      context.supabase.from('bodega_motil_movement_book_v1').select('count_id')
        .eq('organization_id', context.organizationId).eq('warehouse_id', warehouse.id)
        .eq('movement_kind', 'opening').not('count_id', 'is', null).range(0, 19),
      context.supabase.from('bodega_motil_pilot_stock_v1')
        .select('stock_id,canonical_product_id,product_code,product_name,unit_of_measure,quantity_on_hand,quantity_reserved,quantity_available,count_id,opened_at')
        .eq('organization_id', context.organizationId).eq('warehouse_id', warehouse.id)
        .order('product_code', { ascending: true }),
      context.supabase.from('bodega_motil_stock_count_queue_v1')
        .select('id,canonical_product_id,product_code,product_name,unit_of_measure,counted_quantity,counted_by,counted_at,reviewed_by,reviewed_at,decision')
        .eq('organization_id', context.organizationId).eq('warehouse_id', warehouse.id)
        .eq('decision', 'approved_for_opening').order('counted_at', { ascending: false }).range(0, 99),
      canPost(context, warehouse.id),
    ]);
    if (entriesError) throw entriesError;
    if (openingsError) throw openingsError;
    if (stockError) throw stockError;
    if (countsError) throw countsError;
    const openedCountIds = new Set((openings || []).map((row: any) => row.count_id));
    const approvedCounts = counts || [];
    return NextResponse.json({
      warehouse,
      entries: (entries || []).slice(0, pageSize),
      pilotStock: pilotStock || [],
      approvedCounts,
      openingCandidates: approvedCounts.filter((count: any) => !openedCountIds.has(count.id)),
      canPost,
      page,
      hasMore: (entries || []).length > pageSize,
      pilotLimit: 15,
      pilotCount: pilotStock?.length || 0,
      sourceSystem: 'MOTIL',
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[bodega/movement-book][GET]', error);
    return NextResponse.json({ error: 'No se pudo cargar el libro de movimientos MOTIL.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await getContext(request);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 8000) throw new Error('invalid-body');
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid-body');
  } catch {
    return NextResponse.json({ error: 'Revisa los datos enviados.' }, { status: 400 });
  }
  const action = String(body.action || '');
  const requestId = String(body.requestId || '');
  if (!['opening', 'receipt', 'adjustment'].includes(action) || !UUID.test(requestId)) {
    return NextResponse.json({ error: 'Indica un movimiento válido y su identificador de solicitud.' }, { status: 400 });
  }
  if ((action === 'opening' || action === 'adjustment') && !UUID.test(String(body.countId || ''))) {
    return NextResponse.json({ error: 'Selecciona un conteo aprobado por una segunda persona.' }, { status: 400 });
  }
  if (action === 'receipt' && (!UUID.test(String(body.canonicalProductId || ''))
    || !QUANTITY.test(String(body.quantity ?? '').trim().replace(',', '.')))) {
    return NextResponse.json({ error: 'Indica un producto del piloto y una cantidad válida.' }, { status: 400 });
  }
  try {
    const warehouse = await centralWarehouse(context);
    if (!warehouse) return NextResponse.json({ error: 'Bodega Central (002) no está configurada.' }, { status: 503 });
    if (!await canPost(context, warehouse.id)) {
      return NextResponse.json({ error: 'Necesitas una asignación vigente para registrar movimientos en Bodega Central.' }, { status: 403 });
    }
    const payload = {
      ...body,
      action: undefined,
      requestId,
      ...(action === 'receipt' ? { quantity: String(body.quantity).trim().replace(',', '.') } : {}),
    };
    delete (payload as Record<string, unknown>).action;
    const { data, error } = await context.supabase.rpc('motil_bodega_movement_command_v1', {
      p_organization_id: context.organizationId,
      p_actor_profile_id: context.userId,
      p_action: action,
      p_payload: payload,
    });
    if (error) {
      const message = error.message || '';
      const status = /not_authorized/.test(message) ? 403
        : /not_found|stock_not_found/.test(message) ? 404
        : /invalid_|required|reason_required|no_adjustment|already_posted|ambiguous|limit_reached|below_reserved|idempotency_conflict|new_zero|material_not_in_pilot|approved_by/.test(message) ? 409 : 500;
      return NextResponse.json({ error: status === 500 ? 'No fue posible registrar el movimiento. No se modificó el stock.' : 'No se pudo registrar el movimiento: revisa autorización, conteo y saldo.' }, { status });
    }
    return NextResponse.json({ recorded: true, movement: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[bodega/movement-book][POST]', error);
    return NextResponse.json({ error: 'No fue posible registrar el movimiento. No se modificó el stock.' }, { status: 500 });
  }
}
