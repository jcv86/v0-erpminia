import type { SupabaseClient } from '@supabase/supabase-js';

type ReadError = { message: string; code?: string };
type CountResult = { count: number | null; error: ReadError | null; status?: number };

type LaudusReadinessRow = {
  enabled: boolean | null;
  latest_run_status: string | null;
  products: number | string | null;
  eligible_products: number | string | null;
  linked_eligible_products: number | string | null;
  stock_rows: number | string | null;
  latest_stock_sync: string | null;
  warehouses: number | string | null;
  physical_warehouses: number | string | null;
  mapped_physical_warehouses: number | string | null;
  open_reconciliation: number | string | null;
};

type BodegaAuthorityRow = {
  authority_state: string | null;
  authority_reason: string | null;
  latest_laudus_stock_sync: string | null;
  latest_laudus_stock_date: string | null;
  latest_email_stock_cutoff: string | null;
  latest_email_pending_reconciliation: number | string | null;
  latest_whatsapp_stock_evidence: string | null;
  whatsapp_stock_evidence_since_laudus: number | string | null;
};

type LaudusNegativePositionRow = {
  product_external_id: string | null;
  sku: string | null;
  description: string | null;
  unit_of_measure: string | null;
  total_laudus_stock: number | string | null;
  warehouse_external_id: string | null;
  warehouse_name: string | null;
  warehouse_stock: number | string | null;
  source_date_to: string | null;
  synced_at: string | null;
};

type LaudusConsumableMismatchRow = {
  product_external_id: string | null;
  sku: string | null;
  description: string | null;
  unit_of_measure: string | null;
  laudus_stock: number | string | null;
  motil_stock: number | string | null;
  quantity_delta: number | string | null;
};

type LaudusFreshnessSummaryRow = {
  quantity_mismatches: number | string | null;
  fresh_mismatches_1d: number | string | null;
  stale_mismatches_7d: number | string | null;
  stale_mismatches_30d: number | string | null;
  latest_laudus_stock_sync: string | null;
  latest_motil_stock_update: string | null;
};

type LaudusReconciliationSummaryRow = {
  compared_products: number | string | null;
  aligned_products: number | string | null;
  quantity_mismatches: number | string | null;
  missing_in_motil_nonzero: number | string | null;
  laudus_only_zero: number | string | null;
  laudus_negative_products: number | string | null;
  latest_laudus_stock_sync: string | null;
  latest_motil_stock_update: string | null;
};

// Every failed read must name the exact projection and provider error code.
// HEAD requests can return an empty error message; do not emit an empty Error
// or expose SQL/provider details to the browser or runtime logs.
function readinessReadError(source: string, error: ReadError, status?: number) {
  const code = /^[A-Za-z0-9_]{1,40}$/.test(error.code ?? '') ? error.code : 'unknown';
  const http = Number.isInteger(status) && status! >= 100 && status! <= 599 ? String(status) : 'unknown';
  return new Error('inventory_readiness:' + source + ':code=' + code + ':http=' + http
    + (error.message?.trim() ? ':query_failed' : ':empty_provider_error'));
}

async function count(source: string, query: PromiseLike<CountResult>) {
  const result = await query;
  if (result.error) throw readinessReadError(source, result.error, result.status);
  if (result.count === null) throw new Error('inventory_readiness:' + source + ':count_unavailable');
  return result.count;
}

function pct(part: number, total: number) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function n(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isOlderThanHours(value: string | null | undefined, hours: number) {
  if (!value) return true;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return true;
  return Date.now() - timestamp > hours * 60 * 60 * 1000;
}

export async function loadLaudusInventoryReadiness(
  db: SupabaseClient,
  organizationId: string,
) {
  const [
    stockRows,
    stockProductLinks,
    stockWithCountDate,
    movements,
    snapshotRows,
    snapshotWarehouse,
    overviewResult,
    latestSnapshot,
    readinessResult,
    reconciliationSummaryResult,
    freshnessSummaryResult,
    negativePositionsResult,
    consumableMismatchesResult,
    authorityResult,
  ] = await Promise.all([
    count('warehouse_stock.total', db.from('warehouse_stock').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId)),
    count('warehouse_stock.product_linked', db.from('warehouse_stock').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).not('canonical_product_id', 'is', null)),
    count('warehouse_stock.physical_count', db.from('warehouse_stock').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).not('last_counted_date', 'is', null)),
    count('stock_movements.total', db.from('stock_movements').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId)),
    count('canonical_inventory_current.total', db.from('canonical_inventory_current').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId)),
    count('canonical_inventory_current.warehouse', db.from('canonical_inventory_current').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).not('warehouse_code', 'is', null).neq('warehouse_code', '')),
    db
      .from('inventory_intelligence_overview_v1')
      .select('negative_stock_products')
      .eq('organization_id', organizationId)
      .maybeSingle(),
    db
      .from('canonical_inventory_current')
      .select('snapshot_date')
      .eq('organization_id', organizationId)
      .not('snapshot_date', 'is', null)
      .order('snapshot_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from('laudus_inventory_readiness_service_v1')
      .select('enabled,latest_run_status,products,eligible_products,linked_eligible_products,stock_rows,latest_stock_sync,warehouses,physical_warehouses,mapped_physical_warehouses,open_reconciliation')
      .eq('organization_id', organizationId)
      .maybeSingle(),
    db
      .from('laudus_inventory_reconciliation_summary_service_v1')
      .select('compared_products,aligned_products,quantity_mismatches,missing_in_motil_nonzero,laudus_only_zero,laudus_negative_products,latest_laudus_stock_sync,latest_motil_stock_update')
      .eq('organization_id', organizationId)
      .maybeSingle(),
    db
      .from('laudus_inventory_freshness_summary_service_v1')
      .select('quantity_mismatches,fresh_mismatches_1d,stale_mismatches_7d,stale_mismatches_30d,latest_laudus_stock_sync,latest_motil_stock_update')
      .eq('organization_id', organizationId)
      .maybeSingle(),
    db
      .from('laudus_negative_stock_positions_service_v1')
      .select('product_external_id,sku,description,unit_of_measure,total_laudus_stock,warehouse_external_id,warehouse_name,warehouse_stock,source_date_to,synced_at')
      .eq('organization_id', organizationId)
      .order('warehouse_stock', { ascending: true }),
    db
      .from('laudus_inventory_reconciliation_service_v1')
      .select('product_external_id,sku,description,unit_of_measure,laudus_stock,motil_stock,quantity_delta')
      .eq('organization_id', organizationId)
      .eq('operational_category', 'process_consumable')
      .eq('reconciliation_state', 'quantity_mismatch')
      .gte('laudus_stock', 0),
    db
      .from('bodega_stock_source_authority_service_v1')
      .select('authority_state,authority_reason,latest_laudus_stock_sync,latest_laudus_stock_date,latest_email_stock_cutoff,latest_email_pending_reconciliation,latest_whatsapp_stock_evidence,whatsapp_stock_evidence_since_laudus')
      .eq('organization_id', organizationId)
      .maybeSingle(),
  ]);

  if (overviewResult.error) throw readinessReadError('inventory_intelligence_overview_v1', overviewResult.error, overviewResult.status);
  if (latestSnapshot.error) throw readinessReadError('canonical_inventory_current.latest_snapshot', latestSnapshot.error, latestSnapshot.status);
  if (readinessResult.error) throw readinessReadError('laudus_inventory_readiness_service_v1', readinessResult.error, readinessResult.status);
  if (reconciliationSummaryResult.error) throw readinessReadError('laudus_inventory_reconciliation_summary_service_v1', reconciliationSummaryResult.error, reconciliationSummaryResult.status);
  if (freshnessSummaryResult.error) throw readinessReadError('laudus_inventory_freshness_summary_service_v1', freshnessSummaryResult.error, freshnessSummaryResult.status);
  if (negativePositionsResult.error) throw readinessReadError('laudus_negative_stock_positions_service_v1', negativePositionsResult.error, negativePositionsResult.status);
  if (consumableMismatchesResult.error) throw readinessReadError('laudus_inventory_reconciliation_service_v1.consumable_mismatches', consumableMismatchesResult.error, consumableMismatchesResult.status);
  if (authorityResult.error) throw readinessReadError('bodega_stock_source_authority_service_v1', authorityResult.error, authorityResult.status);

  const readiness = (readinessResult.data || null) as LaudusReadinessRow | null;
  const reconciliationSummary = (reconciliationSummaryResult.data || null) as LaudusReconciliationSummaryRow | null;
  const freshnessSummary = (freshnessSummaryResult.data || null) as LaudusFreshnessSummaryRow | null;
  const negativeRaw = (negativePositionsResult.data || []) as LaudusNegativePositionRow[];
  const negativeProductIds = [...new Set(negativeRaw.map((row) => String(row.product_external_id || '')).filter(Boolean))];
  const { data: kardexRows, error: kardexError } = negativeProductIds.length
    ? await db
        .from('laudus_product_kardex_latest_service_v1')
        .select('product_external_id,movement_date,movement_type,description,quantity,resulting_stock,synced_at')
        .eq('organization_id', organizationId)
        .in('product_external_id', negativeProductIds)
    : { data: [], error: null };
  if (kardexError) throw readinessReadError('laudus_product_kardex_latest_service_v1', kardexError);

  const latestKardexByProduct = new Map<string, Record<string, unknown>>();
  for (const row of kardexRows || []) {
    const productId = String((row as Record<string, unknown>).product_external_id || '');
    if (productId && !latestKardexByProduct.has(productId)) latestKardexByProduct.set(productId, row as Record<string, unknown>);
  }

  const negativePositions = negativeRaw.map((row) => {
    const productId = String(row.product_external_id || '');
    const latest = latestKardexByProduct.get(productId);
    return {
      productId,
      sku: String(row.sku || ''),
      description: String(row.description || row.sku || ''),
      unit: String(row.unit_of_measure || ''),
      totalStock: n(row.total_laudus_stock),
      warehouseCode: String(row.warehouse_external_id || ''),
      warehouseName: String(row.warehouse_name || row.warehouse_external_id || 'Bodega sin nombre'),
      warehouseStock: n(row.warehouse_stock),
      sourceDate: row.source_date_to || null,
      syncedAt: row.synced_at || null,
      latestKardex: latest ? {
        movementDate: latest.movement_date ? String(latest.movement_date) : null,
        movementType: latest.movement_type ? String(latest.movement_type) : null,
        description: latest.description ? String(latest.description) : null,
        quantity: latest.quantity == null ? null : n(latest.quantity as number | string | null),
        resultingStock: latest.resulting_stock == null ? null : n(latest.resulting_stock as number | string | null),
        syncedAt: latest.synced_at ? String(latest.synced_at) : null,
      } : null,
    };
  });
  const domainRank = (sku: string) => {
    if (sku.startsWith('COMBUSTIBLE') || sku.startsWith('EXPLOSIVO')) return 0;
    if (sku.startsWith('FORTIFIC')) return 1;
    if (sku.startsWith('REACTIVO')) return 2;
    return 3;
  };
  const domainLabel = (sku: string) => {
    if (sku.startsWith('COMBUSTIBLE')) return 'Combustible';
    if (sku.startsWith('EXPLOSIVO')) return 'Explosivo';
    if (sku.startsWith('FORTIFIC')) return 'Fortificación';
    if (sku.startsWith('REACTIVO')) return 'Reactivo';
    return 'Consumible';
  };
  const criticalConsumables = ((consumableMismatchesResult.data || []) as LaudusConsumableMismatchRow[])
    .map((row) => {
      const sku = String(row.sku || '');
      const laudusStock = n(row.laudus_stock);
      const motilStock = n(row.motil_stock);
      const delta = n(row.quantity_delta);
      const relativeDeltaPct = laudusStock === 0 ? null : Math.round((Math.abs(delta) / Math.abs(laudusStock)) * 1000) / 10;
      return {
        productId: String(row.product_external_id || ''),
        sku,
        description: String(row.description || row.sku || ''),
        unit: String(row.unit_of_measure || ''),
        laudusStock,
        motilStock,
        delta,
        relativeDeltaPct,
        domain: domainLabel(sku),
        domainRank: domainRank(sku),
      };
    })
    .sort((a, b) =>
      a.domainRank - b.domainRank ||
      (b.relativeDeltaPct ?? -1) - (a.relativeDeltaPct ?? -1) ||
      Math.abs(b.delta) - Math.abs(a.delta),
    )
    .slice(0, 12);
  const authority = (authorityResult.data || null) as BodegaAuthorityRow | null;

  const laudusProducts = n(readiness?.products);
  const laudusEligibleProducts = n(readiness?.eligible_products);
  const laudusEligibleProductsLinked = n(readiness?.linked_eligible_products);
  const laudusStockRows = n(readiness?.stock_rows);
  const openReconciliation = n(readiness?.open_reconciliation);
  const quantityMismatches = n(reconciliationSummary?.quantity_mismatches);
  const missingInMotilNonzero = n(reconciliationSummary?.missing_in_motil_nonzero);
  const laudusNegativeProducts = n(reconciliationSummary?.laudus_negative_products);
  const latestStockSync = readiness?.latest_stock_sync || reconciliationSummary?.latest_laudus_stock_sync || null;
  const stockIsStale = isOlderThanHours(latestStockSync, 8);
  const authorityState = authority?.authority_state || (stockIsStale ? 'review_laudus_stale' : 'review_laudus_unavailable');
  const laudusIsPrimary = authorityState === 'laudus_primary';

  let laudusState: 'waiting_laudus' | 'ready_to_compare' | 'review' = 'waiting_laudus';
  const latestRunStatus = String(readiness?.latest_run_status || '').toLowerCase();

  if (readiness?.enabled && laudusStockRows > 0) {
    laudusState = (
      latestRunStatus === 'partial' ||
      latestRunStatus === 'failed' ||
      openReconciliation > 0 ||
      laudusNegativeProducts > 0 ||
      !laudusIsPrimary
    ) ? 'review' : 'ready_to_compare';
  }

  return {
    stock: {
      rows: stockRows,
      productCoverage: pct(stockProductLinks, stockRows),
      physicalCountCoverage: pct(stockWithCountDate, stockRows),
    },
    snapshot: {
      rows: snapshotRows,
      warehouseCoverage: pct(snapshotWarehouse, snapshotRows),
      latestDate: latestSnapshot.data?.snapshot_date || null,
      negativeRows: n(overviewResult.data?.negative_stock_products),
    },
    movementCount: movements,
    laudus: {
      products: laudusProducts,
      eligibleProducts: laudusEligibleProducts,
      excludedProducts: Math.max(0, laudusProducts - laudusEligibleProducts),
      canonicalProductCoverage: pct(laudusEligibleProductsLinked, laudusEligibleProducts),
      stockRows: laudusStockRows,
      warehouses: n(readiness?.warehouses),
      physicalWarehouses: n(readiness?.physical_warehouses),
      mappedPhysicalWarehouses: n(readiness?.mapped_physical_warehouses),
      latestStockSync,
      latestMotilStockUpdate: reconciliationSummary?.latest_motil_stock_update || null,
      stockIsStale,
      openReconciliation,
      comparedProducts: n(reconciliationSummary?.compared_products),
      alignedProducts: n(reconciliationSummary?.aligned_products),
      quantityMismatches,
      freshMismatches1d: n(freshnessSummary?.fresh_mismatches_1d),
      staleMismatches7d: n(freshnessSummary?.stale_mismatches_7d),
      staleMismatches30d: n(freshnessSummary?.stale_mismatches_30d),
      missingInMotilNonzero,
      laudusOnlyZero: n(reconciliationSummary?.laudus_only_zero),
      negativeProducts: laudusNegativeProducts,
      negativePositions,
      negativeWarehouses: new Set(negativePositions.map((row) => row.warehouseCode).filter(Boolean)).size,
      criticalConsumables,
    },
    authority: {
      state: authorityState,
      reason: authority?.authority_reason || 'No se pudo verificar la autoridad de la fuente.',
      laudusIsPrimary,
      latestEmailStockCutoff: authority?.latest_email_stock_cutoff || null,
      latestEmailPendingReconciliation: n(authority?.latest_email_pending_reconciliation),
      latestWhatsappStockEvidence: authority?.latest_whatsapp_stock_evidence || null,
      whatsappStockEvidenceSinceLaudus: n(authority?.whatsapp_stock_evidence_since_laudus),
    },
    reconciliation: {
      state: laudusState,
      defaultAbsoluteTolerance: 0,
      requiresApprovedTolerance: true,
      physicalCountUsedAsEvidence: true,
      autoApply: false as const,
    },
    policy: {
      primaryStockSource: laudusIsPrimary ? 'laudus' as const : 'reconciliation' as const,
      laudusStockRole: 'primary_when_consistent' as const,
      motilOperationalStockRole: 'comparison_evidence' as const,
      crossSourceValidation: ['official_email', 'whatsapp'] as const,
      autoOverwrite: false as const,
    },
  };
}
