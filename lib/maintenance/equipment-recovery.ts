import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';

type Order = { id: string; work_order_number: string | null; status: string | null; priority: string | null; assigned_to_name: string | null; materials_required: boolean | null; materials_reviewed_at: string | null; updated_at: string | null };
type Supply = { work_order_id: string; work_order_status: string | null; material_requirement_count: number | string | null; material_shortage_count: number | string | null; open_supply_need_count: number | string | null; open_procurement_request_count: number | string | null; undelivered_order_count: number | string | null; part_line_count: number | string | null };
type Part = { id: string; work_order_id: string; canonical_product_id: string | null; status: string | null; quantity_reserved: number | string | null; quantity_requested: number | string | null; quantity_installed: number | string | null; quantity_returned: number | string | null };
type Source = { id: string; mine: string; reported_date: string; status: string; is_current: boolean; source_manifest_id: string | null; source_file: string | null };
type Observation = { id: string; source_id: string; normalized_state: string | null; reconciliation_status: string | null; availability_classification: string | null; validation_status: string | null; source_payload: { location_review_required?: boolean | string } | null };
type Result<T> = { data: T[] | null; count: number | null; error: unknown };

export type RecoveryReport = { state: 'reported' | 'conflict' | 'not_reported' | 'unavailable'; cutoff: string; mine: string | null; sourceFile: string | null; normalizedState: string | null; confirmed: boolean; locationReview: boolean };
export type RecoveryOrder = { id: string; number: string | null; status: string | null; priority: string | null; responsible: string | null; updatedAt: string | null; reviewedAt: string | null; materials: 'pending_review' | 'registered_without_review' | 'not_required' | 'required_unplanned' | 'planned' | 'conflict' | 'unavailable'; requirementLines: number | null; reservedLines: number | null; shortageLines: number | null; openSupplyNeeds: number | null; openRequests: number | null; pendingOrders: number | null; nextAction: string; owner: string };
export type EquipmentRecovery = { orderState: 'available' | 'unavailable'; orders: RecoveryOrder[]; report: RecoveryReport };
const terminal = new Set(['completed', 'closed', 'cancelled', 'canceled']);
const mines = ['Don Jaime', 'Peumo', 'Raíz del Cobre', 'San Pedro'];
const complete = <T>(result: Result<T>) => !result.error && Array.isArray(result.data) && result.count === result.data.length;
const state = (value: unknown) => String(value ?? '').trim().toLowerCase();
function count(value: number | string | null | undefined) {
  if (value == null || (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function quantity(value: number | string | null | undefined) {
  if (value == null || (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function activeRecoveryOrders(result: Result<Order>) {
  if (!complete(result)) return null;
  const rows = result.data!;
  if (new Set(rows.map(row => row.id)).size !== rows.length) return null;
  return rows.filter(row => !terminal.has(state(row.status)));
}
function baseReport(cutoff: string, reportState: RecoveryReport['state']): RecoveryReport {
  return { state: reportState, cutoff, mine: null, sourceFile: null, normalizedState: null, confirmed: false, locationReview: false };
}
export function deriveRecoveryReport(cutoff: string, sources: Result<Source>, observations: Result<Observation>): RecoveryReport {
  if (!complete(sources) || !complete(observations)) return baseReport(cutoff, 'unavailable');
  const eligible = sources.data!.filter(row => row.reported_date === cutoff && mines.includes(row.mine)
    && (row.status === 'review_required' || (row.status === 'official_source' && row.is_current)));
  const sourceById = new Map(eligible.map(row => [row.id, row]));
  if (sourceById.size !== eligible.length) return baseReport(cutoff, 'conflict');
  const rows = observations.data!.filter(row => row.validation_status !== 'rejected');
  if (rows.some(row => !sourceById.has(row.source_id))) return baseReport(cutoff, 'conflict');
  if (!rows.length) return baseReport(cutoff, 'not_reported');
  if (rows.length !== 1) return baseReport(cutoff, 'conflict');
  const row = rows[0], source = sourceById.get(row.source_id)!;
  if (row.reconciliation_status !== 'matched' || eligible.filter(item => item.mine === source.mine).length !== 1)
    return baseReport(cutoff, 'conflict');
  const locationReview = row.source_payload?.location_review_required === true || row.source_payload?.location_review_required === 'true';
  const confirmed = !locationReview && Boolean(source.source_manifest_id) && source.status === 'official_source'
    && source.is_current && row.validation_status === 'valid'
    && (row.normalized_state === 'available' || row.normalized_state === 'unavailable')
    && row.availability_classification === row.normalized_state;
  return { state: 'reported', cutoff, mine: source.mine, sourceFile: source.source_file, normalizedState: row.normalized_state, confirmed, locationReview };
}
export function deriveRecoveryOrders(active: Order[], supplies: Result<Supply>, parts: Result<Part>): RecoveryOrder[] {
  const supplyComplete = complete(supplies);
  const partsComplete = complete(parts) && new Set(parts.data!.map(row => row.id)).size === parts.data!.length;
  return active.map(order => {
    const supplyRows = supplyComplete ? supplies.data!.filter(row => row.work_order_id === order.id) : [];
    const supply = supplyRows.length === 1 && state(supplyRows[0].work_order_status) === state(order.status) ? supplyRows[0] : null;
    const requirements = count(supply?.material_requirement_count);
    const shortage = count(supply?.material_shortage_count);
    const needs = count(supply?.open_supply_need_count);
    const requests = count(supply?.open_procurement_request_count);
    const deliveries = count(supply?.undelivered_order_count);
    const partCount = count(supply?.part_line_count);
    const lines = partsComplete ? parts.data!.filter(row => row.work_order_id === order.id) : [];
    const completeLines = partsComplete && partCount != null && lines.length === partCount;
    const reservationKnown = completeLines && lines.every(row => state(row.status) !== 'reserved' || (quantity(row.quantity_reserved) != null && Boolean(row.canonical_product_id)));
    const reserved = reservationKnown ? new Set(lines.filter(row => state(row.status) === 'reserved' && quantity(row.quantity_reserved)! > 0).map(row => row.canonical_product_id)).size : null;
    const coherentSupply = [requirements, shortage, needs, requests, deliveries, partCount].every(value => value !== null)
      && shortage! <= requirements!;
    const reviewed = typeof order.materials_required === 'boolean' && Boolean(order.materials_reviewed_at);
    const materials: RecoveryOrder['materials'] = !reviewed ? (coherentSupply && requirements! > 0 ? 'registered_without_review' : 'pending_review') : !coherentSupply ? 'unavailable'
      : order.materials_required === false
        ? (requirements! + needs! + requests! + deliveries! + partCount! > 0 ? 'conflict' : 'not_required')
        : requirements === 0 ? 'required_unplanned' : 'planned';
    let nextAction = 'Revisar avance y confirmar estado del equipo.', owner = 'Mantenimiento';
    if (!state(order.status)) nextAction = 'Confirmar el estado de la OT.';
    else if (materials === 'pending_review' && !coherentSupply) nextAction = 'Comprobar la evidencia de abastecimiento y si la OT requiere materiales.';
    else if (materials === 'pending_review') nextAction = 'Revisar si requiere materiales y registrarlos solo si corresponde.';
    else if (materials === 'conflict') nextAction = 'Conciliar la definición de materiales con los movimientos registrados.';
    else if (materials === 'unavailable' || !coherentSupply || reserved === null) nextAction = 'Comprobar la evidencia de abastecimiento.';
    else if (materials === 'required_unplanned') nextAction = 'Registrar los materiales necesarios en la OT.';
    else if (deliveries! > 0) { nextAction = 'Revisar entrega de las órdenes de compra pendientes.'; owner = 'Compras'; }
    else if (requests! > 0) { nextAction = 'Revisar las solicitudes de compra abiertas.'; owner = 'Compras'; }
    else if (shortage! > 0 || needs! > 0) { nextAction = 'Revisar faltantes y necesidades con Bodega.'; owner = 'Bodega'; }
    else if (reserved! > 0) { nextAction = 'Coordinar la entrega de materiales reservados.'; owner = 'Bodega'; }
    else if (materials === 'registered_without_review') nextAction = 'Revisar los materiales registrados y continuar el trabajo según corresponda.';
    return { id: order.id, number: order.work_order_number, status: order.status, priority: order.priority, responsible: order.assigned_to_name, updatedAt: order.updated_at, reviewedAt: order.materials_reviewed_at, materials,
      requirementLines: coherentSupply ? requirements : null, reservedLines: coherentSupply ? reserved : null,
      shortageLines: coherentSupply && requirements! > 0 ? shortage : null,
      openSupplyNeeds: coherentSupply ? needs : null, openRequests: coherentSupply ? requests : null, pendingOrders: coherentSupply ? deliveries : null, nextAction, owner };
  }).sort((a,b) => Number(state(b.priority) === 'critical') - Number(state(a.priority) === 'critical')
    || Number(state(b.status) === 'in_progress') - Number(state(a.status) === 'in_progress')
    || String(a.number ?? a.id).localeCompare(String(b.number ?? b.id)));
}

const empty = <T>(): Result<T> => ({ data: [], count: 0, error: null });
const failed = <T>(): Result<T> => ({ data: null, count: null, error: 'unavailable' });
export async function loadEquipmentRecovery(context: OrganizationSuccessContext, assetId: string): Promise<EquipmentRecovery> {
  const cutoff = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { supabase, organizationId } = context;
  try {
    // Exact canonical asset, trusted tenant, full count before drawing conclusions.
    const [orders, sources] = await Promise.all([
      supabase.from('maintenance_work_orders').select('id,work_order_number,status,priority,assigned_to_name,materials_required,materials_reviewed_at,updated_at', { count: 'exact' })
        .eq('organization_id', organizationId).eq('canonical_asset_id', assetId).not('created_by', 'is', null).order('id').limit(250).overrideTypes<Order[], { merge: false }>(),
      supabase.from('maintenance_reported_availability_sources').select('id,mine,reported_date,status,is_current,source_manifest_id,source_file', { count: 'exact' })
        .eq('organization_id', organizationId).eq('reported_date', cutoff).in('mine', mines)
        .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)').order('id').limit(100).overrideTypes<Source[], { merge: false }>(),
    ]);
    const active = activeRecoveryOrders(orders);
    const ids = active?.map(row => row.id) ?? [];
    const sourceIds = complete(sources) ? sources.data!.map(row => row.id) : [];
    const [supplies, parts, reportRows] = await Promise.all([
      ids.length ? supabase.from('work_order_supply_chain_v1').select('work_order_id,work_order_status,material_requirement_count,material_shortage_count,open_supply_need_count,open_procurement_request_count,undelivered_order_count,part_line_count', { count: 'exact' })
        .eq('organization_id', organizationId).eq('canonical_asset_id', assetId).in('work_order_id', ids).order('work_order_id').limit(250).overrideTypes<Supply[], { merge: false }>() : empty<Supply>(),
      ids.length ? supabase.from('work_order_parts').select('id,work_order_id,canonical_product_id,status,quantity_reserved,quantity_requested,quantity_installed,quantity_returned', { count: 'exact' })
        .eq('organization_id', organizationId).in('work_order_id', ids).order('id').limit(1000).overrideTypes<Part[], { merge: false }>() : empty<Part>(),
      sourceIds.length ? supabase.from('maintenance_reported_availability_rows').select('id,source_id,normalized_state,reconciliation_status,availability_classification,validation_status,source_payload', { count: 'exact' })
        .eq('organization_id', organizationId).eq('canonical_asset_id', assetId).eq('evidence_role', 'reported').in('source_id', sourceIds)
        .order('id').limit(100).overrideTypes<Observation[], { merge: false }>() : complete(sources) ? empty<Observation>() : failed<Observation>(),
    ]);
    return { orderState: active === null ? 'unavailable' : 'available', orders: active ? deriveRecoveryOrders(active, supplies, parts) : [], report: deriveRecoveryReport(cutoff, sources, reportRows) };
  } catch {
    return { orderState: 'unavailable', orders: [], report: baseReport(cutoff, 'unavailable') };
  }
}
