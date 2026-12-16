export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { voucherContext } from '@/lib/bodega/voucher-context';
import { uuid, voucherInput } from '@/lib/bodega/voucher-input.mjs';

export async function GET(request: NextRequest) {
  const gate = await voucherContext(request);
  if (!gate.ok) return gate.response;
  const { context, access, settings } = gate;
  const db = context.supabase;
  const org = context.organizationId;
  try {
    const mode = request.nextUrl.searchParams.get('mode');
    if (mode === 'access') return NextResponse.json({ allowed: true, canRequest: access.can_request }, { headers: { 'Cache-Control': 'private, no-store' } });
    if (mode === 'catalog') {
      const q = (request.nextUrl.searchParams.get('q') || '').slice(0, 80).replace(/[%_,().*"\\]/g, ' ').trim();
      if (q.length < 2) return NextResponse.json({ rows: [] });
      const { data, error } = await db.from('canonical_products_v1').select('id,product_code,name,unit').eq('organization_id', org).eq('is_active', true).eq('validation_status', 'valid').or(`product_code.ilike.%${q}%,name.ilike.%${q}%`).limit(30);
      if (error) throw error;
      const productIds = (data || []).map(product => product.id);
      let stockContext = new Map<string, {
        operational_quantity: string | number | null;
        legacy_motil_quantity: string | number | null;
        quantity_delta: string | number | null;
        reconciliation_state: string;
        laudus_stock_date: string | null;
        laudus_synced_at: string | null;
      }>();
      let stockContextUnavailable = false;
      if (productIds.length) {
        const snapshot = await db.from('bodega_inventory_operational_service_v1')
          .select('canonical_product_id,operational_quantity,legacy_motil_quantity,quantity_delta,reconciliation_state,laudus_stock_date,laudus_synced_at')
          .eq('organization_id', org)
          .in('canonical_product_id', productIds);
        if (snapshot.error) stockContextUnavailable = true;
        else stockContext = new Map((snapshot.data || []).map(row => [row.canonical_product_id, row]));
      }

      const workOrderId = request.nextUrl.searchParams.get('workOrderId');
      const duplicateByProduct = new Map<string, Array<{ folio: number; status: string; remainingQuantity: string | number }>>();
      let duplicateCheckUnavailable = false;
      if (workOrderId && uuid(workOrderId)) {
        let activeVoucherQuery = db.from('warehouse_consumption_vouchers')
          .select('folio,status,requested_by,warehouse_consumption_voucher_lines(canonical_product_id,quantity,delivered)')
          .eq('organization_id', org)
          .eq('work_order_id', workOrderId)
          .in('status', ['pending', 'approved'])
          .gt('expires_at', new Date().toISOString())
          .order('created_at', { ascending: false })
          .limit(200);
        if (!access.can_approve && !access.can_deliver) activeVoucherQuery = activeVoucherQuery.eq('requested_by', context.userId);
        const { data: activeVouchers, error: activeVoucherError } = await activeVoucherQuery;
        if (activeVoucherError) duplicateCheckUnavailable = true;
        else for (const voucher of activeVouchers || []) {
          for (const line of voucher.warehouse_consumption_voucher_lines || []) {
            const remaining = Number(line.quantity) - Number(line.delivered);
            if (remaining <= 0) continue;
            duplicateByProduct.set(line.canonical_product_id, [
              ...(duplicateByProduct.get(line.canonical_product_id) || []),
              { folio: voucher.folio, status: voucher.status, remainingQuantity: remaining },
            ]);
          }
        }
      }
      const rows = (data || []).map(product => ({
        ...product,
        inventoryContext: stockContextUnavailable
          ? { reconciliation_state: 'source_unavailable', operational_quantity: null, legacy_motil_quantity: null, quantity_delta: null, laudus_stock_date: null, laudus_synced_at: null }
          : stockContext.get(product.id) || { reconciliation_state: 'missing_source', operational_quantity: null, legacy_motil_quantity: null, quantity_delta: null, laudus_stock_date: null, laudus_synced_at: null },
        duplicateWorkOrderId: workOrderId && uuid(workOrderId) ? workOrderId : null,
        duplicateCheckUnavailable,
        existingVouchers: duplicateByProduct.get(product.id) || [],
      }));
      return NextResponse.json({ rows });
    }
    let query = db.from('warehouse_consumption_vouchers').select('*,warehouse_consumption_voucher_lines(*)').eq('organization_id', org);
    if (!access.can_approve && !access.can_deliver) query = query.eq('requested_by', context.userId);
    const qr = request.nextUrl.searchParams.get('qr');
    const view = request.nextUrl.searchParams.get('view');
    if (!qr && view === 'active') query = query.in('status', ['pending','approved']);
    if (!qr && view === 'history') query = query.in('status', ['delivered','rejected','cancelled']);
    if (qr) {
      if (!uuid(qr)) return NextResponse.json({ error: 'Código de vale inválido.' }, { status: 400 });
      query = query.eq('qr_reference', qr);
    }
    const [{ data: rows, error }, users, warehouses, orders, requesters] = await Promise.all([
      query.order('created_at', { ascending: false }).limit(100),
      db.from('profiles').select('id,full_name').eq('organization_id', org).eq('status', 'active').order('full_name').limit(500),
      db.from('warehouses').select('id,name,code').eq('organization_id', org).eq('code', '002'),
      db.from('maintenance_work_orders').select('id,work_order_number,title').eq('organization_id', org).not('created_by', 'is', null).not('status', 'in', '(completed,cancelled,closed)').order('created_at', { ascending: false }).limit(100),
      db.from('warehouse_voucher_access').select('profile_id,expires_at,profiles!inner(full_name,status)').eq('organization_id', org).eq('can_request', true).eq('profiles.status', 'active').gt('expires_at', new Date().toISOString()).limit(100),
    ]);
    if (error || users.error || warehouses.error || orders.error || requesters.error) throw error || users.error || warehouses.error || orders.error || requesters.error;
    const voucherRows = (rows || []) as Array<{
      warehouse_id: string;
      warehouse_consumption_voucher_lines: Array<{ id: string; canonical_product_id: string }>;
      [key: string]: unknown;
    }>;
    const productIds = Array.from(new Set(voucherRows.flatMap(v => (v.warehouse_consumption_voucher_lines || []).map(line => line.canonical_product_id))));
    const warehouseIds = Array.from(new Set(voucherRows.map(v => v.warehouse_id)));
    const lineIds = voucherRows.flatMap(v => (v.warehouse_consumption_voucher_lines || []).map(line => line.id));
    const pendingQueueLines = new Set<string>();
    if (lineIds.length) {
      const pendingQueue = await db.from('warehouse_voucher_stock_reconciliation_queue').select('voucher_line_id').eq('organization_id', org).eq('status', 'pending').in('voucher_line_id', lineIds);
      if (!pendingQueue.error) for (const row of pendingQueue.data || []) pendingQueueLines.add(row.voucher_line_id);
    }
    const reconciledPositions = new Set<string>();
    const sourceStates = new Map<string, string>();
    if (productIds.length) {
      // Missing or unaligned Laudus/MOTIL state is treated as unreconciled, never as zero stock.
      const source = await db.from('bodega_inventory_operational_service_v1').select('canonical_product_id,reconciliation_state').eq('organization_id', org).in('canonical_product_id', productIds);
      if (!source.error) for (const row of source.data || []) sourceStates.set(row.canonical_product_id, row.reconciliation_state);
    }
    if (productIds.length && warehouseIds.length) {
      const positions = await db.from('warehouse_stock').select('id,warehouse_id,canonical_product_id').eq('organization_id', org).in('warehouse_id', warehouseIds).in('canonical_product_id', productIds);
      if (!positions.error && positions.data?.length) {
        const stockIds = positions.data.map(position => position.id);
        const activations = await db.from('warehouse_voucher_stock_activation').select('stock_id,count_id').in('stock_id', stockIds);
        const countIds = Array.from(new Set((activations.data || []).map(activation => activation.count_id)));
        const reviews = !activations.error && countIds.length
          ? await db.from('bodega_motil_stock_count_reviews_v1').select('count_id').eq('organization_id', org).eq('decision', 'approved_for_opening').in('count_id', countIds)
          : { data: [], error: activations.error };
        if (!activations.error && !reviews.error) {
          const approvedCounts = new Set((reviews.data || []).map(review => review.count_id));
          const approvedStocks = new Set((activations.data || []).filter(activation => approvedCounts.has(activation.count_id)).map(activation => activation.stock_id));
          const positionsByKey = new Map<string, NonNullable<typeof positions.data>>();
          for (const position of positions.data) {
            const key = position.warehouse_id + ':' + position.canonical_product_id;
            positionsByKey.set(key, [...(positionsByKey.get(key) || []), position]);
          }
          for (const [key, matches] of positionsByKey) {
            if (matches.length === 1 && approvedStocks.has(matches[0].id)) reconciledPositions.add(key);
          }
        }
      }
    }
    const rowsWithStockStatus = voucherRows.map(voucher => ({
      ...voucher,
      warehouse_consumption_voucher_lines: (voucher.warehouse_consumption_voucher_lines || []).map(line => ({
        ...line,
        sourceReconciliationState: sourceStates.get(line.canonical_product_id) || 'missing_source',
        stockReconciled: reconciledPositions.has(voucher.warehouse_id + ':' + line.canonical_product_id) && sourceStates.get(line.canonical_product_id) === 'aligned',
        stockReconciliationPending: pendingQueueLines.has(line.id),
      })),
    }));
    return NextResponse.json({ rows: rowsWithStockStatus, users: users.data, warehouses: warehouses.data, orders: orders.data, requesters: requesters.data, access, settings, actorId: context.userId }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No se pudieron cargar los vales.' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await voucherContext(request);
  if (!gate.ok) return gate.response;
  let action: string;
  let payload;
  try {
    const body = await request.json();
    action = body.action;
    if (action === 'create') payload = voucherInput(body.payload);
    else {
      payload = body.payload;
      if (!['approve', 'reject', 'deliver', 'cancel'].includes(action) || !uuid(payload?.voucherId) || !uuid(payload?.requestId)) throw new Error('Acción de vale inválida.');
      if (action === 'deliver' && (!uuid(payload.lineId) || !uuid(payload.qrReference) || !uuid(payload.receiverId) || payload.physicalConfirmed !== true)) throw new Error('Confirma la entrega física y el receptor del vale.');
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Revisa los datos del vale.' }, { status: 400 });
  }
  const { data, error } = await gate.context.supabase.rpc('warehouse_voucher_command_v1', { p_org: gate.context.organizationId, p_actor: gate.context.userId, p_action: action, p_payload: payload });
  if (error) {
    const known: Record<string, string> = {
      not_authorized: 'No tienes permiso para esta acción o estás intentando aprobar tu propio vale.',
      weekend_policy_pending: 'La autorización de fin de semana está pendiente de definición.',
      delivery_activation_pending: 'Las entregas aún no están habilitadas.',
      decimal_stock_contract_pending: 'La entrega fraccionaria requiere validar primero el contrato decimal de inventario.',
      stock_reconciliation_ack_required: 'Confirma que conoces la advertencia: el stock aún no está conciliado físicamente.',
      insufficient_available: 'No hay existencia disponible suficiente.',
      idempotency_conflict: 'Este intento ya fue utilizado con otros datos. Actualiza el vale.',
      voucher_expired: 'El vale venció. Solicita uno nuevo.',
      invalid_state: 'El vale cambió de estado. Actualiza la lista.',
      invalid_qr_or_state: 'El QR no corresponde a un vale aprobado y vigente.',
      exceeds_voucher: 'La cantidad supera el saldo pendiente del vale.',
      ambiguous_stock: 'Bodega debe confirmar la posición de inventario de este material.',
    };
    return NextResponse.json({ error: known[error.message] || 'No se pudo registrar la acción. Revisa los datos y actualiza el vale.' }, { status: error.message === 'not_authorized' ? 403 : 409 });
  }
  return NextResponse.json({ voucher: data }, { status: action === 'create' ? 201 : 200 });
}
