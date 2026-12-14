import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('restriction reads retain module boundaries, tenant filters, bounded source coverage and no writes',()=>{
 const loader=read('lib/production/mining-restrictions.ts');
 const route=read('app/api/produccion/minas/daily/route.ts');
 for(const key of ['MANT_OPERACIONES','PROD_SONDAJE_PRODUCCION','PROD_TOPOGRAFIA'])assert.ok(loader.includes(key));
 assert.match(loader,/equipmentAllowed\?readLatestEquipment/);
 assert.match(loader,/drillingAllowed&&mine\?db\.from\('production_drilling_source_reports'\)/);
 assert.match(loader,/\.eq\('organization_id',org\)/);
 assert.match(loader,/equipment\.data\?\.length!==equipment\.count/);
 assert.match(loader,/sourceIds\.size!==1/);
 assert.match(loader,/group\.length===1&&group\[0\]\.reconciliation_status==='matched'/);
 assert.match(loader,/sectorById\.has\(row\.canonical_mine_sector_id\)/);
 assert.doesNotMatch(loader,/\.(?:insert|update|upsert|delete|rpc)\(/);
 assert.match(route,/access\.user\?\.id===context\.userId&&access\.organizationId===context\.organizationId/);
 assert.match(route,/readMiningRestrictions\(context,matrix\.access/);
});
test('forecast consumes a single extraction scenario, not transport-day prorating',()=>{
 const panel=read('components/production/production-forecast-panel.tsx');
 const api=read('app/api/produccion/inteligencia/route.ts');
 assert.match(panel,/const projectedTons=mine\.projection\.amount/);
 assert.doesNotMatch(panel,/mine\.actualTons\s*\/\s*productionData\.sourceCoverage/);
 assert.doesNotMatch(api,/expectedTonsToCutoff\s*\+=/);
});
