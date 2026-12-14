const normalize = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const questionText = (value) => normalize(value).replace(/[\u00bf?!.]+/g, '').trim();

export function resolveBodegaAssistantDomain(cargo, pathname, domain) {
  return normalize(cargo) === 'jefe bodega' && /^\/dashboard\/?$/.test(pathname) ? 'inventory' : domain;
}

export function requestsLaudusReference(question) {
  return /\blaudus\b/.test(normalize(question));
}

export function isMovementBookOverviewQuestion(question) {
  return /^(?:cual es el estado del piloto de bodega|que materiales tienen saldo disponible en el piloto|que movimientos requieren conciliacion|estado del libro de movimientos|estado del piloto|saldo del piloto|resumen del libro de movimientos)$/.test(questionText(question));
}

// Only server-authorized callers may supply this context. Every read is scoped to
// the same organization and its Central warehouse; external quantities are absent.
export async function readMotilMovementBook(context) {
  const checkedAt = new Date().toISOString();
  const unavailable = (status) => ({ status, checkedAt, pilotCount: null, postedCount: null, pendingCount: null, pilotStock: [], recentPosted: [], recentPending: [] });
  try {
    const db = context.supabase;
    const org = context.organizationId;
    if (!org) return unavailable('unavailable');
    const warehouse = await db.from('warehouses').select('id').eq('organization_id', org).eq('code', '002').maybeSingle();
    if (warehouse.error) return unavailable('unavailable');
    if (!warehouse.data?.id) return unavailable('not_configured');
    const wid = warehouse.data.id;
    const movements = (state) => db.from('bodega_motil_movement_book_queue_v1')
      .select('product_code,product_name,unit_of_measure,movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,created_at', { count: 'exact' })
      .eq('organization_id', org).eq('warehouse_id', wid).eq('posting_state', state)
      .order('book_sequence', { ascending: false }).limit(8);
    const [pilot, posted, pending] = await Promise.all([
      db.from('bodega_motil_pilot_stock_v1')
        .select('product_code,product_name,unit_of_measure,quantity_on_hand,quantity_reserved,quantity_available,opened_at', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', wid).order('product_code').limit(15),
      movements('posted'), movements('pending_stock_reconciliation'),
    ]);
    if ([pilot, posted, pending].some((r) => r.error || !Array.isArray(r.data) || !Number.isSafeInteger(r.count) || r.count < 0)) return unavailable('unavailable');
    return { status: 'available', checkedAt, pilotCount: pilot.count, postedCount: posted.count, pendingCount: pending.count, pilotStock: pilot.data, recentPosted: posted.data, recentPending: pending.data };
  } catch {
    return unavailable('unavailable');
  }
}

const display = (v) => v == null || v === '' ? 'sin dato' : String(v);
const identity = (row) => `${display(row.product_code)} · ${display(row.product_name)}`;
export function formatMotilMovementBook(book) {
  if (book.status !== 'available') return book.status === 'not_configured'
    ? 'Bodega Central (002) no está configurada. No puedo confirmar saldos MOTIL. Laudus no reemplaza esa evidencia.'
    : 'No pude consultar el libro MOTIL. El saldo queda sin verificar; no equivale a cero y no se sustituye por Laudus.';
  const lines = ['## Bodega Central (002) · Libro MOTIL', `Consulta: ${book.checkedAt}`, `Materiales con apertura publicada: ${display(book.pilotCount)} de 15. Movimientos publicados: ${display(book.postedCount)}. Pendientes de conciliación: ${display(book.pendingCount)}.`];
  if (book.pilotCount === 0) lines.push('El piloto aún no tiene saldos de apertura publicados. Esto no significa que la existencia física sea cero. Siguiente paso: registrar conteo físico y obtener revisión independiente.');
  if (book.pilotStock.length) {
    lines.push('', '### Saldos propios del piloto');
    for (const row of book.pilotStock) lines.push(`- ${identity(row)}: disponible ${display(row.quantity_available)} ${display(row.unit_of_measure)}; existencia ${display(row.quantity_on_hand)}; reservado ${display(row.quantity_reserved)}. Apertura: ${display(row.opened_at)}.`);
    if (book.pilotCount > book.pilotStock.length) lines.push('Lista parcial; no extrapolar al resto del inventario.');
  }
  if (book.recentPosted.length) {
    lines.push('', '### Últimos movimientos publicados (máximo 8)');
    for (const row of book.recentPosted) lines.push(`- ${display(row.created_at)} · ${identity(row)} · ${display(row.movement_kind)}: variación ${display(row.quantity_delta)} ${display(row.unit_of_measure)}; saldo registrado ${display(row.balance_after)}.`);
  }
  if (book.recentPending.length) {
    lines.push('', '### Pendientes de conciliación (máximo 8)');
    for (const row of book.recentPending) lines.push(`- ${display(row.created_at)} · ${identity(row)}: cantidad física informada ${display(row.physical_quantity)} ${display(row.unit_of_measure)}; pendiente, no implica descuento de stock.`);
  }
  lines.push('', 'Los materiales fuera del piloto no tienen saldo físico certificado por este libro. Laudus es referencia externa de conciliación, nunca saldo de apertura ni disponibilidad física. No se registró ningún movimiento.');
  return lines.join('\n');
}
