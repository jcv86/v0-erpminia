import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {groupPermittedForMode} from '@/lib/messages/whatsapp-operational-projection.mjs';
import {projectPlantReportReview,chileDate} from './plant-report-review.mjs';
import type {PlantReviewMessage,PlantReviewAttachment,PlantReviewScope} from './plant-report-review.mjs';

export async function readPlantReportReview(ctx:OrganizationSuccessContext,groupIds:string[],month:string,scope:PlantReviewScope){
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month))throw Error('invalid_review_month');
  const db=ctx.supabase;
  const begin=new Date(month+'-01T00:00:00Z');
  const end=new Date(begin);end.setUTCMonth(end.getUTCMonth()+1);
  const from=new Date(begin.getTime()-86400000).toISOString();
  const until=new Date(end.getTime()+86400000).toISOString();
  const messages:PlantReviewMessage[]=[];
  const attachments:PlantReviewAttachment[]=[];
  if(groupIds.length){
    for(let offset=0;;offset+=500){
      const result=await db.from('motil_whatsapp_messages').select('id,organization_id,group_id,occurred_at')
        .eq('organization_id',ctx.organizationId).in('group_id',groupIds).gte('occurred_at',from).lt('occurred_at',until)
        .order('id',{ascending:true}).range(offset,offset+499);
      if(result.error||!result.data)throw Error('plant_review_messages_unavailable');
      messages.push(...result.data as PlantReviewMessage[]);
      if(messages.length>2000)throw Error('plant_review_limit');
      if(result.data.length<500)break;
    }
    const ids=messages.filter(m=>chileDate(m.occurred_at)?.startsWith(month+'-')).map(m=>m.id);
    for(let offset=0;offset<ids.length;offset+=100){
      const result=await db.from('motil_whatsapp_attachments')
        .select('id,message_id,organization_id,group_id,mime_type,download_status,scan_status,sha256,storage_path,extraction_json')
        .eq('organization_id',ctx.organizationId).in('group_id',groupIds).in('message_id',ids.slice(offset,offset+100))
        .order('id',{ascending:true}).limit(501);
      if(result.error||!result.data||result.data.length>500)throw Error('plant_review_attachments_unavailable');
      attachments.push(...result.data as PlantReviewAttachment[]);
      if(attachments.length>2500)throw Error('plant_review_limit');
    }
    const groups=await db.from('motil_whatsapp_groups').select('id,display_name,chat_id,enabled')
      .eq('organization_id',ctx.organizationId).in('id',groupIds).limit(51);
    if(groups.error||!groups.data||groups.data.length>50)throw Error('plant_review_scope_unavailable');
    const current=groups.data.filter(g=>groupPermittedForMode(g,'plant')).map(g=>g.id);
    if(groupIds.some(id=>!current.includes(id)))throw Error('plant_review_scope_changed');
  }
  // Return only the candidate projection; never raw storage paths, sender IDs or unclassified photo payloads.
  const result=projectPlantReportReview({messages,attachments,organizationId:ctx.organizationId,allowedGroupIds:groupIds,month,scope});
  result.documents.sort((a,b)=>b.sentDate.localeCompare(a.sentDate)||b.messageId-a.messageId);
  return {...result,sourceAvailable:groupIds.length>0};
}
