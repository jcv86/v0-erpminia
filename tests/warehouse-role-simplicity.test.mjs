import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isWarehouseChief,warehousePrimaryTasks,warehouseInventoryTasks} from '../lib/bodega/warehouse-workspace.mjs';
const read=path=>readFileSync(path,'utf8');
test('warehouse operations presentation is scoped to the actual chief, not a broad viewer role',()=>{
 for(const role of ['JEFE BODEGA','Jefe de Bodega','  jefe   bodega  '])assert.equal(isWarehouseChief(role),true);
 for(const role of ['Gerente de Finanzas','Mecánico','JEFE DE PLANIFICACIÓN','Bodega-Supervisor',null,''])assert.equal(isWarehouseChief(role),false);
 assert.deepEqual(warehousePrimaryTasks.map(x=>x.title),['Vales','Recepciones','Materiales de OT']);
 assert.equal(warehouseInventoryTasks.length,3);
 for(const task of [...warehousePrimaryTasks,...warehouseInventoryTasks])assert.match(task.href,/^\/dashboard\/bodega\//);
});
test('home and Bodega use role-specific task-first layout without mounting heavy detail on entry',()=>{
 const home=read('components/dashboard/dashboard-home.tsx');
 const root=read('app/dashboard/bodega/page.tsx');
 const workspace=read('components/bodega/warehouse-workspace.tsx');
 assert.match(home,/canView\('bodega_inventario'\) && isWarehouseChief\(cargoName\)\) return <WarehouseToday/);
 assert.match(root,/params\.get\('detalle'\) !== 'fuentes'/);
 assert.match(root,/return <WarehouseToday/);
 assert.match(root,/return <DetailedBodegaPage/);
 const today=workspace.slice(workspace.indexOf('export function WarehouseToday'),workspace.indexOf('export function WarehouseAccessBoundary'));
 assert.doesNotMatch(today,/useSWR|fetch\(|ProcurementReceiptInbox|LaudusInventoryReconciliationQueue/);
 assert.match(workspace,/search\.length<2&&status==='all'\)return null/);
 assert.match(workspace,/Referencia, no stock físico/);
 assert.match(workspace,/canView\('bodega_inventario'\)/);
 for(const path of ['inventario','recepciones','conciliar'])assert.match(read('app/dashboard/bodega/'+path+'/page.tsx'),/WarehouseAccessBoundary/);
});
test('voucher queue filters before list limit while preserving QR and write contract',()=>{
 const api=read('app/api/bodega/vales/route.ts');
 const ui=read('app/dashboard/bodega/vales/page.tsx');
 assert.match(api,/!qr && view === 'active'.*'pending','approved'/);
 assert.match(api,/!qr && view === 'history'.*'delivered','rejected','cancelled'/);
 assert.ok(api.indexOf("view === 'active'")<api.indexOf("query.order('created_at'"));
 assert.match(ui,/physicalConfirmed:true/);
 assert.match(ui,/unreconciledStockConfirmed/);
 assert.match(ui,/Por resolver/);
});

test('receipt inbox lets Bodega select the real arriving order, with no automatic receipt',()=>{
 const inbox=read('components/procurement/procurement-receipt-inbox.tsx');
 assert.match(inbox,/selectedOrderId/);
 assert.match(inbox,/Orden de compra que llegó/);
 assert.match(inbox,/setQty\(\{\}\)/);
 assert.match(inbox,/Confirmar recepción/);
 assert.match(inbox,/purchaseOrderId: order\.purchase_order_id/);
});
