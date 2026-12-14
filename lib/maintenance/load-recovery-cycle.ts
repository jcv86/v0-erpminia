import 'server-only';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {projectRecoveryDependency,measureRecoveryCycle} from './recovery-cycle.mjs';
import type {CycleOrder,CycleRead,CycleRow,RecoveryTarget,RecoveryDependency,RecoveryCycleMetrics} from './recovery-cycle.mjs';
import type {RecoveryCommitmentRow} from './recovery-commitments.mjs';
import type {LinkEvent} from './recovery-link.mjs';
const unavailable:CycleRead={data:null,count:null,error:'unavailable'};
const empty:CycleRead={data:[],count:0,error:null};
const demo=(order:CycleOrder)=>/(^|\s)(demo|uat)(\s|$)/i.test((order.title||'')+' '+(order.description||''));
export async function loadRecoveryDependencies(context:OrganizationSuccessContext,targets:RecoveryTarget[]):Promise<Record<string,RecoveryDependency>>{
  const active=targets.filter(row=>row.status!=='done');
  const fallback=()=>Object.fromEntries(active.map(row=>[row.id,projectRecoveryDependency(row,null,{})]));
  const ids=[...new Set(active.map(row=>row.recovery_work_order_id).filter((id):id is string=>Boolean(id)))];
  if(!ids.length||ids.length>60)return fallback();
  const org=context.organizationId;
  try{
    const orders=await context.supabase.from('maintenance_work_orders').select('id,organization_id,canonical_asset_id,created_by,status,priority,materials_required,materials_reviewed_at,title,description',{count:'exact'})
      .eq('organization_id',org).in('id',ids).limit(60).abortSignal(AbortSignal.timeout(3000)).overrideTypes<CycleOrder[],{merge:false}>();
    if(orders.error||orders.count!==orders.data?.length||orders.data?.some(order=>order.organization_id!==org||!ids.includes(order.id)))return fallback();
    const allowed=new Map((orders.data??[]).filter(order=>order.created_by&&!demo(order)&&active.some(row=>row.recovery_work_order_id===order.id&&row.recovery_asset_id===order.canonical_asset_id)).map(order=>[order.id,order]));
    const validIds=[...allowed.keys()];
    if(!validIds.length)return fallback();
    async function read(table:string,columns:string):Promise<CycleRead>{
      try{
        const r=await context.supabase.from(table).select('id,organization_id,work_order_id,'+columns,{count:'exact'})
          .eq('organization_id',org).in('work_order_id',validIds).order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<CycleRow[],{merge:false}>();
        if(r.error||r.count!==r.data?.length||r.data?.some(row=>row.organization_id!==org||!allowed.has(row.work_order_id)||(row.canonical_asset_id&&row.canonical_asset_id!==allowed.get(row.work_order_id)?.canonical_asset_id)))return unavailable;
        return r;
      }catch{return unavailable;}
    }
    const [requirements,parts,needs,requests,purchases,movements]=await Promise.all([
      read('work_order_material_requirements','canonical_asset_id,canonical_product_id,status,quantity_required,quantity_shortage'),
      read('work_order_parts','canonical_asset_id,canonical_product_id,status,quantity_issued,quantity_returned,quantity_reserved,stock_movement_id'),
      read('work_order_supply_needs','canonical_asset_id,status'),
      read('procurement_intake_requests','canonical_asset_id,status'),
      read('procurement_operational_orders','canonical_asset_id,status,actual_delivery_date'),
      read('stock_movements','canonical_asset_id,canonical_product_id,movement_type,quantity'),
    ]);
    return Object.fromEntries(active.map(row=>[row.id,projectRecoveryDependency(row,allowed.get(row.recovery_work_order_id||''),{requirements,parts,needs,requests,purchases,movements})]));
  }catch{return fallback();}
}
export async function loadRecoveryCycleMetrics(context:OrganizationSuccessContext,rows:RecoveryCommitmentRow[],day:string, receipts:ReadonlyMap<string,LinkEvent>):Promise<RecoveryCycleMetrics>{
  // Earlier work may belong to a different scope, even on the same OT.
  const validatedSince=new Map([...receipts].map(([id,receipt])=>[id,Date.parse(receipt.created_at)]));
  const closed=rows.filter(row=>row.status==='done');
  const ids=[...new Set(closed.map(row=>row.recovery_work_order_id).filter((id):id is string=>Boolean(id)))];
  if(!ids.length)return measureRecoveryCycle(rows,empty,day);
  if(ids.length>250)return measureRecoveryCycle(rows,unavailable,day);
  try{
    const r=await context.supabase.from('work_order_events').select('id,organization_id,work_order_id,canonical_asset_id,event_type,event_at',{count:'exact'})
      .eq('organization_id',context.organizationId).in('work_order_id',ids).eq('event_type','timer_play')
      .order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<CycleRow[],{merge:false}>();
    if(r.error||r.count!==r.data?.length||r.data?.some(row=>row.organization_id!==context.organizationId||!ids.includes(row.work_order_id)))return measureRecoveryCycle(rows,unavailable,day);
    return measureRecoveryCycle(rows,r,day,validatedSince);
  }catch{return measureRecoveryCycle(rows,unavailable,day);}
}
