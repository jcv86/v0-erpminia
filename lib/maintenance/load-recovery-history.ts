import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { projectReportedEquipmentExceptions } from './reported-equipment-exceptions.mjs';
import { projectRecentRecovery, shiftRecoveryDay, RECOVERY_LOOKBACK_DAYS } from './recovery-followup.mjs';
import type { RecoveryHistory, RecoveryObservation } from './recovery-followup.mjs';

type Source={id:string;mine:string;reported_date:string;status:string;is_current:boolean;source_manifest_id:string};
type Row={id:string;source_id:string;canonical_asset_id:string;normalized_state:string|null;availability_classification:string|null;reconciliation_status:string|null;validation_status:string|null;location_review:string|null};
export async function loadRecoveryHistory(context:OrganizationSuccessContext,day:string,site:string|null):Promise<RecoveryHistory>{
  const windowStart=shiftRecoveryDay(day,1-RECOVERY_LOOKBACK_DAYS);
  const empty=(state:RecoveryHistory['state']):RecoveryHistory=>({state,windowStart,date:day,entries:[],hiddenCount:null});
  if(!windowStart)return empty('unavailable');
  if(!context.role||context.role==='tecnico')return empty('restricted');
  const org=context.organizationId;
  try{
    let query=context.supabase.from('maintenance_reported_availability_sources')
      .select('id,mine,reported_date,status,is_current,source_manifest_id',{count:'exact'})
      .eq('organization_id',org).gte('reported_date',windowStart).lte('reported_date',day)
      .not('source_manifest_id','is',null).or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)');
    if(site)query=query.eq('mine',site);
    const sources=await query.order('id').limit(100).abortSignal(AbortSignal.timeout(3000)).overrideTypes<Source[],{merge:false}>();
    if(sources.error||!sources.data||sources.count!==sources.data.length)return empty('unavailable');
    if(!sources.data.length)return empty('no_reports');
    if(sources.data.some(row=>!row.source_manifest_id||!row.mine||(site&&row.mine!==site)))return empty('unavailable');
    const bySource=new Map(sources.data.map(row=>[row.id,row]));
    if(bySource.size!==sources.data.length)return empty('unavailable');
    const manifests=[...new Set(sources.data.map(row=>row.source_manifest_id))];
    const [verified,rows]=await Promise.all([
      context.supabase.from('motil_email_source_manifest').select('id',{count:'exact'}).eq('organization_id',org)
        .eq('download_state','downloaded').in('id',manifests).limit(100).abortSignal(AbortSignal.timeout(3000)),
      context.supabase.from('maintenance_reported_availability_rows')
        .select('id,source_id,canonical_asset_id,normalized_state,availability_classification,reconciliation_status,validation_status,location_review:source_payload->>location_review_required',{count:'exact'})
        .eq('organization_id',org).eq('evidence_role','reported').not('canonical_asset_id','is',null).in('source_id',[...bySource.keys()])
        .order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<Row[],{merge:false}>(),
    ]);
    if(verified.error||verified.count!==manifests.length||verified.data?.length!==manifests.length||
      rows.error||!rows.data||rows.count!==rows.data.length||new Set(rows.data.map(row=>row.id)).size!==rows.data.length)return empty('unavailable');
    const versions=new Map<string,number>();
    for(const source of sources.data){
      const key=source.reported_date+'|'+source.mine;
      versions.set(key,(versions.get(key)||0)+1);
    }
    const signals:RecoveryObservation[]=[];
    for(const row of rows.data){
      const source=bySource.get(row.source_id);
      if(!source)return empty('unavailable');
      if(row.validation_status==='rejected')continue;
      const matched=row.reconciliation_status==='matched';
      signals.push({assetId:row.canonical_asset_id,date:source.reported_date,mine:source.mine,state:row.normalized_state,matched,
        confirmed:matched&&source.status==='official_source'&&source.is_current&&row.validation_status==='valid'&&
          row.availability_classification==='available'&&row.normalized_state==='available'&&row.location_review!=='true'&&
          versions.get(source.reported_date+'|'+source.mine)===1});
    }
    const recent=projectRecentRecovery(day,signals);
    if(!recent.length)return {...empty('available'),hiddenCount:0};
    const ids=recent.slice(0,60).map(row=>row.assetId);
    const master=await context.supabase.from('canonical_assets_current').select('id,organization_id,name,location,is_active')
      .eq('organization_id',org).eq('is_active',true).in('id',ids).limit(60).abortSignal(AbortSignal.timeout(3000));
    if(master.error||!master.data)return empty('unavailable');
    const allowed=projectReportedEquipmentExceptions(recent.map(row=>({assetId:row.assetId,mine:row.mine,conflict:row.state==='conflict_or_unknown'})),master.data,org,site);
    const names=new Map(allowed.entries.map(row=>[row.assetId,row.name]));
    return {...empty('available'),hiddenCount:recent.length-allowed.entries.length,
      entries:recent.flatMap(row=>{const name=names.get(row.assetId);return name?[{...row,name}]:[];})};
  }catch{return empty('unavailable');}
}
