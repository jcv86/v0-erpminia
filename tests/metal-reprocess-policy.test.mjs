import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reprocessDigest,verifyReprocessManifest,isBaselineMatch,reprocessProgress,compareExtractions,REPROCESS_ORG,REPROCESS_LOCK_GRACE_MS,isRecoveryHeader,reprocessBaselineDigest,verifyRecoveredManifest} from '../lib/production/metal-reprocess-policy.mjs';
const entry={id:'00000000-0000-0000-0000-000000000001',message_id:1,sha256:'a'.repeat(64),size_bytes:100,scan_schema_version:1,scanned_at:'2026-12-01T00:00:00Z',sent_date:'2026-11-30'};
const b={...entry,id:'00000000-0000-0000-0000-000000000002',message_id:2};
test('manifest fingerprint is independent of ordering; unknown scope and cohort fail closed',()=>{
 assert.equal(reprocessDigest([entry,b]),reprocessDigest([b,entry]));
 assert.throws(()=>verifyReprocessManifest({attachments:[entry]},REPROCESS_ORG));
 assert.throws(()=>verifyReprocessManifest({},'another-tenant'));
});
test('exact identity and historical version must agree before inference',()=>{
 const row={...entry,organization_id:REPROCESS_ORG,group_id:'group',scan_model:'gpt-4o',download_status:'stored',scan_status:'review_ready',mime_type:'image/jpeg',extraction_json:{tables:[]},storage_path:REPROCESS_ORG+'/group/photo.jpg'};
 assert.equal(isBaselineMatch(row,entry,REPROCESS_ORG,'group'),true);
 for(const patch of [{sha256:'b'.repeat(64)},{scan_schema_version:2},{scanned_at:'2026-12-02T00:00:00Z'},{organization_id:'other'},{group_id:'other'},{storage_path:'other/group/a.jpg'}])assert.equal(isBaselineMatch({...row,...patch},entry,REPROCESS_ORG,'group'),false);
});
test('completed files are never repeated, in-flight attempts block and unknown receipts fail closed',()=>{
 assert.equal(reprocessProgress([entry,b],[],[]).next.id,entry.id);
 assert.equal(reprocessProgress([entry,b],[entry.id],[entry.id]).next.id,b.id);
 assert.equal(reprocessProgress([entry,b],[],[entry.id]).next,null);
 assert.equal(reprocessProgress([entry,b],[],[entry.id]).blocked,true);
 assert.throws(()=>reprocessProgress([entry,b],[entry.id],[]));
 assert.throws(()=>reprocessProgress([entry,b],[],['unknown']));
});
test('stale locks isolate only that original, keep receipts, and never retry attempted files',()=>{
 const now=Date.parse('2026-12-11T01:30:00Z');
 const c={...entry,id:'00000000-0000-0000-0000-000000000003',message_id:3};
 const when=new Date(now-REPROCESS_LOCK_GRACE_MS).toISOString();
 const state=reprocessProgress([entry,b,c],[entry.id],[entry.id,b.id],{[b.id]:when},now);
 assert.equal(state.completed,1);assert.equal(state.pendingCount,1);assert.deepEqual(state.quarantinedIds,[b.id]);assert.equal(state.blocked,false);assert.equal(state.next.id,c.id);
 const final=reprocessProgress([entry,b,c],[entry.id,c.id],[entry.id,b.id,c.id],{[b.id]:when},now);
 assert.equal(final.completed,2);assert.equal(final.pendingCount,0);assert.deepEqual(final.quarantinedIds,[b.id]);assert.equal(final.next,null);
 const late=reprocessProgress([entry,b,c],[entry.id,b.id,c.id],[entry.id,b.id,c.id],{[b.id]:when},now);
 assert.equal(late.completed,3);assert.deepEqual(late.quarantinedIds,[]);
});
test('fresh, future or undated locks still prevent concurrent paid requests',()=>{
 const now=Date.parse('2026-12-11T01:30:00Z');
 for(const timestamp of ['', 'invalid',new Date(now+1000).toISOString(),new Date(now-REPROCESS_LOCK_GRACE_MS+1).toISOString()]){
   const s=reprocessProgress([entry,b],[],[entry.id],{[entry.id]:timestamp},now);
   assert.equal(s.blocked,true);assert.equal(s.next,null);assert.equal(s.pendingCount,1);assert.deepEqual(s.quarantinedIds,[]);
 }
});
test('historical cohort recovery recognizes the approved header variants but not near-matches',()=>{
 assert.equal(isRecoveryHeader(['FECHA','DIA','Tratado [TMS]','Ley Cabeza [%]']),true);
 assert.equal(isRecoveryHeader(['Mina','N° Sacos','Nombre','Día','Ley Cu Total','Ley Cu Soluble','Observaciones']),true);
 assert.equal(isRecoveryHeader(['Mina','Nº Sacos','Nombre','Día','Ley Cu* Total','Ley Cu Soluble','Observaciones']),true);
 assert.equal(isRecoveryHeader(['Mina','N° Sacos','Nombre','Día','Ley Cu° Total','Ley Cu° Soluble','Observaciones']),false);
 assert.equal(isRecoveryHeader(['Mina','N° Sacos','Nombre','Día','Ley Cu','Ley Sol','Observaciones']),false);
 assert.equal(isRecoveryHeader(null),false);
});
test('complete baseline fingerprint covers metadata as well as immutable source identity',()=>{
 const digest=reprocessBaselineDigest([entry,b]);
 assert.equal(reprocessBaselineDigest([b,entry]),digest);
 for(const patch of [{size_bytes:101},{scan_schema_version:2},{scanned_at:'2026-12-02T00:00:00Z'},{sent_date:'2026-11-29'},{message_id:3},{sha256:'c'.repeat(64)}]){
  assert.notEqual(reprocessBaselineDigest([{...entry,...patch},b]),digest);
 }
 assert.throws(()=>verifyRecoveredManifest({},REPROCESS_ORG));
});
test('recovery remains an admin-only metadata read and the user does not upload the manifest again',()=>{
 const route=readFileSync(new URL('../app/api/admin/whatsapp/metal-reprocess/route.ts',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../lib/production/metal-reprocess.ts',import.meta.url),'utf8');
 const panel=readFileSync(new URL('../components/whatsapp/metal-reprocess-panel.tsx',import.meta.url),'utf8');
 assert.ok(route.indexOf('auth.organizationId!==REPROCESS_ORG')<route.indexOf("body?.action==='manifest'"));
 assert.match(worker,/verifyRecoveredManifest\(manifest,org\)/);
 assert.match(worker,/headers0:extraction_json->tables->0->headers/);
 const recovery=worker.slice(worker.indexOf('export async function recoverMetalManifest'),worker.indexOf('export async function runMetalReprocess'));
 assert.doesNotMatch(recovery,/\.\s*(?:upload|update|insert|delete|remove|upsert|rpc)\s*\(/);
 assert.doesNotMatch(recovery,/extractGreenApiEvidence\s*\(/);
 assert.doesNotMatch(panel,/type="file"/);
 assert.match(panel,/action:'manifest'/);
});
test('changed layout is not a cell identity match; original and new readings stay candidates',()=>{
 const before={tables:[{headers:['Fecha','Turnos','Tratado'],rows:[['2026-11-30','A','B','100'],['','B','#DIV/0!']]}]};
 const after={tables:[{headers:['Fecha','Turnos','Tratado'],rows:[['2026-11-30','A','100'],['','B',null]]}]};
 const c=compareExtractions(before,after);
 assert.equal(c.before.widthErrors,1);assert.equal(c.after.widthErrors,0);assert.equal(c.tables[0].state,'structure_changed');assert.equal(c.tables[0].differences,null);assert.equal(c.publicationAllowed,false);
 assert.deepEqual(compareExtractions(after,after).tables[0].differences,[]);
});
test('server uses admin authorization, same tenant, private append-only staging and no canonical writes',()=>{
 const route=readFileSync(new URL('../app/api/admin/whatsapp/metal-reprocess/route.ts',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../lib/production/metal-reprocess.ts',import.meta.url),'utf8');
 assert.match(route,/requireAdmin\(request\)/);
 assert.match(route,/auth\.organizationId!==REPROCESS_ORG/);
 assert.match(route,/request\.headers\.get\('origin'\)!==request\.nextUrl\.origin/);
 assert.match(worker,/data\.public/);
 assert.match(worker,/\.eq\('organization_id',org\)\.eq\('group_id',group\)/);
 assert.match(worker,/sha\(bytes\)!==entry\.sha256/);
 assert.match(worker,/upload\(lock,[\s\S]*?upsert:false/);
 assert.ok(worker.indexOf('upload(lock,')<worker.indexOf('await extractGreenApiEvidence('));
 // Exclude only the exact SHA-256 expression, not database updates.
 const hashExpression="createHash('sha256').update(data).digest('hex')";
 assert.equal(worker.split(hashExpression).length,2);
 const noHash=worker.replace(hashExpression,'HASH_OF_SOURCE_BYTES');
 const writes=/\.\s*(?:update|insert|delete|remove|upsert|rpc)\s*\(/;
 assert.doesNotMatch(noHash,writes);
 assert.equal((noHash.match(/\.upload\(/g)||[]).length,2);
 assert.equal((noHash.match(/upsert:false/g)||[]).length,2);
 // Mutation probes: a database or storage write must still be detected.
 for(const statement of ["db.from('motil_whatsapp_attachments').update({})","db.from('production_turns').insert({})","db.from('production_turns').delete()","bucket.remove([])","db.from('production_turns').upsert({})","db.rpc('promote')"])assert.match(noHash+'\n'+statement,writes);
});
