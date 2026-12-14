import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { loadAvailabilityReview } from '@/lib/maintenance/load-availability-review';
import { availabilityCandidateMatchFields, parseAvailabilityCandidateQuery } from '@/lib/maintenance/availability-candidate-search.mjs';

export const dynamic = 'force-dynamic';

const decisionSchema = z.object({
  requestId: z.string().uuid(),
  rowId: z.string().uuid(),
  sourceId: z.string().uuid(),
  rowHash: z.string().min(1).max(256),
  revision: z.string().datetime({ offset: true }),
  assetId: z.string().uuid(),
  searchQuery: z.string().min(2).max(80),
  reason: z.string().trim().min(10).max(500),
}).strict();

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }
  // Release gate: not enabled until the actual database contract and write roles are certified.
  if (process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED !== 'true') {
    return NextResponse.json({ error: 'La confirmación todavía no está habilitada.' }, { status: 503 });
  }
  const parsed = decisionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Solicitud de conciliación inválida.' }, { status: 400 });
  const value = parsed.data;
  const searchQuery = parseAvailabilityCandidateQuery(value.searchQuery);
  if (!searchQuery) return NextResponse.json({ error: 'Búsqueda de candidato inválida.' }, { status: 400 });
  const { data: candidate, error: candidateError } = await context.supabase
    .from('canonical_assets_current')
    .select('id,asset_code,name,license_plate')
    .eq('organization_id', context.organizationId)
    .eq('id', value.assetId)
    .eq('is_active', true)
    .maybeSingle();
  if (candidateError) return NextResponse.json({ error: 'No fue posible comprobar el candidato.' }, { status: 503 });
  if (!candidate) return NextResponse.json({ error: 'No se encontró el candidato activo.' }, { status: 404 });
  const matchedFields = availabilityCandidateMatchFields(searchQuery, candidate);
  if (!matchedFields.length) return NextResponse.json({ error: 'El candidato ya no coincide con todos los términos de búsqueda.' }, { status: 400 });

  const { data, error } = await context.supabase.rpc('reconcile_reported_availability_identity_v1', {
    p_organization_id: context.organizationId,
    p_actor_id: context.userId,
    p_request_id: value.requestId,
    p_row_id: value.rowId,
    p_source_id: value.sourceId,
    p_row_hash: value.rowHash,
    p_revision: value.revision,
    p_asset_id: value.assetId,
    p_reason: value.reason,
    p_matched_fields: matchedFields,
  });
  if (error) {
    const status = error.code === 'P0002' ? 404 : ['40001', '23505'].includes(error.code) ? 409 : error.code === '22023' ? 400 : 503;
    const message = status === 409 ? 'La evidencia cambió o el equipo ya está asociado. Actualiza la revisión.'
      : status === 404 ? 'No se encontró la evidencia o el candidato.'
      : status === 400 ? 'Solicitud de conciliación inválida.' : 'No fue posible confirmar la identidad.';
    return NextResponse.json({ error: message }, { status });
  }
  const receipt = z.object({ decisionId: z.string().uuid(), rowId: z.string().uuid(),
    sourceId: z.string().uuid(), assetId: z.string().uuid(), decidedAt: z.string(), replayed: z.boolean(),
    matchedFields: z.array(z.object({
      field: z.enum(['Código', 'Nombre', 'Patente']),
      value: z.string().min(1),
      terms: z.array(z.string().min(1)).min(1),
    })).min(1),
  }).safeParse(data);
  if (!receipt.success) return NextResponse.json({ error: 'No se pudo comprobar el recibo. Reintenta la misma solicitud.' }, { status: 503 });
  // The RPC has committed: never disguise a successful write as a failed refresh.
  let review = null;
  let availableCutoffs: string[] = [];
  try {
    const result = await loadAvailabilityReview(context, { includeEvidence: true });
    if (result.review.status !== 'unavailable') {
      review = result.review;
      availableCutoffs = result.availableCutoffs;
    }
  } catch { /* receipt remains authoritative; caller refreshes separately */ }
  return NextResponse.json({ receipt: receipt.data, review, availableCutoffs, refreshRequired: !review },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
