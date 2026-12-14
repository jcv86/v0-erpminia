import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('Bodega and Compras reuse assigned commitments and original supply queues',()=>{
 const api=read('app/api/actions/commitments/route.ts');
 assert.match(api,/\.eq\('organization_id',ctx\.organizationId\)\.eq\('assignee_profile_id',ctx\.userId\)\.eq\('domain',domain\)\.eq\('recovery_area',area\)/);
 assert.match(api,/requireModuleAccess\(request,key,true\)/);
 assert.match(api,/activeRecoveryActor\(ctx\)/);
 assert.match(read('components/bodega/warehouse-workspace.tsx'),/<MotilCommitments area="Bodega"\/>/);
 assert.match(read('app/dashboard/compras/page.tsx'),/<MotilCommitments area="Compras"\/>/);
 assert.match(read('app/dashboard/bodega/materiales-mantenimiento/page.tsx'),/prioritizeRecoveryRows/);
 assert.match(read('components/procurement/maintenance-supply-handoffs.tsx'),/prioritizeRecoveryRows/);
});
test('dependency and timing reads are bounded, tenant scoped and do not write stock or orders',()=>{
 const loader=read('lib/maintenance/load-recovery-cycle.ts');
 assert.match(loader,/\.eq\('organization_id',org\)\.in\('work_order_id',validIds\)/);
 assert.match(loader,/read\('stock_movements'/);
 assert.match(loader,/\.eq\('event_type','timer_play'\)/);
 assert.doesNotMatch(loader,/\.(insert|update|delete|upsert)\(/);
 assert.match(read('lib/maintenance/load-recovery-commitments.ts'),/loadRecoveryCycleMetrics\(context,verifiedRows,day,verified\)/);
 assert.match(read('components/maintenance/recovery-commitments.tsx'),/Sin base comparable/);
});
