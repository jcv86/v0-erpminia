import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('both surfaces reuse one daily report and OT recovery projection under the existing module and workshop scope',()=>{
  const mail=file('lib/maintenance/daily-report-summary.ts');
  const api=file('app/api/maintenance/control-tower/route.ts');
  const home=file('components/dashboard/dashboard-home.tsx');
  const tower=file('components/maintenance/control-tower-screen.tsx');
  assert.match(mail,/loadDailyEquipmentRecovery\(context,exceptions\.entries\.map/);
  assert.match(mail,/recoveryFocus:projectDailyRecoveryFocus\(day,summary\)/);
  assert.match(api,/requireModuleAccess\(request, MODULE_KEYS\.MANT_OPERACIONES\)/);
  assert.match(api,/access\.organizationId!==context\.organizationId\|\|access\.user\?\.id!==context\.userId/);
  assert.match(api,/scope\.isWorkshopHead&&!scope\.personId/);
  assert.match(api,/loadDailyReportSummary\(context,day,scope\.site\)/);
  assert.match(home,/canView\('mant_operaciones'\)&&moduleAccess\.role!=='tecnico'/);
  assert.match(home,/<WhatsappOperationalUpdates mode="maintenance" variant="work"\/>/);
  assert.match(tower,/dailyIds\.has\(String\(row\.canonicalAssetId\)\)/);
  assert.match(tower,/item\.nextAction/);
  assert.match(tower,/row\.canonicalStatus \|\| 'Sin confirmación registrada'/);
  assert.match(tower,/La ausencia de registros no confirma que toda la flota esté operativa/);
});

test('follow-up remains in the shared summary and wallboard, not another OT or approval flow',()=>{
  const mail=file('lib/maintenance/daily-report-summary.ts');
  const tower=file('components/maintenance/control-tower-screen.tsx');
  const panel=file('components/production/whatsapp-operational-updates.tsx');
  const loader=file('lib/maintenance/daily-equipment-recovery.ts');
  const history=file('lib/maintenance/load-recovery-history.ts');
  assert.match(mail,/loadRecoveryHistory\(context,day,site\)/);
  assert.match(history,/\.eq\('download_state','downloaded'\)/);
  assert.match(history,/if\(site\)query=query\.eq\('mine',site\)/);
  assert.match(history,/row\.validation_status==='valid'/);
  assert.match(loader,/\.in\('work_order_id',orderIds\)\.in\('event_type',RECOVERY_EVENT_TYPES\)/);
  assert.match(panel,/Disponible informado, por validar/);
  assert.match(panel,/Cronómetro activo/);
  assert.match(tower,/Seguimiento 7 días/);
  assert.match(tower,/OT sin nuevo registro/);
});
