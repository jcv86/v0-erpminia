import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync('lib/production/minas-mail-intake.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
runInNewContext(compiled, { exports, require: name => name === './extraction-statistics' ? { extractionFileLimit: 4*1024*1024 } : require(name), process, Buffer });
const { classifyMinasAttachment, pataguaSender, numberedAttachments, minasMailPath, canReuseMinasManifest, minasMailConfig, runMinasMailIntake } = exports;
const org = '00000000-0000-4000-8000-000000000001';
const hash = 'a'.repeat(64);

test('Minas mail accepts original filenames and preserves other attachment indexes', () => {
  assert.equal(classifyMinasAttachment('ESTADÍSTICAS DE PRODUCCIÓN 8 DE DICIEMBRE 2026.xlsx'),'production');
  assert.equal(classifyMinasAttachment('Nueva stock al 8 de diciembre 2026.xlsx'),'production_stock');
  assert.equal(classifyMinasAttachment('Reporte_Diario.xlsx'),null);
  assert.equal(classifyMinasAttachment('Nueva stock al 8 de diciembre 2026.xlsm'),null);
  const parts = numberedAttachments({parts:[{filename:'programa.pdf',body:{size:10}},{parts:[{filename:'stock.xlsx',body:{size:20}}]}]});
  assert.equal(parts[1].index,1);
});

test('Minas mail requires an exact domain and aligned provider authentication', () => {
  const from = {name:'From',value:'Equipo de Minas <fuente@lapatagua.cl>'};
  assert.equal(pataguaSender([from]).verified,false);
  assert.equal(pataguaSender([from,{name:'Authentication-Results',value:'mx.google.com; dkim=pass; dmarc=pass (p=reject) header.from=lapatagua.cl'}]).verified,true);
  assert.equal(pataguaSender([from,{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=lapatagua.cl.evil.test'}]).verified,false);
  assert.equal(pataguaSender([{name:'From',value:'fuente@lapatagua.cl.evil.test'}]),null);
  assert.equal(pataguaSender([from,from]),null);
});
test('Minas mail binds exact message attachment, bytes and tenant storage path', () => {
  const part = {partId:'1',filename:'stock.xlsx',body:{size:20,attachmentId:'a'}};
  const row = {filename:'stock.xlsx',source_size_bytes:20,source_sha256:hash,source_profile:{gmail_part_id:'1',gmail_attachment_id:'a'}};
  assert.equal(canReuseMinasManifest(row,part),true);
  assert.equal(canReuseMinasManifest(row,{...part,partId:'2'}),false);
  assert.equal(canReuseMinasManifest(row,{...part,body:{size:21,attachmentId:'a'}}),false);
  assert.equal(canReuseMinasManifest({...row,source_profile:{}},part),false);
  assert.equal(minasMailPath(org,hash),'gmail-minas/'+org+'/'+hash+'.xlsx');
  assert.throws(()=>minasMailPath('../other',hash),/invalid_source_identity/);
  assert.throws(()=>minasMailPath(org,'../other'),/invalid_source_identity/);
});
test('Minas mail fails closed without mailbox configuration and in nonproduction', async () => {
  assert.equal(minasMailConfig({}),null);
  const previous = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV='preview';
    const report = await runMinasMailIntake(null);
    assert.equal(report.status,'disabled_nonproduction');
  } finally { if(previous===undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV=previous; }
});
test('existing extraction endpoint revalidates prepared bytes and preserves human import guard', () => {
  const route = readFileSync('app/api/produccion/import/extraction/route.ts','utf8');
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.PROD_OPERACIONES, true\)/);
  assert.match(route,/readPreparedMinasMail\(context.supabase, context.organizationId, manifestId\)/);
  assert.match(route,/parsed.sha256 !== mail.row.source_sha256/);
  assert.match(route,/p_actor: context.userId/);
  assert.match(route,/import_production_extraction_statistics/);
  assert.match(route,/markPreparedMinasMailImported/);
});

 
test('Patagua catalog includes replies and non-production documents without shifting historical indexes',()=>{
  const {numberedPataguaParts,classifyPataguaAttachment}=exports;
  const payload={parts:[
    {partId:'0',mimeType:'text/plain',body:{attachmentId:'reply',size:12}},
    {partId:'1',filename:'Contrato.pdf',body:{attachmentId:'pdf',size:20}},
    {parts:[{partId:'2',filename:'Reporte_Diario_Mina_Peumo 11-12-2026.xlsx',body:{size:30}}]},
  ]};
  const parts=numberedPataguaParts(payload);
  assert.equal(parts.length,3);
  assert.equal(parts[0].part.filename,'Contrato.pdf');
  assert.equal(parts[1].index,1);
  assert.equal(parts[2].part.body.attachmentId,'reply');
  assert.equal(classifyPataguaAttachment(parts[1].part.filename),'maintenance_daily_report');
  assert.equal(classifyPataguaAttachment(parts[0].part.filename),'unclassified');
  assert.equal(numberedPataguaParts({mimeType:'text/plain',body:{data:'b2s',size:2}}).length,0);
});
test('Patagua catalog resumes unaccounted messages before retrying old incomplete ones',()=>{
  const {prioritizePataguaMessages}=exports;
  const plan=prioritizePataguaMessages(['new','done','retry-new','retry-old','legacy'],[
    {gmail_message_id:'done',source_profile:{mail_catalog_version:2,mail_catalog_state:'complete'},updated_at:'2026-12-11'},
    {gmail_message_id:'retry-new',source_profile:{mail_catalog_version:2,mail_catalog_state:'pending'},updated_at:'2026-12-10'},
    {gmail_message_id:'retry-old',source_profile:{mail_catalog_version:2,mail_catalog_state:'pending'},updated_at:'2026-12-09'},
    {gmail_message_id:'legacy',source_profile:{},updated_at:'2026-12-08'},
  ]);
  assert.equal(plan.complete,1);
  assert.deepEqual(Array.from(plan.queue),['new','legacy','retry-old','retry-new']);
});
test('Patagua mail discovery is broad, bounded, and separate from official promotion',()=>{
  const worker=readFileSync('lib/production/minas-mail-intake.ts','utf8');
  assert.match(worker,/CATALOG_QUERY = 'from:\(@lapatagua\.cl\) newer_than:30d -in:spam -in:trash'/);
  assert.match(worker,/attachment_index',-1/);
  assert.match(worker,/sender_authentication_unverified/);
  assert.match(worker,/message_evidence_sha256/);
  assert.match(worker,/plan\.queue\.slice\(0,CATALOG_BATCH\)/);
  assert.match(worker,/mail_catalog_state:incomplete\?'pending':'complete'/);
  const cron=readFileSync('app/api/cron/patagua-reconcile/route.ts','utf8');
  assert.match(cron,/mode:'periodic_reconciliation'/);
  assert.match(cron,/history_checked_at/);
  assert.match(cron,/motil_whatsapp_excel_report_links_v1/);
  const schedule=JSON.parse(readFileSync('vercel.json','utf8')).crons.find(row=>row.path==='/api/cron/patagua-reconcile');
  assert.equal(schedule.schedule,'0,15,30,45 * * * *');
});
