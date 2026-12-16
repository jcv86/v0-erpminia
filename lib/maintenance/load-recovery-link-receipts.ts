import 'server-only';
import {createHash} from 'node:crypto';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {findRecoveryLinkReceipt} from './recovery-link.mjs';
import type {LinkEvent,LinkReceiptRow} from './recovery-link.mjs';

export type OrderScopeRow={id:string;canonical_asset_id:string|null;title:string|null;description:string|null;work_type:string|null;status:string|null};
export type SourceScopeRow={id:string;canonical_asset_id:string|null;detail:string|null;raw_status:string|null;source_sheet:string|null;source_row:number|null;row_hash:string|null;normalized_state:string|null;reconciliation_status:string|null;validation_status:string|null};
export const sourceScopeColumns='id,canonical_asset_id,detail,raw_status,source_sheet,source_row,row_hash,normalized_state,reconciliation_status,validation_status';
export function orderScope(row:OrderScopeRow):string{
  return createHash('sha256').update(JSON.stringify([row.title,row.description,row.work_type])).digest('hex');
}
export function sourceScope(row:SourceScopeRow):string|null{
  if(!row.row_hash||row.normalized_state!=='unavailable'||row.reconciliation_status!=='matched'||row.validation_status==='rejected')return null;
  return createHash('sha256').update(JSON.stringify([row.id,row.row_hash,row.raw_status,row.detail,row.source_sheet,row.source_row])).digest('hex');
}
export const eligibleOrder=(row:OrderScopeRow)=>Boolean(row.status&&row.title&&!['cancelled','canceled'].includes(row.status)&&!/(^|\s)(demo|uat)(\s|$)/i.test(row.title+' '+(row.description||'')));
export async function loadVerifiedRecoveryLinks(context:OrganizationSuccessContext,rows:LinkReceiptRow[]):Promise<Map<string,LinkEvent>|null>{
  const ids=[...new Set(rows.map(row=>row.id))];
  if(!ids.length)return new Map();
  if(ids.length!==rows.length||ids.length>500)return null;
  const orderIds=[...new Set(rows.flatMap(row=>row.recovery_work_order_id?[row.recovery_work_order_id]:[]))];
  const sourceIds=[...new Set(rows.map(row=>row.recovery_source_row_id))];
  try{
    const org=context.organizationId;
    const [result,orders,sources]=await Promise.all([
      context.supabase.from('motil_operational_commitment_events')
        .select('commitment_id,created_at,actor_profile_id,previous_status,status,resolution_note,recovery_after',{count:'exact'})
        .eq('organization_id',org).in('commitment_id',ids).ilike('resolution_note','%[RECOVERY_%')
        .order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<LinkEvent[],{merge:false}>(),
      orderIds.length?context.supabase.from('maintenance_work_orders').select('id,canonical_asset_id,title,description,work_type,status',{count:'exact'})
        .eq('organization_id',org).in('id',orderIds).not('created_by','is',null).limit(500)
        .abortSignal(AbortSignal.timeout(3000)).overrideTypes<OrderScopeRow[],{merge:false}>():Promise.resolve({data:[],count:0,error:null}),
      context.supabase.from('maintenance_reported_availability_rows').select(sourceScopeColumns,{count:'exact'})
        .eq('organization_id',org).eq('evidence_role','reported').in('id',sourceIds).limit(500)
        .abortSignal(AbortSignal.timeout(3000)).overrideTypes<SourceScopeRow[],{merge:false}>(),
    ]);
    if(result.error||!result.data||result.count!==result.data.length||result.data.some(event=>!ids.includes(event.commitment_id))||
        orders.error||!orders.data||orders.count!==orders.data.length||orders.data.some(order=>!orderIds.includes(order.id))||
        sources.error||!sources.data||sources.count!==sources.data.length||sources.data.some(source=>!sourceIds.includes(source.id)))return null;
    const byId=new Map(orders.data.map(order=>[order.id,order]));
    const bySource=new Map(sources.data.map(source=>[source.id,source]));
    if(byId.size!==orders.data.length||bySource.size!==sources.data.length)return null;
    const verified=new Map<string,LinkEvent>();
    for(const row of rows){
      const order=byId.get(row.recovery_work_order_id||'');
      const source=bySource.get(row.recovery_source_row_id);
      if(!order||!eligibleOrder(order)||order.canonical_asset_id!==row.recovery_asset_id||
        !source||source.canonical_asset_id!==row.recovery_asset_id)continue;
      const receipt=findRecoveryLinkReceipt(row,result.data,orderScope(order),sourceScope(source));
      if(receipt)verified.set(row.id,receipt);
    }
    return verified;
  }catch{return null;}
}
