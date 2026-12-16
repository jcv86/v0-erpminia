'use client';
import { WarehouseAccessBoundary } from '@/components/bodega/warehouse-workspace';
import { LaudusInventoryReconciliationQueue } from '@/components/integrations/laudus-inventory-reconciliation-queue';
export default function WarehouseReconciliationPage(){return <WarehouseAccessBoundary><section className="max-w-4xl space-y-4"><header className="space-y-1"><h1 className="text-2xl font-semibold">Conciliar diferencias</h1><p className="text-sm text-muted-foreground">Revisa y decide cada caso. No se modifica el saldo físico automáticamente.</p></header><LaudusInventoryReconciliationQueue/></section></WarehouseAccessBoundary>}
