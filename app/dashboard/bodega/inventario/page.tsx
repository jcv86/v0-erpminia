'use client';
import { WarehouseAccessBoundary, WarehouseInventory } from '@/components/bodega/warehouse-workspace';
export default function InventoryPage(){return <WarehouseAccessBoundary><WarehouseInventory/></WarehouseAccessBoundary>}
