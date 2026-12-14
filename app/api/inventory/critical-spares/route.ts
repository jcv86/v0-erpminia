export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const text = (value: unknown) => String(value ?? '').trim();
const boundedOffset = (value: string | null) => {
  if (!value || !/^\d{1,7}$/.test(value)) return 0;
  return Math.min(1000000, Number(value));
};

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  try {
    const params = request.nextUrl.searchParams;
    const priority = params.get('priority') || 'all';
    if (!['all','critical','high','attention'].includes(priority)) return NextResponse.json({ error: 'Prioridad inválida.' }, { status: 400 });
    const { data, error } = await context.supabase.rpc('critical_spares_page_v1', {
      p_organization_id: context.organizationId,
      p_priority: priority,
      p_query: (params.get('q') || '').trim().slice(0, 80),
      p_limit: 100,
      p_offset: boundedOffset(params.get('offset')),
      p_relation_offset: boundedOffset(params.get('relationOffset')),
    });
    if (error || !data || !Array.isArray(data.items) || !data.page || !data.counts) {
      console.error('[critical-spares/page]', error?.code || 'invalid_response');
      return NextResponse.json({ error: 'No fue posible evaluar repuestos críticos. Intenta nuevamente.' }, { status: 503 });
    }
    return NextResponse.json({ ...data, canManage: access.canWrite, generatedAt: new Date().toISOString() }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[critical-spares/page]', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'No fue posible evaluar repuestos críticos.' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const body = await request.json().catch(() => null);
  const sourceProductId = text(body?.sourceProductId);
  const relationType = text(body?.relationType);
  const targetProductCode = text(body?.targetProductCode);
  const reason = text(body?.reason);
  const evidenceReference = text(body?.evidenceReference) || null;
  if (!sourceProductId || !['substitute', 'replacement', 'obsolete'].includes(relationType) || !reason) return NextResponse.json({ error: 'Completa producto, tipo y fundamento.' }, { status: 400 });
  if (relationType !== 'obsolete' && !targetProductCode) return NextResponse.json({ error: 'Indica el código exacto del producto sustituto o reemplazo.' }, { status: 400 });

  const canonical = context.supabase.schema('canonical');
  const { data: source } = await canonical.from('products').select('id, product_code, name').eq('organization_id', context.organizationId).eq('id', sourceProductId).maybeSingle();
  if (!source) return NextResponse.json({ error: 'El producto de origen no pertenece a la organización activa.' }, { status: 404 });

  let target: any = null;
  if (relationType !== 'obsolete') {
    const result = await canonical.from('products').select('id, product_code, name').eq('organization_id', context.organizationId).eq('product_code', targetProductCode).maybeSingle();
    target = result.data;
    if (!target) return NextResponse.json({ error: 'No existe un producto canónico con ese código.' }, { status: 404 });
    if (target.id === source.id) return NextResponse.json({ error: 'El producto no puede reemplazarse por sí mismo.' }, { status: 400 });
  }

  let existingQuery = context.supabase.from('spare_part_lifecycle_relations')
    .select('id')
    .eq('organization_id', context.organizationId)
    .eq('source_product_id', source.id)
    .eq('relation_type', relationType);
  existingQuery = target?.id ? existingQuery.eq('target_product_id', target.id) : existingQuery.is('target_product_id', null);
  const { data: existing } = await existingQuery.maybeSingle();
  const payload = {
    organization_id: context.organizationId,
    source_product_id: source.id,
    target_product_id: target?.id || null,
    relation_type: relationType,
    status: 'proposed',
    reason,
    evidence_reference: evidenceReference,
    proposed_by: context.userId,
    proposed_at: new Date().toISOString(),
    approved_by: null,
    approved_at: null,
    updated_at: new Date().toISOString(),
  };
  const result = existing
    ? await context.supabase.from('spare_part_lifecycle_relations').update(payload).eq('organization_id', context.organizationId).eq('id', existing.id).select('id').single()
    : await context.supabase.from('spare_part_lifecycle_relations').insert(payload).select('id').single();
  if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
  return NextResponse.json({ ok: true, id: result.data.id, status: 'proposed' });
}

export async function PATCH(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const body = await request.json().catch(() => null);
  const id = text(body?.id);
  const status = text(body?.status);
  if (!id || !['approved', 'rejected', 'inactive'].includes(status)) return NextResponse.json({ error: 'Cambio de estado inválido.' }, { status: 400 });

  const { data: existing } = await context.supabase.from('spare_part_lifecycle_relations').select('id').eq('organization_id', context.organizationId).eq('id', id).maybeSingle();
  if (!existing) return NextResponse.json({ error: 'Relación no encontrada.' }, { status: 404 });
  const approved = status === 'approved';
  const { error } = await context.supabase.from('spare_part_lifecycle_relations').update({
    status,
    approved_by: approved ? context.userId : null,
    approved_at: approved ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq('organization_id', context.organizationId).eq('id', id);
  if (error) return NextResponse.json({ error: 'No se pudo actualizar la relación.' }, { status: 500 });
  return NextResponse.json({ ok: true, status });
}
