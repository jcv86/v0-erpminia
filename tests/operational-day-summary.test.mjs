import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeOperationalDay,projectWhatsappActivity} from '../lib/messages/whatsapp-operational-projection.mjs';
const row=(sourceMessageId,reportedAt,destinationId,reportedState)=>({sourceMessageId,reportedAt,destinationId,reportedState,text:'PRIVATE ORIGINAL',groupName:'PRIVATE GROUP',sourceEvidence:[{id:'PRIVATE-ID'}]});
test('daily summary respects Chile date, counts distinct reports and emits no original text or IDs',()=>{
 const value=summarizeOperationalDay([
  row(1,'2026-12-11T04:00:00Z','mine_equipment','pending'),
  row(1,'2026-12-11T04:00:00Z','mine_equipment','reported_done'),
  row(2,'2026-12-11T02:59:59Z','mine_equipment','pending'),
  row(3,'2026-12-11T12:00:00Z','PRIVATE CATEGORY','unclear'),
 ],'2026-12-11');
 assert.equal(value.reports,2);assert.equal(value.observations,3);assert.equal(value.pending,1);
 assert.equal(value.categories[0].label,'Estado de equipos');
 assert.equal(value.categories[0].reportedDone,1);
 assert.doesNotMatch(JSON.stringify(value),/PRIVATE|sourceMessageId/);
});
test('summary covers the entire authorized projection, not just the displayed sample',()=>{
 const group={id:'p',chat_id:'plant@g.us',display_name:'Planta Patagua',enabled:true};
 const messages=Array.from({length:40},(_,i)=>({id:i+1,group_id:'p',sender_chat_id:null,body:'Revisión de molino',message_type:'textMessage',occurred_at:'2026-12-11T12:00:00Z',received_at:'2026-12-11T12:00:00Z'}));
 const value=projectWhatsappActivity({groups:[group],messages,mode:'plant',limit:18,summaryDate:'2026-12-11'});
 assert.equal(value.updates.length,18);assert.equal(value.dailySummary.reports,40);assert.ok(value.hasMore);
});
test('regular endpoint suppresses originals and retains module authorization, site and identity checks',()=>{
 const api=readFileSync('app/api/produccion/whatsapp-activity/route.ts','utf8');
 const asset=readFileSync('app/api/maintenance/assets/[id]/operational-360/route.ts','utf8');
 const mail=readFileSync('lib/maintenance/daily-report-summary.ts','utf8');
 assert.match(api,/requireModuleAccess\(request,moduleKey\)/);
 assert.match(api,/admin\.organizationId===ctx\.organizationId/);
 assert.match(api,/admin\.user\?\.id===ctx\.userId/);
 assert.match(api,/if\(detail&&!canViewEvidence\)/);
 assert.match(api,/updates:detail\?projected\.updates:\[\]/);
 assert.match(api,/unassignedVideos:detail\?projected\.unassignedVideos:\[\]/);
 assert.match(api,/loadDailyReportSummary\(ctx,day,site\)/);
 assert.match(mail,/if\(site\)query=query\.eq\('mine',site\)/);
 assert.match(mail,/\.eq\('organization_id',context\.organizationId\)/);
 assert.match(mail,/\.eq\('download_state','downloaded'\)/);
 assert.match(asset,/admin\.organizationId===context\.organizationId/);
 assert.match(asset,/messageUrl:null/);
});
