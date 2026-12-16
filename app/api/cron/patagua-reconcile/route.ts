export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { greenDb, greenInstance, GREEN_NO_STORE } from '@/lib/messages/greenapi';
import { publicHistoryState } from '@/lib/messages/greenapi-history-sync';
import { isExcludedMotilWhatsappGroup } from '@/lib/messages/greenapi-group-scope';
import { minasMailConfig, runMinasMailIntake } from '@/lib/production/minas-mail-intake';
import { runDailyMaintenanceMailStage } from '@/lib/maintenance/daily-maintenance-mail-stage';

// One 15-minute mail/reconciliation job. The existing 15-minute WhatsApp history
// worker owns provider recovery; reuse its persisted checkpoints here.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24 || request.headers.get('authorization') !== 'Bearer ' + secret)
    return NextResponse.json({ error: 'No autorizado' }, { status: 401, headers: GREEN_NO_STORE });
  if (process.env.VERCEL_ENV !== 'production')
    return NextResponse.json({ error: 'disabled_nonproduction' }, { status: 403, headers: GREEN_NO_STORE });

  const db = greenDb();
  const config = minasMailConfig();
  const intake = await runMinasMailIntake(db);
  const maintenance = await runDailyMaintenanceMailStage(db, config?.org ?? null);
  if (!config) {
    console.error('[patagua-reconcile] mail configuration unavailable', {status:intake.status});
    return NextResponse.json({ok:false,minas_mail_intake:intake,maintenance,error:'mail_not_configured'},
      {status:503,headers:GREEN_NO_STORE});
  }

  const org=config.org;
  const signal=AbortSignal.timeout(8000);
  const [email,groups,attachments,cross]=await Promise.all([
    db.from('motil_email_source_manifest').select('email_sent_at')
      .eq('organization_id',org).order('email_sent_at',{ascending:false}).limit(1).abortSignal(signal),
    db.from('motil_whatsapp_groups').select('id,chat_id,history_checked_at,history_sync_state')
      .eq('organization_id',org).eq('instance_id',greenInstance()).eq('enabled',true)
      .limit(50).abortSignal(signal),
    db.from('motil_whatsapp_attachments').select('id',{count:'exact',head:true})
      .eq('organization_id',org).in('download_status',['unavailable','unsupported']).abortSignal(signal),
    db.rpc('motil_whatsapp_excel_report_links_v1',
      {p_organization_id:org},{count:'exact',head:true}).abortSignal(signal),
  ]);
  const now=Date.now();
  const ageHours = (date: string | null) => date ? Math.round((now - Date.parse(date)) / 3600000 * 10) / 10 : null;
  const active=(groups.data??[]).filter(group=>!isExcludedMotilWhatsappGroup(group.chat_id));
  let verified=0,gaps=0;
  for(const group of active){
    const state=publicHistoryState(group.history_sync_state);
    const age=now-Date.parse(group.history_checked_at??'');
    if(state?.coverage==='gap_possible')gaps++;
    if(state?.coverage==='overlap'&&Number.isFinite(age)&&age>=0&&age<=30*60_000)verified++;
  }
  const whatsappStatus=groups.error||!active.length||active.length>=50?'unverified':
    gaps>0?'gap_possible':verified===active.length?'fresh':'stale_or_unverified';
  const linkCount=!cross.error&&typeof cross.count==='number'?cross.count:null;
  const crossStatus=linkCount===null?'unavailable':linkCount>0?'review_required':'checked';
  const latestEmail=email.data?.[0]?.email_sent_at??null;
  const mailChecked=(intake.status==='checked'||intake.status==='review_required')&&maintenance.status==='checked';
  const sourceQueriesOk=!email.error&&!groups.error&&!attachments.error&&linkCount!==null;
  const ok=mailChecked&&whatsappStatus==='fresh'&&sourceQueriesOk;
  const progressing=(intake.status==='backlog'||maintenance.status==='backlog')&&
    maintenance.status!=='partial'&&whatsappStatus==='fresh'&&sourceQueriesOk;
  const result={
    ok,mode:'periodic_reconciliation',checked_at:new Date(now).toISOString(),
    email:{latest_source_at:latestEmail,lag_hours:ageHours(latestEmail),status:email.error?'source_unavailable':intake.status},
    minas_mail_intake:intake,maintenance,
    whatsapp:{status:whatsappStatus,groups:active.length,verified_groups:verified,coverage_gaps:gaps},
    attachments:{unavailable_or_unsupported:attachments.error?null:attachments.count??null},
    cross_source:{status:crossStatus,report_message_links:linkCount,window_days:30,changes_canonical_state:false},
    note:'Reuses WhatsApp checkpoints and compares exact Excel/WhatsApp evidence links; it does not promote canonical operational records.',
  };
  console.info('[patagua-reconcile] periodic result',{
    status:ok?'checked':progressing?'backlog':'degraded',
    mail:intake.status,discovered:intake.discovered,accounted:intake.accounted,remaining:intake.remaining,errors:intake.errors,
    maintenance:maintenance.status,staged:maintenance.staged,whatsapp:whatsappStatus,
    groups:active.length,verified,gaps,cross_source:crossStatus,report_message_links:linkCount,
    cross_error:cross.error?.code??null,
  });
  return NextResponse.json(result,{status:ok?200:progressing?202:503,headers:GREEN_NO_STORE});
}
