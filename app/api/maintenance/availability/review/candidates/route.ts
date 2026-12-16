import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { AVAILABILITY_CANDIDATE_LIMIT, availabilityCandidateFilter, availabilityCandidateMatchFields, parseAvailabilityCandidateQuery } from '@/lib/maintenance/availability-candidate-search.mjs';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }
  const query = request.nextUrl.searchParams.get('q');
  const filter = availabilityCandidateFilter(query);
  if (!filter) {
    return NextResponse.json({ error: 'Ingresa entre 2 y 80 caracteres: letras, números, espacios o guiones.' }, { status: 400 });
  }
  try {
    const { data, error } = await context.supabase
      .from('canonical_assets_current')
      .select('id,asset_code,name,license_plate,location,asset_type,validation_status')
      .eq('organization_id', context.organizationId)
      .eq('is_active', true)
      .or(filter)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .limit(AVAILABILITY_CANDIDATE_LIMIT + 1);
    if (error || !Array.isArray(data)) throw new Error('candidate lookup unavailable');
    return NextResponse.json({
      candidates: data.slice(0, AVAILABILITY_CANDIDATE_LIMIT).map(candidate => ({
        ...candidate,
        matches: availabilityCandidateMatchFields(query, candidate),
      })),
      truncated: data.length > AVAILABILITY_CANDIDATE_LIMIT,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No fue posible consultar el maestro de equipos.' }, { status: 503 });
  }
}
