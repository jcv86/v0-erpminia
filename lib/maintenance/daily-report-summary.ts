import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { collectReportedEquipmentExceptions, projectReportedEquipmentExceptions } from './reported-equipment-exceptions.mjs';
import type { ReportedEquipmentCandidate, ReportedEquipmentExceptionSummary } from './reported-equipment-exceptions.mjs';
import { loadDailyEquipmentRecovery } from './daily-equipment-recovery';
import type { DailyEquipmentRecovery } from './daily-equipment-recovery';
import { projectDailyRecoveryFocus } from './daily-recovery-focus.mjs';
import type { DailyRecoveryFocus } from './daily-recovery-focus.mjs';
import { loadRecoveryHistory } from './load-recovery-history';
import type { RecoveryHistory } from './recovery-followup.mjs';

export type DailyReportSummary = {
  state:'available'|'unavailable';
  reports:number|null;observations:number|null;linked:number|null;
  exceptions:ReportedEquipmentExceptionSummary|null;
  recoveryByAsset?:Record<string,DailyEquipmentRecovery>;
  recoveryFocus?:DailyRecoveryFocus;
  recoveryHistory?:RecoveryHistory;
  mines:Array<{mine:string;reports:number;observations:number;linked:number}>;
};
const unavailable:DailyReportSummary={state:'unavailable',reports:null,observations:null,linked:null,mines:[],exceptions:null};

// Existing maintenance source versions, not a new master or approved availability.
export async function loadDailyReportSummary(context:OrganizationSuccessContext,day:string,site:string|null):Promise<DailyReportSummary>{
  try{
    let query=context.supabase.from('maintenance_reported_availability_sources')
      .select('id,mine,source_manifest_id',{count:'exact'})
      .eq('organization_id',context.organizationId).eq('reported_date',day)
      .not('source_manifest_id','is',null)
      .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)');
    if(site)query=query.eq('mine',site);
    const sources=await query.order('id').limit(100).abortSignal(AbortSignal.timeout(3000));
    if(sources.error||!sources.data||sources.count!==sources.data.length)return unavailable;
    const bySource=new Map(sources.data.map(row=>[row.id,row.mine as string]));
    const manifests=[...new Set(sources.data.map(row=>row.source_manifest_id).filter(Boolean))] as string[];
    if(manifests.length){
      const verified=await context.supabase.from('motil_email_source_manifest')
        .select('id',{count:'exact'}).eq('organization_id',context.organizationId)
        .eq('download_state','downloaded').in('id',manifests).limit(100).abortSignal(AbortSignal.timeout(3000));
      if(verified.error||verified.count!==manifests.length||verified.data?.length!==manifests.length)return unavailable;
    }
    const mines=new Map<string,{mine:string;reports:number;observations:number;linked:number}>();
    for(const mine of bySource.values()){
      const value=mines.get(mine)||{mine,reports:0,observations:0,linked:0};
      value.reports++;mines.set(mine,value);
    }
    let candidates:ReportedEquipmentCandidate[]=[];
    if(bySource.size){
      const result=await context.supabase.from('maintenance_reported_availability_rows')
        .select('id,source_id,canonical_asset_id,reconciliation_status,validation_status,normalized_state',{count:'exact'})
        .eq('organization_id',context.organizationId).eq('evidence_role','reported')
        .in('source_id',[...bySource.keys()]).order('id').limit(1000).abortSignal(AbortSignal.timeout(3000));
      if(result.error||!result.data||result.count!==result.data.length)return unavailable;
      candidates=collectReportedEquipmentExceptions(result.data,bySource,site);
      for(const row of result.data){
        const mine=bySource.get(row.source_id);
        const value=mine?mines.get(mine):undefined;
        if(!value)return unavailable;
        value.observations++;
        if(row.canonical_asset_id&&row.reconciliation_status==='matched'&&row.validation_status!=='rejected')value.linked++;
      }
    }
    // Keep the source-backed count even if individual asset details cannot be resolved.
    // Bounded lookup of only the equipment that has a reported exception.
    let exceptions=projectReportedEquipmentExceptions(candidates,[],context.organizationId,site);
    if(candidates.length){
      try{
        const detailIds=candidates.slice(0,60).map(item=>item.assetId);
        const master=await context.supabase.from('canonical_assets_current')
          .select('id,organization_id,name,location,is_active').eq('organization_id',context.organizationId)
          .eq('is_active',true).in('id',detailIds).limit(60).abortSignal(AbortSignal.timeout(3000));
        if(!master.error&&master.data)exceptions=projectReportedEquipmentExceptions(candidates,master.data,context.organizationId,site);
      }catch{/* The reported count remains valid without the optional detail. */}
    }
    // Enrich only equipment already allowed by the report and master scope.
    const [recoveryByAsset,recoveryHistory]=await Promise.all([
      loadDailyEquipmentRecovery(context,exceptions.entries.map(item=>item.assetId),site),
      loadRecoveryHistory(context,day,site),
    ]);
    const items=[...mines.values()].sort((a,b)=>a.mine.localeCompare(b.mine,'es'));
    const summary:DailyReportSummary={state:'available',reports:bySource.size,
      observations:items.reduce((n,v)=>n+v.observations,0),linked:items.reduce((n,v)=>n+v.linked,0),mines:items,exceptions,recoveryByAsset,recoveryHistory};
    return {...summary,recoveryFocus:projectDailyRecoveryFocus(day,summary)};
  }catch{return unavailable;}
}
