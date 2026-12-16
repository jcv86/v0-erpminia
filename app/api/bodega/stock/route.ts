export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { orgHasCanonicalData } from '@/lib/api/canonical';
import { isStockBelowMinimum } from '@/lib/inventory-alerts';
import { STOCK_VERIFICATION_POLICY } from '@/lib/bodega/stock-verification-policy';

type CanonicalInventoryRow = {
  id: string;
  sku: string | null;
  name: string | null;
  category: string | null;
  description: string | null;
  quantity: number | string | null;
  min_stock: number | string | null;
  max_stock: number | string | null;
  unit_cost: number | string | null;
  total_value: number | string | null;
  warehouse_code: string | null;
};

type OperationalInventoryRow = {
  canonical_product_id: string | null;
  laudus_product_external_id: string | null;
  sku: string | null;
  description: string | null;
  operational_quantity: number | string | null;
  operational_resolution: string | null;
  reconciliation_state: string | null;
  laudus_synced_at: string | null;
};

type PriceBenchmarkRow = {
  product_code: string | null;
  is_fuel: boolean | null;
  benchmark_unit_cost: number | string | null;
  benchmark_method: string | null;
  benchmark_sample_count: number | string | null;
  benchmark_supplier_count: number | string | null;
  latest_observed_unit_cost: number | string | null;
  latest_observed_order_number: string | null;
  latest_observed_supplier_name: string | null;
};

type WarehouseBinRow = {
  bin_code: string | null;
  bin_location: string | null;
};

type WarehouseStockRow = {
  id: string;
  part_code: string | null;
  part_name: string | null;
  quantity_on_hand: number | string | null;
  quantity_reserved: number | string | null;
  reorder_level: number | string | null;
  reorder_quantity: number | string | null;
  unit_cost: number | string | null;
  bin_location: string | null;
  bin?: WarehouseBinRow | null;
};

type WarehouseStockItem = {
  id: string;
  part_code: string | null;
  part_name: string | null;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_available: number;
  reorder_level: number;
  reorder_quantity: number;
  unit_cost: number;
  total_value: number;
  bin_location: string;
  is_low_stock: boolean;
  is_critical: boolean;
  reference_unit_cost: number | null;
  reference_method: string | null;
  reference_sample_count: number;
  reference_supplier_count: number;
  reference_is_fuel: boolean;
  latest_observed_unit_cost: number | null;
  latest_observed_order_number: string | null;
  latest_observed_supplier_name: string | null;
  source_only?: boolean;
  read_only?: boolean;
  source?: string;
  operational_resolution?: string | null;
  source_synced_at?: string | null;
};

type OrgContext = Extract<Awaited<ReturnType<typeof getOrganizationContext>>, { ok: true }>;

async function getPriceBenchmarks(context: OrgContext) {
  const rows: PriceBenchmarkRow[] = [];
  const pageSize = 1000;
  let start = 0;

  while (true) {
    const { data, error } = await context.supabase
      .from('canonical_product_price_benchmarks_v1')
      .select('product_code,is_fuel,benchmark_unit_cost,benchmark_method,benchmark_sample_count,benchmark_supplier_count,latest_observed_unit_cost,latest_observed_order_number,latest_observed_supplier_name')
      .eq('organization_id', context.organizationId)
      .order('product_code')
      .range(start, start + pageSize - 1);

    if (error) throw error;
    const batch = Array.isArray(data) ? (data as PriceBenchmarkRow[]) : [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    start += pageSize;
  }

  return new Map(rows.filter((row) => row.product_code).map((row) => [String(row.product_code).trim().toLowerCase(), row]));
}

function emptyReference() {
  return {
    reference_unit_cost: null,
    reference_method: null,
    reference_sample_count: 0,
    reference_supplier_count: 0,
    reference_is_fuel: false,
    latest_observed_unit_cost: null,
    latest_observed_order_number: null,
    latest_observed_supplier_name: null,
  };
}

function referenceFor(code: string | null, benchmarks: Map<string, PriceBenchmarkRow>) {
  if (!code) return emptyReference();
  const row = benchmarks.get(code.trim().toLowerCase());
  if (!row) return emptyReference();
  return {
    reference_unit_cost: row.benchmark_unit_cost == null ? null : Number(row.benchmark_unit_cost),
    reference_method: row.benchmark_method || null,
    reference_sample_count: Number(row.benchmark_sample_count || 0),
    reference_supplier_count: Number(row.benchmark_supplier_count || 0),
    reference_is_fuel: Boolean(row.is_fuel),
    latest_observed_unit_cost: row.latest_observed_unit_cost == null ? null : Number(row.latest_observed_unit_cost),
    latest_observed_order_number: row.latest_observed_order_number || null,
    latest_observed_supplier_name: row.latest_observed_supplier_name || null,
  };
}

async function buildCanonicalStock(
  context: OrgContext,
): Promise<{
  items: WarehouseStockItem[];
  summary: Record<string, number>;
  pricingWarning?: string;
  stockSource: string;
  sourceAuthority?: Record<string, unknown> | null;
  verificationPolicy: typeof STOCK_VERIFICATION_POLICY;
} | null> {
  const pageSize = 1000;
  let start = 0;
  const canonicalRows: CanonicalInventoryRow[] = [];

  while (true) {
    const { data, error } = await context.supabase
      .from('canonical_inventory_current')
      .select('id, sku, name, category, description, quantity, min_stock, max_stock, unit_cost, total_value, warehouse_code')
      .eq('organization_id', context.organizationId)
      .order('sku')
      .range(start, start + pageSize - 1);

    if (error) return null;
    const batch = Array.isArray(data) ? (data as CanonicalInventoryRow[]) : [];
    canonicalRows.push(...batch);
    if (batch.length < pageSize) break;
    start += pageSize;
  }

  if (canonicalRows.length === 0) return null;

  const { data: authority } = await context.supabase
    .from('bodega_stock_source_authority_service_v1')
    .select('authority_state,authority_reason,latest_laudus_stock_sync')
    .eq('organization_id', context.organizationId)
    .limit(1)
    .maybeSingle();

  const canonicalById = new Map(canonicalRows.map((row) => [row.id, row] as const));

  let benchmarks = new Map<string, PriceBenchmarkRow>();
  let pricingWarning: string | undefined;
  try {
    benchmarks = await getPriceBenchmarks(context);
  } catch (error) {
    pricingWarning = error instanceof Error ? error.message : 'No se pudo cargar la referencia de precios';
    console.error('[bodega/stock:pricing]', error);
  }

  if (authority?.authority_state === 'laudus_primary') {
    const operationalRows: OperationalInventoryRow[] = [];
    let operationalStart = 0;
    let operationalFailed = false;

    while (true) {
      const { data, error } = await context.supabase
        .from('bodega_inventory_operational_service_v1')
        .select('canonical_product_id,laudus_product_external_id,sku,description,operational_quantity,operational_resolution,reconciliation_state,laudus_synced_at')
        .eq('organization_id', context.organizationId)
        .neq('reconciliation_state', 'laudus_only_zero')
        .order('sku')
        .range(operationalStart, operationalStart + pageSize - 1);

      if (error) {
        operationalFailed = true;
        console.error('[bodega/stock:laudus-operational]', error);
        break;
      }

      const batch = Array.isArray(data) ? (data as OperationalInventoryRow[]) : [];
      operationalRows.push(...batch);
      if (batch.length < pageSize) break;
      operationalStart += pageSize;
    }

    if (!operationalFailed && operationalRows.length > 0) {
      const items: WarehouseStockItem[] = operationalRows.map((row) => {
        const canonical = row.canonical_product_id ? canonicalById.get(row.canonical_product_id) : undefined;
        const quantityOnHand = Number(row.operational_quantity || 0);
        const reorderLevel = Number(canonical?.min_stock || 0);
        const unitCost = Number(canonical?.unit_cost || 0);
        const sourceOnly = !row.canonical_product_id;

        return {
          id: canonical?.id || `laudus:${row.laudus_product_external_id || row.sku || 'unknown'}`,
          part_code: row.sku || canonical?.sku || null,
          part_name: canonical?.name || row.description || row.sku || null,
          quantity_on_hand: quantityOnHand,
          quantity_reserved: 0,
          quantity_available: quantityOnHand,
          reorder_level: reorderLevel,
          reorder_quantity: Number(canonical?.max_stock || 0),
          unit_cost: unitCost,
          total_value: quantityOnHand * unitCost,
          bin_location: canonical?.warehouse_code || (sourceOnly ? 'Laudus · sin ficha MOTIL' : 'N/A'),
          is_low_stock: isStockBelowMinimum(quantityOnHand, reorderLevel),
          is_critical: isStockBelowMinimum(quantityOnHand, reorderLevel) && quantityOnHand <= 0,
          ...referenceFor(row.sku, benchmarks),
          source_only: sourceOnly,
          read_only: sourceOnly,
          source: 'laudus',
          operational_resolution: row.operational_resolution,
          source_synced_at: row.laudus_synced_at,
        };
      });

      const summary = {
        total_items: items.length,
        total_quantity: items.reduce((sum, item) => sum + item.quantity_on_hand, 0),
        total_value: items.reduce((sum, item) => sum + item.total_value, 0),
        low_stock_count: items.filter((item) => item.is_low_stock).length,
        critical_count: items.filter((item) => item.is_critical).length,
        reference_price_count: items.filter((item) => item.reference_unit_cost != null).length,
        source_only_count: items.filter((item) => item.source_only).length,
      };

      return {
        items,
        summary,
        stockSource: 'laudus_operational',
        sourceAuthority: authority as Record<string, unknown>,
        verificationPolicy: STOCK_VERIFICATION_POLICY,
        ...(pricingWarning ? { pricingWarning } : {}),
      };
    }
  }

  const items: WarehouseStockItem[] = canonicalRows.map((row) => {
    const quantityOnHand = Number(row.quantity || 0);
    const reorderLevel = Number(row.min_stock || 0);
    const unitCost = Number(row.unit_cost || 0);
    const totalValue = Number(row.total_value ?? quantityOnHand * unitCost);

    return {
      id: row.id,
      part_code: row.sku,
      part_name: row.name || row.description || row.sku,
      quantity_on_hand: quantityOnHand,
      quantity_reserved: 0,
      quantity_available: quantityOnHand,
      reorder_level: reorderLevel,
      reorder_quantity: Number(row.max_stock || 0),
      unit_cost: unitCost,
      total_value: totalValue,
      bin_location: row.warehouse_code || 'N/A',
      is_low_stock: isStockBelowMinimum(quantityOnHand, reorderLevel),
      is_critical: isStockBelowMinimum(quantityOnHand, reorderLevel) && quantityOnHand <= 0,
      ...referenceFor(row.sku, benchmarks),
      source_only: false,
      read_only: false,
      source: 'motil',
    };
  });

  const summary = {
    total_items: items.length,
    total_quantity: items.reduce((sum, item) => sum + item.quantity_on_hand, 0),
    total_value: items.reduce((sum, item) => sum + item.total_value, 0),
    low_stock_count: items.filter((item) => item.is_low_stock).length,
    critical_count: items.filter((item) => item.is_critical).length,
    reference_price_count: items.filter((item) => item.reference_unit_cost != null).length,
    source_only_count: 0,
  };

  return {
    items,
    summary,
    stockSource: 'canonical_fallback',
    sourceAuthority: authority as Record<string, unknown> | null,
    verificationPolicy: STOCK_VERIFICATION_POLICY,
    ...(pricingWarning ? { pricingWarning } : {}),
  };
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    if (orgHasCanonicalData(context.organizationId)) {
      const canonical = await buildCanonicalStock(context);
      if (canonical) return NextResponse.json({ ...canonical, dataSource: canonical.stockSource });
    }

    const { data: stock, error } = await context.supabase
      .from('warehouse_stock')
      .select('*, bin:warehouse_bins(bin_code, bin_location)')
      .eq('organization_id', context.organizationId)
      .order('part_code');

    if (error) throw error;

    let benchmarks = new Map<string, PriceBenchmarkRow>();
    let pricingWarning: string | undefined;
    try {
      benchmarks = await getPriceBenchmarks(context);
    } catch (pricingError) {
      pricingWarning = pricingError instanceof Error ? pricingError.message : 'No se pudo cargar la referencia de precios';
      console.error('[bodega/stock:pricing]', pricingError);
    }

    const rows = Array.isArray(stock) ? (stock as WarehouseStockRow[]) : [];
    const items: WarehouseStockItem[] = rows.map((item) => {
      const quantityOnHand = Number(item.quantity_on_hand || 0);
      const quantityReserved = Number(item.quantity_reserved || 0);
      const reorderLevel = Number(item.reorder_level || 0);
      const reorderQuantity = Number(item.reorder_quantity || 0);
      const unitCost = Number(item.unit_cost || 0);

      return {
        id: item.id,
        part_code: item.part_code,
        part_name: item.part_name,
        quantity_on_hand: quantityOnHand,
        quantity_reserved: quantityReserved,
        quantity_available: quantityOnHand - quantityReserved,
        reorder_level: reorderLevel,
        reorder_quantity: reorderQuantity,
        unit_cost: unitCost,
        total_value: quantityOnHand * unitCost,
        bin_location: item.bin?.bin_location || item.bin_location || 'N/A',
        is_low_stock: isStockBelowMinimum(quantityOnHand, reorderLevel),
        is_critical: isStockBelowMinimum(quantityOnHand, reorderLevel) && quantityOnHand <= 0,
        ...referenceFor(item.part_code, benchmarks),
      };
    });

    const summary = {
      total_items: items.length,
      total_quantity: items.reduce((sum, i) => sum + i.quantity_on_hand, 0),
      total_value: items.reduce((sum, i) => sum + i.total_value, 0),
      low_stock_count: items.filter((i) => i.is_low_stock).length,
      critical_count: items.filter((i) => i.is_critical).length,
      reference_price_count: items.filter((i) => i.reference_unit_cost != null).length,
    };

    return NextResponse.json({ items, summary, dataSource: 'warehouse', verificationPolicy: STOCK_VERIFICATION_POLICY, ...(pricingWarning ? { pricingWarning } : {}) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo obtener el stock';
    return NextResponse.json({
      items: [],
      summary: {
        total_items: 0,
        total_quantity: 0,
        total_value: 0,
        low_stock_count: 0,
        critical_count: 0,
        reference_price_count: 0,
      },
      warning: message,
    });
  }
}
