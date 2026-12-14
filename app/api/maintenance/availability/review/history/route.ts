import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { originalMessageUrl } from '@/lib/maintenance/reported-availability-review.mjs';
import type { IdentityMatchField } from '@/lib/maintenance/reported-availability-review.mjs';

export const dynamic = 'force-dynamic';

const pageSize = 50;
const headers = { 'Cache-Control': 'private, no-store' };

type SourceReference = {
  mine: string; reportedDate: string; file: string | null;
  sheet: string | null; row: number | null; sourceUrl: string | null; manifestId: string | null;
};
type DecisionRecord = {
  id: string; actor_id: string; reported_asset_name: string; source_reference: SourceReference;
  reason: string; matched_fields: IdentityMatchField[]; decided_at: string;
};

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }

  const requestedPage = request.nextUrl.searchParams.get('pagina') ?? '0';
  if (!/^(0|[1-9]\d{0,2})$/.test(requestedPage)) {
    return NextResponse.json({ error: 'Página inválida.' }, { status: 400 });
  }
  const page = Number(requestedPage);
  if (process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED !== 'true') {
    return NextResponse.json({ enabled: false, items: [], total: 0, page, pageSize }, { headers });
  }

  try {
    // Read directly from the immutable decision ledger. Current exception status and the 30-day
    // review window do not determine whether a receipt appears in this history.
    const decisions = await context.supabase
      .from('maintenance_availability_identity_decisions')
      .select('id,actor_id,reason,matched_fields,reported_asset_name,source_reference,decided_at', { count: 'exact' })
      .eq('organization_id', context.organizationId)
      .order('decided_at', { ascending: false })
      .order('id', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1)
      .overrideTypes<DecisionRecord[], { merge: false }>();
    if (decisions.error || decisions.count === null || !decisions.data) throw new Error('Decisions unavailable');
    const records = decisions.data;
    if (!records.length) {
      return NextResponse.json({ enabled: true, items: [], total: decisions.count, page, pageSize }, { headers });
    }

    const actorIds = [...new Set(records.map(item => item.actor_id))];
    const profiles = await context.supabase.from('profiles')
      .select('id,full_name,first_name,last_name').in('id', actorIds);
    const names = new Map<string, string>();
    if (!profiles.error) {
      for (const profile of profiles.data ?? []) {
        names.set(profile.id, profile.full_name?.trim()
          || [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() || profile.id);
      }
    }
    const items = records.map(record => {
      const source = record.source_reference;
      return {
        receipt: {
          id: record.id,
          actorId: record.actor_id,
          actorName: names.get(record.actor_id) ?? record.actor_id,
          reason: record.reason,
          matchedFields: record.matched_fields,
          decidedAt: record.decided_at,
          reportedAssetName: record.reported_asset_name,
          sourceReference: {
            mine: source.mine,
            reportedDate: source.reportedDate,
            file: source.file,
            sheet: source.sheet,
            row: source.row,
            messageUrl: originalMessageUrl(source.sourceUrl),
            manifestId: source.manifestId,
          },
        },
      };
    });
    return NextResponse.json({ enabled: true, items, total: decisions.count, page, pageSize }, { headers });
  } catch {
    return NextResponse.json({ error: 'No fue posible consultar el historial.' }, { status: 503, headers });
  }
}
