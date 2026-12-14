export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext, hasMaintenanceWriteRole } from '@/lib/api/organization-context';
import { getUserModuleAccess, isAdminRole, MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { resolveMaintenanceViewerMode } from '@/lib/maintenance/viewer-mode';
import { canReviewMaterialAttention, summarizeMaterialAttention } from '@/lib/maintenance/material-attention.mjs';

type Order = {
  id: string;
  work_order_number: string | null;
  title: string | null;
  priority: string | null;
  status: string | null;
  scheduled_date: string | null;
  materials_required: boolean | null;
  materials_reviewed_at: string | null;
};

// Match operational OT statuses used by the mechanic's My Work view.
// Paused may also appear as an OT status in historical migrations.
const ACTIVE_STATUSES = ['open', 'assigned', 'pending', 'planned', 'in_progress', 'paused'];
const ORDER_PAGE_SIZE = 200;
const MAX_ORDERS_REVIEWED = 1000;

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const { cargoName, access } = await getUserModuleAccess(context.userId);
    const accessLevel = isAdminRole(context.role)
      ? 'ED'
      : (access[MODULE_KEYS.MANT_OPERACIONES] || 'SR');
    const viewerMode = resolveMaintenanceViewerMode(cargoName);
    // The broader planning queue is never accessible from an execution cargo,
    // even if that user's module matrix allows editing their assigned OT.
    if (!canReviewMaterialAttention(viewerMode, accessLevel)) {
      return NextResponse.json({ error: 'Esta revisión corresponde a planificación y supervisión.' }, { status: 403 });
    }

    // Review the whole active population before ranking candidates. The first
    // page alone cannot identify the most critical OT across a large tenant.
    const { data, count, error } = await context.supabase
      .from('maintenance_work_orders')
      .select('id,work_order_number,title,priority,status,scheduled_date,materials_required,materials_reviewed_at', { count: 'exact' })
      .eq('organization_id', context.organizationId)
      .not('created_by', 'is', null)
      .in('status', ACTIVE_STATUSES)
      .order('id', { ascending: true })
      .range(0, ORDER_PAGE_SIZE - 1);
    if (error) throw error;
    if (count === null) throw new Error('No se pudo determinar la cobertura de órdenes.');
    const orders = [...((data || []) as Order[])];
    while (orders.length < count && orders.length < MAX_ORDERS_REVIEWED) {
      const offset = orders.length;
      const { data: nextOrders, error: pageError } = await context.supabase
        .from('maintenance_work_orders')
        .select('id,work_order_number,title,priority,status,scheduled_date,materials_required,materials_reviewed_at')
        .eq('organization_id', context.organizationId)
        .not('created_by', 'is', null)
        .in('status', ACTIVE_STATUSES)
        .order('id', { ascending: true })
        .range(offset, Math.min(offset + ORDER_PAGE_SIZE, MAX_ORDERS_REVIEWED) - 1);
      if (pageError) throw pageError;
      if (!nextOrders?.length) throw new Error('No fue posible leer toda la página de OT activas.');
      orders.push(...(nextOrders as Order[]));
    }
    const orderIds = orders.map((order) => order.id);
    const recorded = new Set<string>();

    for (let offset = 0; offset < orderIds.length; offset += 50) {
      const { data: requirements, count: requirementCount, error: requirementError } = await context.supabase
        .from('work_order_material_requirements')
        .select('work_order_id', { count: 'exact' })
        .eq('organization_id', context.organizationId)
        .neq('status', 'cancelled')
        .in('work_order_id', orderIds.slice(offset, offset + 50))
        .limit(1000);
      if (requirementError) throw requirementError;
      if (requirementCount === null || requirementCount > (requirements || []).length) {
        throw new Error('La consulta de materiales no está completa.');
      }
      for (const requirement of requirements || []) recorded.add(requirement.work_order_id);
    }

    const summary = summarizeMaterialAttention(orders, recorded, MAX_ORDERS_REVIEWED);
    const partial = count > orders.length;
    return NextResponse.json({
      source: 'maintenance_work_orders + work_order_material_requirements',
      canDeclareMaterials: hasMaintenanceWriteRole(context.role),
      activeOrdersTotal: count,
      ...summary,
      // Never present a "top 5" when unseen orders may rank higher.
      reviewCandidates: partial ? [] : summary.reviewCandidates,
      partial,
      mandatory: false,
      asOf: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[maintenance/materials-attention][GET]', error);
    return NextResponse.json({ error: 'No se pudo revisar la relación entre OT y materiales.' }, { status: 500 });
  }
}


// This records the planner's explicit decision, not a physical stock issue.
// It retains the existing maintenance write-role and planning/leadership gate.
export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId ||
      !hasMaintenanceWriteRole(context.role)) {
    return NextResponse.json({ error: 'No autorizado para declarar materiales.' }, { status: 403 });
  }
  try {
    const { cargoName, access: matrix } = await getUserModuleAccess(context.userId);
    const level = isAdminRole(context.role) ? 'ED' : (matrix[MODULE_KEYS.MANT_OPERACIONES] || 'SR');
    if (!canReviewMaterialAttention(resolveMaintenanceViewerMode(cargoName), level)) {
      return NextResponse.json({ error: 'Esta decisión corresponde a planificación y supervisión.' }, { status: 403 });
    }
    const body = await request.json().catch(() => null);
    if (typeof body?.workOrderId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.workOrderId) ||
        typeof body.requiresMaterials !== 'boolean') {
      return NextResponse.json({ error: 'Selecciona una OT y declara si necesita materiales.' }, { status: 400 });
    }
    const { data, error } = await context.supabase.rpc('declare_active_work_order_materials_v2', {
      p_organization_id: context.organizationId,
      p_work_order_id: body.workOrderId,
      p_requires_materials: body.requiresMaterials,
    });
    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'Sin acceso a esta OT.' }, { status: 403 });
      if (error.code === '55000') return NextResponse.json({ error: 'La OT ya no admite esta decisión o tiene materiales registrados. Actualiza la bandeja.' }, { status: 409 });
      throw error;
    }
    return NextResponse.json({ decision: data });
  } catch (error) {
    console.error('[maintenance/materials-attention][POST]', error instanceof Error ? error.name : 'query_error');
    return NextResponse.json({ error: 'No se pudo registrar la decisión. No se modificaron existencias.' }, { status: 503 });
  }
}
