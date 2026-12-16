import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { isHistoricalLaudusConsumption } from './historical-laudus-consumption.mjs';

type WorkOrder = { id: string; work_order_number: string | null; status: string | null };
type Requirement = { id: string; work_order_id: string; canonical_product_id: string; quantity_required: number|string; status: string|null };
type Declaration = { id: string; requirement_id: string; work_order_id: string; canonical_product_id: string; installed_quantity: number|string; warehouse_reconciliation_status: string; confirmed_at: string|null };
type Product = { id: string; product_code: string|null; name: string|null; unit: string|null };
export type AssetInstallationRow = {
  id: string; workOrderNumber: string|null; productCode: string|null; productName: string|null;
  unit: string|null; installedQuantity: number; confirmedAt: string|null;
  historicalLaudusConsumption: boolean; reconciliationStatus: string;
};
export type AssetInstallationEvidence = { state: 'available'|'unavailable'; rows: AssetInstallationRow[] };

const failed = (): AssetInstallationEvidence => ({ state: 'unavailable', rows: [] });

export async function loadAssetInstallationEvidence(context: OrganizationSuccessContext, assetId: string): Promise<AssetInstallationEvidence> {
  const { supabase, organizationId } = context;
  try {
    const [ordersResult, requirementsResult] = await Promise.all([
      supabase.from('maintenance_work_orders').select('id,work_order_number,status', { count: 'exact' })
        .eq('organization_id', organizationId).eq('canonical_asset_id', assetId).order('id').limit(1000),
      supabase.from('work_order_material_requirements').select('id,work_order_id,canonical_product_id,quantity_required,status', { count: 'exact' })
        .eq('organization_id', organizationId).eq('canonical_asset_id', assetId).order('id').limit(1000),
    ]);
    if (ordersResult.error || requirementsResult.error ||
        ordersResult.count !== ordersResult.data?.length || requirementsResult.count !== requirementsResult.data?.length) return failed();
    const orders = new Map(((ordersResult.data || []) as WorkOrder[]).map(row => [row.id, row]));
    const requirements = new Map(((requirementsResult.data || []) as Requirement[]).map(row => [row.id, row]));
    const ids = [...requirements.keys()];
    const declarations: Declaration[] = [];
    for (let offset = 0; offset < ids.length; offset += 50) {
      const result = await supabase.from('work_order_material_approval_installations')
        .select('id,requirement_id,work_order_id,canonical_product_id,installed_quantity,warehouse_reconciliation_status,confirmed_at', { count: 'exact' })
        .eq('organization_id', organizationId).in('requirement_id', ids.slice(offset, offset + 50)).order('id').limit(1000);
      if (result.error || result.count !== result.data?.length) return failed();
      declarations.push(...((result.data || []) as Declaration[]));
    }
    if (!declarations.length) return { state: 'available', rows: [] };
    if (new Set(declarations.map(row => row.requirement_id)).size !== declarations.length) return failed();
    const [authority, organization] = await Promise.all([
      supabase.from('bodega_stock_source_authority_service_v1').select('authority_state,latest_laudus_stock_date')
        .eq('organization_id', organizationId).maybeSingle(),
      supabase.from('organizations').select('slug').eq('id', organizationId).maybeSingle(),
    ]);
    if (authority.error || organization.error) return failed();
    const productIds = [...new Set(declarations.map(row => row.canonical_product_id))];
    const products = new Map<string, Product>();
    for (let offset = 0; offset < productIds.length; offset += 50) {
      const result = await supabase.from('canonical_products_v1').select('id,product_code,name,unit')
        .eq('organization_id', organizationId).in('id', productIds.slice(offset, offset + 50));
      if (result.error) return failed();
      for (const row of (result.data || []) as Product[]) products.set(row.id, row);
    }
    const rows: AssetInstallationRow[] = [];
    for (const declaration of declarations) {
      const requirement = requirements.get(declaration.requirement_id);
      const order = orders.get(declaration.work_order_id);
      const product = products.get(declaration.canonical_product_id);
      const installedQuantity = Number(declaration.installed_quantity);
      if (!requirement || !order || !product || requirement.work_order_id !== order.id ||
          requirement.canonical_product_id !== product.id || !Number.isFinite(installedQuantity) || installedQuantity <= 0) return failed();
      rows.push({
        id: declaration.id, workOrderNumber: order.work_order_number,
        productCode: product.product_code, productName: product.name, unit: product.unit,
        installedQuantity, confirmedAt: declaration.confirmed_at,
        reconciliationStatus: declaration.warehouse_reconciliation_status,
        historicalLaudusConsumption: isHistoricalLaudusConsumption({
          organizationSlug: organization.data?.slug, authorityState: authority.data?.authority_state,
          stockDate: authority.data?.latest_laudus_stock_date, orderStatus: order.status,
          requirementStatus: requirement.status, reconciliationStatus: declaration.warehouse_reconciliation_status,
          requiredQuantity: requirement.quantity_required, installedQuantity, confirmedAt: declaration.confirmed_at,
        }),
      });
    }
    return { state: 'available', rows: rows.sort((a,b) => String(b.confirmedAt ?? '').localeCompare(String(a.confirmedAt ?? ''))) };
  } catch {
    return failed();
  }
}
