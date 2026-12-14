import 'server-only';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {loadDailyReportSummary} from './daily-report-summary';
import {loadDailyEquipmentRecovery} from './daily-equipment-recovery';
import {projectSelectedRecoveryOrder} from './daily-recovery-focus.mjs';
import {orderScope,sourceScope,sourceScopeColumns,eligibleOrder} from './load-recovery-link-receipts';
import type {OrderScopeRow,SourceScopeRow} from './load-recovery-link-receipts';
import type {LinkEvidence,LinkOrder} from './recovery-link.mjs';

type CandidateRow=OrderScopeRow&{work_order_number:string|null};
type OriginalEvidence={sourceRowId:string;startedOn:string;workOrderId:string|null};
// Only authorized planners/leadership may call this helper through the recovery API.
// A revalidation reviews the immutable origin, not a different report of the same asset.
export async function loadRecoveryLinkEvidence(context:OrganizationSuccessContext,assetId:string,day:string,original?:OriginalEvidence):Promise<LinkEvidence|null>{
  try{
    const db=context.supabase,org=context.organizationId;
    const source=await db.rpc('motil_recovery_observation_v1',{p_organization_id:org,p_asset_id:assetId,p_day:original?.startedOn??day,p_state:'unavailable'});
    if(source.error||typeof source.data!=='string'||!source.data||(original&&source.data!==original.sourceRowId))return null;
    const master=await db.from('canonical_assets_current').select('id').eq('organization_id',org).eq('id',assetId).eq('is_active',true).maybeSingle();
    if(master.error||!master.data)return null;
    const recovery=original
      ? (await loadDailyEquipmentRecovery(context,[assetId],null))[assetId]
      : await (async()=>{
          const summary=await loadDailyReportSummary(context,day,null);
          const exception=summary.exceptions?.entries.filter(item=>item.assetId===assetId);
          return summary.state==='available'&&exception?.length===1&&!exception[0].conflict?summary.recoveryByAsset?.[assetId]:undefined;
        })();
    if(recovery?.state!=='available')return null;
    const active=recovery.orders.filter(order=>Boolean(order.status));
    const ids=[...new Set([...active.map(order=>order.id),...(original?.workOrderId?[original.workOrderId]:[])])];
    if(!ids.length||ids.length>60||new Set(active.map(order=>order.id)).size!==active.length)return null;
    const [observation,orders]=await Promise.all([
      db.from('maintenance_reported_availability_rows').select(sourceScopeColumns).eq('organization_id',org).eq('canonical_asset_id',assetId)
        .eq('evidence_role','reported').eq('id',source.data).maybeSingle().overrideTypes<SourceScopeRow,{merge:false}>(),
      db.from('maintenance_work_orders').select('id,canonical_asset_id,title,description,work_type,status,work_order_number',{count:'exact'})
        .eq('organization_id',org).eq('canonical_asset_id',assetId).in('id',ids).not('created_by','is',null).limit(60)
        .overrideTypes<CandidateRow[],{merge:false}>(),
    ]);
    if(observation.error||!observation.data||orders.error||!orders.data||orders.count!==orders.data.length||new Set(orders.data.map(o=>o.id)).size!==orders.data.length)return null;
    const byId=new Map(orders.data.map(order=>[order.id,order]));
    if(orders.data.some(order=>order.canonical_asset_id!==assetId||!ids.includes(order.id))||active.some(order=>!byId.has(order.id)))return null;
    const options:LinkOrder[]=active.flatMap(order=>{
      const row=byId.get(order.id);
      if(!row||row.status!==order.status||!row.title||!eligibleOrder(row))return [];
      const focus=projectSelectedRecoveryOrder(order);
      return [{id:row.id,number:order.number,title:row.title,description:row.description,scope:orderScope(row),area:focus.owner,restriction:focus.label}];
    });
    if(options.length!==active.length)return null;
    // A completed originally linked order can be reviewed; a cancelled order cannot.
    const prior=original?.workOrderId?byId.get(original.workOrderId):undefined;
    if(prior&&prior.title&&eligibleOrder(prior)&&['completed','closed'].includes(prior.status||'')&&!options.some(o=>o.id===prior.id)){
      options.push({id:prior.id,number:prior.work_order_number,title:prior.title,description:prior.description,scope:orderScope(prior),area:'Mantenimiento',restriction:'OT finalizada; comprobar intervención y retorno'});
    }
    if(!options.length)return null;
    const row=observation.data,sourceVersion=sourceScope(row);
    if(!sourceVersion||row.id!==source.data||row.canonical_asset_id!==assetId)return null;
    return {assetId,sourceRowId:row.id,sourceVersion,detail:row.detail,rawStatus:row.raw_status,sourceSheet:row.source_sheet,sourceRow:row.source_row,orders:options};
  }catch{return null;}
}
