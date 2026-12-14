import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {warehouseWorkGroups,warehousePrimaryTasks,warehouseInventoryTasks} from '../lib/bodega/warehouse-workspace.mjs';
const read=path=>readFileSync(path,'utf8');
test('three work groups retain all seven authorized warehouse workflows exactly once',()=>{
 assert.deepEqual(warehouseWorkGroups.map(x=>x.label),['Movimientos','Inventario','Abastecimiento']);
 const paths=warehouseWorkGroups.flatMap(x=>x.tasks.map(y=>y.href));
 assert.equal(paths.length,7);
 assert.equal(new Set(paths).size,7);
 for(const task of [...warehousePrimaryTasks,...warehouseInventoryTasks])assert.ok(paths.includes(task.href));
 assert.ok(paths.includes('/dashboard/bodega/repuestos-criticos'));
 assert.equal(warehouseWorkGroups[1].tasks[0].href,'/dashboard/bodega/conciliar');
});
test('home and navigation reuse the same grouping, expand only one workflow and preserve legacy permissions',()=>{
 const workspace=read('components/bodega/warehouse-workspace.tsx');
 const layout=read('app/dashboard/bodega/layout.tsx');
 assert.match(workspace,/openGroup===group\.key/);
 assert.match(workspace,/setOpenGroup\(expanded\?null:group\.key\)/);
 assert.match(workspace,/hidden=\{!expanded\}/);
 assert.match(workspace,/warehouseWorkGroups\.map/);
 assert.match(layout,/warehouseWorkGroups\.map/);
 assert.match(layout,/ready && canView\('bodega_inventario'\) && isWarehouseChief\(cargoName\)/);
 assert.match(layout,/ready && canEdit\('bodega_inventario'\)/);
});
test('all non-warehouse home views separate work, area links, and indicators while leaving the inbox unchanged',()=>{
 const home=read('components/dashboard/dashboard-home.tsx');
 const shell=read('components/layout/sidebar.tsx');
 assert.ok(home.indexOf('tasks.map')<home.indexOf('Accesos de mi área'));
 assert.ok(home.indexOf('Accesos de mi área')<home.indexOf('Ver más · Indicadores'));
 assert.match(home,/persona\?\.primaryAction\.href===item\.href/);
 assert.match(home,/moreOpen && Boolean\(inbox\.data\)/);
 assert.match(shell,/main:true,areas:false,admin:false,help:false/);
 assert.match(shell,/if\(activeGroup\)setExpandedGroups/);
 assert.match(shell,/if\(enforced&&item\.moduleKey\)/);
});
