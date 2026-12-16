import { createHash } from 'node:crypto';
import type { getSupabaseServerClient } from '@/lib/supabase-server';
import { inspectDailyWorkbook, buildMasterCrosswalk, prepareReportedRows } from './reported-availability-import.mjs';
import type { MasterRow } from './reported-availability-import.mjs';

type Db=ReturnType<typeof getSupabaseServerClient>;
type Manifest={id:string;filename:string;domain:string;source_sha256:string|null;source_size_bytes:number|null;source_profile:Record<string,unknown>|null;source_cutoff_date:string|null;updated_at:string;email_sent_at:string|null};
const MAX_BYTES=4*1024*1024;
const BATCH=3;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA=/^[0-9a-f]{64}$/;
const XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type PlanningRow={import_id:string;asset_name_raw:string|null;canonical_asset_id:string|null;reconciliation_status:string};
type CanonicalRow={id:string;name:string|null;asset_code:string|null};

async function mark(db:Db,org:string,m:Manifest,state:'not_daily_report'|'review_required'|'retry',reason:string) {
  const update=db.from('motil_email_source_manifest').update({
    source_profile:{...m.source_profile,maintenance_stage_state:state,maintenance_stage_reason:reason,maintenance_stage_checked_at:new Date().toISOString()},
    updated_at:new Date().toISOString(),
  }).eq('organization_id',org).eq('id',m.id).eq('updated_at',m.updated_at);
  const r=await (m.source_sha256===null?update.is('source_sha256',null):update.eq('source_sha256',m.source_sha256)).select('id').abortSignal(AbortSignal.timeout(3000)).maybeSingle();
  if(r.error || !r.data)throw new Error('manifest_changed');
}

export async function runDailyMaintenanceMailStage(db:Db,org:string|null){
  const report={status:'not_configured',examined:0,staged:0,duplicate:0,review:0,notDaily:0,errors:0,rows:0,matched:0,remaining:null as number|null};
  if(process.env.VERCEL_ENV!=='production' || !org || !UUID.test(org))return report;
  const signal=AbortSignal.timeout(10000);
  try {
    const pending=await db.from('motil_email_source_manifest')
      .select('id,filename,domain,source_sha256,source_size_bytes,source_profile,source_cutoff_date,updated_at,email_sent_at',{count:'exact'})
      .eq('organization_id',org).gte('attachment_index',0).eq('download_state','downloaded')
      .eq('source_profile->>pipeline','patagua_gmail_v2')
      .eq('source_profile->>sender_verified','true').eq('source_profile->>original_gmail_attachment_hash_verified','true')
      .in('domain',['maintenance_daily_report','unclassified'])
      .or('mime_type.eq.'+XLSX+',filename.ilike.%.xlsx')
      .or('source_profile->>maintenance_stage_state.is.null,source_profile->>maintenance_stage_state.eq.retry')
      .order('updated_at',{ascending:true}).order('id').limit(BATCH).abortSignal(signal);
    if(pending.error || pending.count===null)throw new Error('queue_read_failed');
    report.remaining=pending.count;
    for(const item of (pending.data ?? []) as Manifest[]){
      if(signal.aborted)break;
      report.examined++;
      try {
        const hash=item.source_sha256, profile=item.source_profile;
        const path='gmail-patagua/'+org.toLowerCase()+'/attachment/'+hash+'.bin';
        if(!hash || !SHA.test(hash) || profile?.storage_path!==path || !Number.isSafeInteger(item.source_size_bytes) ||
          !item.source_size_bytes || item.source_size_bytes>MAX_BYTES){
          await mark(db,org,item,'review_required','invalid_original_or_size');report.review++;report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;
        }
        const stored=await db.storage.from('document-intake').download(path);
        if(stored.error || !stored.data)throw new Error('storage_read_failed');
        const bytes=Buffer.from(await stored.data.arrayBuffer());
        if(bytes.length!==item.source_size_bytes || createHash('sha256').update(bytes).digest('hex')!==hash ||
          bytes[0]!==0x50 || bytes[1]!==0x4b){
          await mark(db,org,item,'review_required','original_hash_or_format_conflict');report.review++;report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;
        }
        let parsed;
        try{parsed=inspectDailyWorkbook(bytes,item.filename);}
        catch{await mark(db,org,item,'review_required','workbook_structure_or_date_review');report.review++;report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;}
        if(!parsed){
          const suspected=item.domain==='maintenance_daily_report';
          await mark(db,org,item,suspected?'review_required':'not_daily_report',suspected?'daily_report_title_unrecognized':'no_daily_report_title');
          if(suspected)report.review++;else report.notDaily++;
          report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;
        }
        const date=parsed.reportedDate;
        const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
        const today=dayFormat.format(new Date());
        const sentAt=new Date(item.email_sent_at ?? '');
        const sentDay=Number.isFinite(sentAt.getTime())?dayFormat.format(sentAt):null;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || date>today || !sentDay || date>sentDay || (item.source_cutoff_date && item.source_cutoff_date!==date)){
          await mark(db,org,item,'review_required','internal_report_date_conflict');report.review++;report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;
        }
        // Use only active, previously matched rows of the existing Programa Maestro,
        // and canonical asset identity belonging to this organization.
        const planning=await db.from('planning_maintenance_source_rows')
          .select('import_id,asset_name_raw,canonical_asset_id,reconciliation_status',{count:'exact'})
          .eq('organization_id',org).eq('mine_raw',parsed.mine).eq('reconciliation_status','matched')
          .limit(500).abortSignal(signal);
        if(planning.error || planning.count!==planning.data?.length)throw new Error('master_incomplete');
        const planRows=(planning.data ?? []) as PlanningRow[];
        const importIds=[...new Set(planRows.map(r=>r.import_id))];
        const assetIds=[...new Set(planRows.map(r=>r.canonical_asset_id).filter((id):id is string=>Boolean(id)))];
        const [imports,assets]=await Promise.all([
          importIds.length?db.from('planning_maintenance_source_imports').select('id',{count:'exact'}).eq('organization_id',org).in('id',importIds).neq('status','archived').limit(500).abortSignal(signal):Promise.resolve({data:[],count:0,error:null}),
          assetIds.length?db.from('maintenance_canonical_assets_v1').select('id,name,asset_code',{count:'exact'}).eq('organization_id',org).in('id',assetIds).limit(500).abortSignal(signal):Promise.resolve({data:[],count:0,error:null}),
        ]);
        if(imports.error || assets.error || imports.count!==imports.data?.length || assets.count!==assets.data?.length)throw new Error('master_lookup_failed');
        const active=new Set((imports.data ?? []).map(r=>r.id));
        const byId=new Map<string,CanonicalRow>(((assets.data ?? []) as CanonicalRow[]).map(r=>[r.id,r]));
        const master:MasterRow[]=planRows.flatMap(r=>{
          const asset=r.canonical_asset_id?byId.get(r.canonical_asset_id):undefined;
          return active.has(r.import_id)&&asset?[{asset_name_raw:r.asset_name_raw,canonical_asset_id:r.canonical_asset_id,
            reconciliation_status:r.reconciliation_status,canonical_name:asset.name,asset_code:asset.asset_code}]:[];
        });
        const prepared=prepareReportedRows(parsed,buildMasterCrosswalk(master),hash);
        if(!prepared.length || prepared.length>300){await mark(db,org,item,'review_required','row_count_outside_limit');report.review++;report.remaining=Math.max(0,(report.remaining ?? 0)-1);continue;}
        const rows=prepared.map(({row,resolution,classification,rowHash,reviewReason})=>({
          source_sheet:row.sourceSheet,source_row:row.sourceRow,evidence_role:row.evidenceRole,raw_asset_name:row.rawAssetName,
          canonical_asset_id:resolution.canonicalAssetId,raw_status:row.rawStatus,normalized_state:row.normalizedState,
          availability_classification:classification,downtime_kind:row.downtimeKind,meter_unit:row.meterUnit,meter_value:row.meterValue,
          detail:row.detail,work_performed:row.workPerformed,part_required:row.partRequired,responsible:row.responsible,
          planning_observation:row.planningObservation,cost_center_raw:row.costCenterRaw,source_payload:row,row_hash:rowHash,
          reconciliation_status:resolution.status,reconciliation_method:resolution.method,review_reason:reviewReason,
        }));
        if(signal.aborted)break;
        const result=await db.rpc('stage_motil_daily_report_from_gmail',{
          p_organization_id:org,p_manifest_id:item.id,p_source_sha:hash,p_mine:parsed.mine,p_reported_date:date,
          p_sheet:parsed.sheetName,p_rows:rows,p_revision:item.updated_at,
        }).abortSignal(signal);
        if(result.error || !result.data)throw new Error('stage_transaction_failed');
        const receipt=result.data as {state:string;rows:number;matched:number};
        if(receipt.state==='staged'){report.staged++;report.rows+=receipt.rows;report.matched+=receipt.matched;}
        else if(receipt.state==='duplicate')report.duplicate++;
        else report.review++;
        report.remaining=Math.max(0,(report.remaining ?? 0)-1);
      }catch{
        report.errors++;
        try{await mark(db,org,item,'retry','transient_stage_failure');}catch{/* Concurrent receipt wins; do not overwrite it. */}
      }
    }
    report.status=report.errors?'partial':(report.remaining ?? 0)>0?'backlog':'checked';
    return report;
  }catch{return {...report,status:'partial',errors:report.errors+1};}
}
