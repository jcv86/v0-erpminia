export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { projectWhatsappActivity, groupPermittedForMode, validSourceMode } from
  '@/lib/messages/whatsapp-operational-projection.mjs';
import type {WhatsappActivityMode} from '@/lib/messages/whatsapp-operational-projection.mjs';
import {readPlantReportReview} from '@/lib/production/read-plant-report-review';
import {chileDate} from '@/lib/production/plant-report-review.mjs';
import {requireAdmin} from '@/lib/api/guard';
import {resolveWorkshopHeadScope} from '@/lib/maintenance/workshop-site-scope';
import {loadDailyReportSummary} from '@/lib/maintenance/daily-report-summary';

const noStore={ 'Cache-Control':'private, no-store' };

export async function GET(request:NextRequest){
  const rawMode=request.nextUrl.searchParams.get('mode')||'overview';
  if(!validSourceMode(rawMode)) return NextResponse.json({error:'Área inválida'},
    {status:400,headers:noStore});
  const mode:WhatsappActivityMode=rawMode;
  const documentReview=request.nextUrl.searchParams.get('review')==='documents';
  const reviewScope=request.nextUrl.searchParams.get('scope')||'plant';
  const month=request.nextUrl.searchParams.get('month')||chileDate(new Date().toISOString())?.slice(0,7)||'';
  if(documentReview&&(mode!=='plant'||!['plant','chemistry'].includes(reviewScope)||!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)))return NextResponse.json({error:'Período o ámbito inválido'},{status:400,headers:noStore});
  const moduleKey=mode==='drilling'
    ? MODULE_KEYS.PROD_SONDAJE_PRODUCCION
    : mode==='maintenance'
      ? MODULE_KEYS.MANT_OPERACIONES
      : MODULE_KEYS.PROD_OPERACIONES;
  const auth=await requireModuleAccess(request,moduleKey);
  if(!auth.authorized)return auth.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(documentReview&&(auth.organizationId!==ctx.organizationId||auth.user.id!==ctx.userId))return NextResponse.json({error:'Organización no verificable'},{status:403,headers:noStore});
  if(documentReview&&reviewScope==='chemistry'){
    const chemistry=await requireModuleAccess(request,MODULE_KEYS.PROD_QUIMICA);
    if(!chemistry.authorized)return chemistry.response;
    if(chemistry.organizationId!==ctx.organizationId||chemistry.user.id!==ctx.userId)return NextResponse.json({error:'Organización no verificable'},{status:403,headers:noStore});
  }
  if(auth.organizationId!==ctx.organizationId||auth.user.id!==ctx.userId)return NextResponse.json({error:'No autorizado'},{status:403,headers:noStore});
  const db=ctx.supabase;
  const day=chileDate(new Date().toISOString())||'';
  const detail=!documentReview&&request.nextUrl.searchParams.get('view')==='evidence';
  const admin=documentReview?null:await requireAdmin(request);
  const canViewEvidence=Boolean(admin?.authorized&&admin.organizationId===ctx.organizationId&&admin.user?.id===ctx.userId);
  if(detail&&!canViewEvidence)return NextResponse.json({error:'Respaldo reservado a administración autorizada'},{status:403,headers:noStore});
  let site:string|null=null;
  if(mode==='maintenance'){
    try{
      const scope=await resolveWorkshopHeadScope(ctx);
      if(scope.isWorkshopHead){
        if(!scope.personId)return NextResponse.json({error:'Faena no verificable'},{status:403,headers:noStore});
        site=scope.site;
      }
    }catch{return NextResponse.json({error:'No se pudo verificar el acceso por faena'},{status:503,headers:noStore});}
  }
  // Mixed-group messages cannot reliably be assigned to a specific mine.
  // Scoped workshop heads receive only their own daily maintenance reports.
  if(site){
    const mailSummary=await loadDailyReportSummary(ctx,day,site);
    return NextResponse.json({...projectWhatsappActivity({mode,summaryDate:day}),
      mailSummary,scopeLimited:true,canViewEvidence:false},{headers:noStore});
  }
  const mailSummaryPromise=mode==='maintenance'?loadDailyReportSummary(ctx,day,null):Promise.resolve(null);

  const {data:groups,error:groupError}=await db.from('motil_whatsapp_groups')
    .select('id,display_name,chat_id,enabled')
    .eq('organization_id',ctx.organizationId).eq('enabled',true).limit(51);
  if(groupError||!groups||groups.length>50) return NextResponse.json({
    error:'No se pudieron comprobar las fuentes autorizadas'},
    {status:503,headers:noStore});
  const selected=groups.filter(g=>groupPermittedForMode(g,mode));
  if(documentReview){
    try{
      const review=await readPlantReportReview(ctx,selected.map(g=>g.id),month,reviewScope==='chemistry'?'chemistry':'plant');
      return NextResponse.json(review,{headers:noStore});
    }catch(error){
      console.error('[plant-document-review]',error instanceof Error?error.message:'source_unavailable');
      return NextResponse.json({error:'No se pudo comprobar la cobertura de los reportes de Planta. No se publican cifras parciales.'},{status:503,headers:noStore});
    }
  }
  if(!selected.length) return NextResponse.json({...projectWhatsappActivity({mode,summaryDate:day}),
    mailSummary:await mailSummaryPromise,canViewEvidence,sourceLimitReached:false},{headers:noStore});
  const ids=selected.map(g=>g.id);
  // Bounded, tenant-scoped source reads. No OCR, binary or sensitive sender ID
  // crosses the API response. These messages are reported updates, not KPI.
  const [messagesResult,attachmentsResult]=await Promise.all([
    db.from('motil_whatsapp_messages')
      .select('id,group_id,sender_chat_id,body,message_type,occurred_at,received_at')
      .eq('organization_id',ctx.organizationId).in('group_id',ids)
      .order('occurred_at',{ascending:false}).limit(240),
    detail?db.from('motil_whatsapp_attachments')
      .select('id,message_id,group_id,mime_type,download_status')
      .eq('organization_id',ctx.organizationId).in('group_id',ids)
      .eq('download_status','stored')
      .order('created_at',{ascending:false}).limit(220):Promise.resolve({data:[],error:null}),
  ]);
  if(messagesResult.error||attachmentsResult.error) return NextResponse.json({
    error:'No se pudieron cargar las novedades de WhatsApp'},
    {status:503,headers:noStore});

  // Revalidate the allowlist after the source reads to prevent a deactivated
  // group from appearing in a recently cached query result.
  const {data:currentGroups,error:currentError}=await db.from('motil_whatsapp_groups')
    .select('id,display_name,chat_id,enabled')
    .eq('organization_id',ctx.organizationId).in('id',ids).limit(51);
  if(currentError||!currentGroups)return NextResponse.json({
    error:'No se pudo verificar la vigencia de los grupos'},
    {status:503,headers:noStore});
  const liveGroups=currentGroups.filter(g=>groupPermittedForMode(g,mode));
  const projected=projectWhatsappActivity({
    groups:liveGroups,messages:messagesResult.data||[],
    attachments:attachmentsResult.data||[],mode,limit:18,summaryDate:day,
  });
  // Default response contains derived counts and fixed category labels only.
  // Raw text, group names and original media identifiers never reach ordinary panels.
  return NextResponse.json({...projected,
    updates:detail?projected.updates:[],unassignedVideos:detail?projected.unassignedVideos:[],
    mailSummary:await mailSummaryPromise,canViewEvidence,sourceLimitReached:
    (messagesResult.data?.length||0)>=240},
    {headers:noStore});
}
