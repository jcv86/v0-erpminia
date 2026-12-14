export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { handlePersistentOperationalDomainAssistant } from '@/lib/intelligence/persistent-operational-domain-assistant';

async function handle(request: NextRequest) {
  const inventoryAccess = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!inventoryAccess.authorized) return inventoryAccess.response;

  const procurementAccess = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (inventoryAccess.user.id !== context.userId || inventoryAccess.organizationId !== context.organizationId) {
    return NextResponse.json({ error: 'No se pudo verificar tu organización.' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const canReadProcurement = procurementAccess.authorized && procurementAccess.user.id === context.userId && procurementAccess.organizationId === context.organizationId;

  return handlePersistentOperationalDomainAssistant({
    request,
    context,
    domain: 'inventory',
    allowedDomains: canReadProcurement ? ['inventory', 'procurement'] : ['inventory'],
  });
}

export const GET = handle;
export const POST = handle;
