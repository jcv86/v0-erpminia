'use client';
import { WarehouseAccessBoundary } from '@/components/bodega/warehouse-workspace';
import { ProcurementReceiptInbox } from '@/components/procurement/procurement-receipt-inbox';
export default function WarehouseReceiptsPage(){return <WarehouseAccessBoundary><section className="max-w-4xl space-y-4"><header className="space-y-1"><h1 className="text-2xl font-semibold">Recepciones</h1><p className="text-sm text-muted-foreground">Confirma únicamente materiales que llegaron físicamente a Bodega.</p></header><ProcurementReceiptInbox/></section></WarehouseAccessBoundary>}
