import 'server-only';
import {createHash} from 'node:crypto';
import {greenDb} from '@/lib/messages/greenapi';
import {extractGreenApiEvidence} from '@/lib/messages/greenapi-media';
import {groupPermittedForMode} from '@/lib/messages/whatsapp-operational-projection.mjs';
import {chileDate} from '@/lib/production/plant-report-review.mjs';
import {REPROCESS_ORG,REPROCESS_PROJECT,REPROCESS_REVISION,REPROCESS_DIGEST,verifyReprocessManifest,verifyRecoveredManifest,isRecoveryHeader,isBaselineMatch,reprocessProgress,compareExtractions} from './metal-reprocess-policy.mjs';
import type {ManifestEntry} from './metal-reprocess-policy.mjs';

const SOURCE_BUCKET='motil-whatsapp-evidence';
// Existing private server-only intake bucket accepts JSON. These receipts
// are not registered as importable documents or promoted to production.
const RECEIPT_BUCKET='document-intake';
type DB=ReturnType<typeof greenDb>;
type Bucket=ReturnType<DB['storage']['from']>;
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
function fail(code:string):never {throw new Error(code);}
async function allowedGroup(db:DB,org:string) {
  if(org!==REPROCESS_ORG||new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||'https://invalid.invalid').hostname!==REPROCESS_PROJECT+'.supabase.co')fail('scope_denied');
  const {data,error}=await db.from('motil_whatsapp_groups').select('id,display_name,enabled,chat_id')
    .eq('organization_id',org).eq('enabled',true).ilike('display_name','Planta Patagua').limit(3);
  if(error||!data||data.length!==1||!groupPermittedForMode(data[0],'plant')||!UUID.test(data[0].id))fail('scope_denied');
  return data[0];
}
const prefix=(org:string,group:string)=>org+'/'+group+'/metal-reprocess/'+REPROCESS_REVISION+'/'+REPROCESS_DIGEST;
async function safeBucket(db:DB) {
  const {data,error}=await db.storage.getBucket(RECEIPT_BUCKET);
  if(error||!data||data.public||data.allowed_mime_types?.length)fail('receipt_storage_unavailable');
  return db.storage.from(RECEIPT_BUCKET);
}
async function names(bucket:Bucket,path:string) {
  const {data,error}=await bucket.list(path,{limit:63,sortBy:{column:'name',order:'asc'}});
  if(error||!data||data.length>62||data.some(x=>!x.name.endsWith('.json')||!UUID.test(x.name.slice(0,-5))))fail('receipt_inventory_conflict');
  return data.map(x=>({id:x.name.slice(0,-5),createdAt:x.created_at??''}));
}
async function source(db:DB,org:string,group:string,entry:ManifestEntry) {
  const {data,error}=await db.from('motil_whatsapp_attachments')
    .select('id,organization_id,group_id,message_id,sha256,size_bytes,storage_path,mime_type,download_status,scan_status,scan_model,scan_schema_version,scanned_at,extraction_json')
    .eq('organization_id',org).eq('group_id',group).eq('id',entry.id).maybeSingle();
  if(error||!data||!isBaselineMatch(data,entry,org,group))fail('source_baseline_changed');
  const {data:message,error:messageError}=await db.from('motil_whatsapp_messages')
    .select('id,occurred_at').eq('organization_id',org).eq('group_id',group).eq('id',entry.message_id).maybeSingle();
  if(messageError||!message||chileDate(message.occurred_at)!==entry.sent_date)fail('source_message_mismatch');
  return {row:data,occurredAt:message.occurred_at};
}
export async function recoverMetalManifest(org:string) {
  const db=greenDb(),group=await allowedGroup(db,org);
  const selected:{id:string;message_id:number;sha256:string;size_bytes:number;scanned_at:string;scan_schema_version:number}[]=[];
  // Bounded metadata/header-only reads. No source rows, images or paid
  // extraction calls; no customer identifiers are embedded in source code.
  const pageSize=500;
  let complete=false;
  for(let offset=0;offset<3000;offset+=pageSize){
    const {data,error}=await db.from('motil_whatsapp_attachments')
      .select('id,message_id,sha256,size_bytes,scanned_at,scan_schema_version,headers0:extraction_json->tables->0->headers,headers1:extraction_json->tables->1->headers')
      .eq('organization_id',org).eq('group_id',group.id)
      .eq('scan_model','gpt-4o').eq('scan_schema_version',1).eq('scan_status','review_ready').eq('download_status','stored')
      .in('mime_type',['image/jpeg','image/png','image/webp'])
      .gte('scanned_at','2026-10-17T13:13:24.854Z').lte('scanned_at','2026-12-10T01:21:51.945Z')
      .order('id',{ascending:true}).range(offset,offset+pageSize-1);
    if(error||!data)fail('manifest_recovery_conflict');
    for(const row of data){
      if(!isRecoveryHeader(row.headers0)&&!isRecoveryHeader(row.headers1))continue;
      const {id,message_id,sha256,size_bytes,scanned_at,scan_schema_version}=row;
      selected.push({id,message_id,sha256,size_bytes,scanned_at,scan_schema_version});
      if(selected.length>62)fail('manifest_recovery_conflict');
    }
    if(data.length<pageSize){complete=true;break;}
  }
  if(!complete||selected.length!==62)fail('manifest_recovery_conflict');
  const messageIds=[...new Set(selected.map(row=>row.message_id))];
  const {data:messages,error:messageError}=await db.from('motil_whatsapp_messages')
    .select('id,occurred_at').eq('organization_id',org).eq('group_id',group.id).in('id',messageIds);
  if(messageError||!messages||messages.length!==messageIds.length)fail('manifest_recovery_conflict');
  const dates=new Map<number,string|null>(messages.map(row=>[row.id,chileDate(row.occurred_at)] as const));
  const attachments=selected.map(row=>({...row,sent_date:dates.get(row.message_id)}));
  const manifest={project:REPROCESS_PROJECT,organization_id:org,group:'Planta Patagua',cohort_cutoff:'2026-12-10',extractor_revision:REPROCESS_REVISION,original_scan_model:'gpt-4o',status:'CANDIDATE_ONLY',attachments,manifest_md5:REPROCESS_DIGEST};
  const entries=verifyRecoveredManifest(manifest,org);
  if((await allowedGroup(db,org)).id!==group.id)fail('scope_denied');
  return {...manifest,attachments:entries};
}
export async function runMetalReprocess(org:string,actor:string,rawManifest:unknown,execute:boolean) {
  const entries=verifyReprocessManifest(rawManifest,org);
  const db=greenDb();
  const group=await allowedGroup(db,org);
  const bucket=await safeBucket(db),root=prefix(org,group.id);
  const [receipts,locks]=await Promise.all([names(bucket,root+'/receipts'),names(bucket,root+'/locks')]);
  const progress=reprocessProgress(entries,receipts.map(x=>x.id),locks.map(x=>x.id),Object.fromEntries(locks.map(x=>[x.id,x.createdAt])));
  const summary={total:progress.total,completed:progress.completed,completedIds:progress.completedIds,pendingCount:progress.pendingCount,quarantinedIds:progress.quarantinedIds,blocked:progress.blocked,blockedIds:progress.blockedIds,publicationAllowed:false};
  if(!execute||!progress.next)return summary;
  if(!actor||!process.env.OPENAI_API_KEY)fail('authorized_runtime_unavailable');
  const entry=progress.next;
  const {row,occurredAt}=await source(db,org,group.id,entry);
  const {data,error}=await db.storage.from(SOURCE_BUCKET).download(row.storage_path);
  if(error||!data||data.size!==entry.size_bytes||data.size>6*1024*1024)fail('source_binary_unavailable');
  const bytes=Buffer.from(await data.arrayBuffer());
  if(sha(bytes)!==entry.sha256)fail('source_hash_mismatch');
  const current=await allowedGroup(db,org);
  if(current.id!==group.id)fail('scope_denied');
  // All callers choose the same first outstanding ID. Atomic create-only
  // storage lock prevents simultaneous paid calls. An ambiguous attempt
  // remains held for review; later unclaimed originals can continue after
  // the grace period, but neither this endpoint nor cron retries the lock.
  const lock=root+'/locks/'+entry.id+'.json';
  const {error:claimError}=await bucket.upload(lock,JSON.stringify({entry,actor,startedAt:new Date().toISOString(),revision:REPROCESS_REVISION,before:row.extraction_json}),{contentType:'application/json',upsert:false,cacheControl:'0'});
  if(claimError)fail('attempt_claimed_or_unavailable');
  const output=await extractGreenApiEvidence(bytes,row.mime_type,current.display_name,true);
  const comparison=compareExtractions(row.extraction_json,output.extracted);
  const receipt={state:'review_required',publicationAllowed:false,organizationId:org,groupId:group.id,source:entry,occurredAt,actor,revision:REPROCESS_REVISION,completedAt:new Date().toISOString(),
    requestedModel:output.model,actualModel:output.actualModel,responseId:output.responseId,usage:output.usage,promptSha256:output.promptSha256,before:row.extraction_json,after:output.extracted,comparison};
  const {error:saveError}=await bucket.upload(root+'/receipts/'+entry.id+'.json',JSON.stringify(receipt),{contentType:'application/json',upsert:false,cacheControl:'0'});
  if(saveError)fail('receipt_save_failed');
  if((await allowedGroup(db,org)).id!==group.id)fail('scope_denied');
  return {...summary,completed:summary.completed+1,completedIds:[...summary.completedIds,entry.id],pendingCount:summary.pendingCount-1,last:{id:entry.id,before:comparison.before,after:comparison.after}};
}
export async function readMetalReceipt(org:string,id:string) {
  if(!UUID.test(id))fail('scope_denied');
  const db=greenDb(),group=await allowedGroup(db,org),bucket=await safeBucket(db);
  const {data:attachment,error:attachmentError}=await db.from('motil_whatsapp_attachments').select('id,sha256,message_id').eq('organization_id',org).eq('group_id',group.id).eq('id',id).maybeSingle();
  if(attachmentError||!attachment)fail('scope_denied');
  const {data,error}=await bucket.download(prefix(org,group.id)+'/receipts/'+id+'.json');
  if(error||!data||data.size>2*1024*1024)fail('receipt_unavailable');
  const receipt=JSON.parse(await data.text());
  if(receipt.organizationId!==org||receipt.groupId!==group.id||receipt.revision!==REPROCESS_REVISION||receipt.source?.id!==id||
     receipt.source?.sha256!==attachment.sha256||receipt.source?.message_id!==attachment.message_id||receipt.publicationAllowed!==false)fail('receipt_inventory_conflict');
  if((await allowedGroup(db,org)).id!==group.id)fail('scope_denied');
  return receipt;
}
