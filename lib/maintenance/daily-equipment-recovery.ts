import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { activeRecoveryOrders, deriveRecoveryOrders } from './equipment-recovery';
import type { RecoveryOrder } from './equipment-recovery';
import { projectOrderFollowup, RECOVERY_EVENT_TYPES } from './recovery-followup.mjs';
import type { FollowupEvent, FollowupPurchase, OrderFollowup } from './recovery-followup.mjs';

type OrderRow=Parameters<typeof deriveRecoveryOrders>[0][number]&{organization_id:string;canonical_asset_id:string;workshop_site:string|null;title:string|null;description:string|null;timer_status:string|null};
type SupplyRow=NonNullable<Parameters<typeof deriveRecoveryOrders>[1]['data']>[number]&{organization_id:string;canonical_asset_id:string};
type PartRow=NonNullable<Parameters<typeof deriveRecoveryOrders>[2]['data']>[number]&{organization_id:string};
type EventRow=FollowupEvent&{organization_id:string;canonical_asset_id:string|null};
type PurchaseRow=FollowupPurchase&{organization_id:string;canonical_asset_id:string|null};
export type DailyRecoveryOrder=Pick<RecoveryOrder,'id'|'number'|'status'|'materials'|'shortageLines'|'reservedLines'|'openSupplyNeeds'|'openRequests'|'pendingOrders'|'nextAction'|'owner'>&{followup?:OrderFollowup};
export type DailyEquipmentRecovery={state:'available'|'unavailable'|'restricted';orders:DailyRecoveryOrder[]};
const unavailable={data:null,count:null,error:'unavailable'};
const demo=(row:OrderRow)=>/(^|\s)(demo|uat)(\s|$)/.test(`${row.title||''} ${row.description||''}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());

// The caller supplies only identities already authorized by the daily-report scope.
// Read once per batch, then reuse Equipo 360's existing recovery rules.
export async function loadDailyEquipmentRecovery(context:OrganizationSuccessContext,assetIds:string[],site:string|null):Promise<Record<string,DailyEquipmentRecovery>>{
  const ids=[...new Set(assetIds)].slice(0,60);
  const empty=(state:DailyEquipmentRecovery['state'])=>Object.fromEntries(ids.map(id=>[id,{state,orders:[]}])) as Record<string,DailyEquipmentRecovery>;
  if(!ids.length)return {};
  // Technicians use their assigned-work workflow, not organization-wide OT detail.
  if(!context.role||context.role==='tecnico')return empty('restricted');
  const org=context.organizationId;
  const scopedIds=new Set(ids);
  try{
    let query=context.supabase.from('maintenance_work_orders')
      .select('id,organization_id,canonical_asset_id,workshop_site,title,description,work_order_number,status,priority,assigned_to_name,materials_required,materials_reviewed_at,updated_at,timer_status',{count:'exact'})
      .eq('organization_id',org).in('canonical_asset_id',ids).not('created_by','is',null);
    // Strict subset of the existing workshop policy: no unclassified orders are disclosed.
    if(site)query=query.eq('workshop_site',site);
    const result=await query.order('id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<OrderRow[],{merge:false}>();
    const active=activeRecoveryOrders(result);
    if(active===null||!result.data||result.data.some(row=>row.organization_id!==org||!scopedIds.has(row.canonical_asset_id)||(site&&row.workshop_site!==site)))return empty('unavailable');
    const activeIds=new Set(active.map(row=>row.id));
    const orders=result.data.filter(row=>activeIds.has(row.id)&&!demo(row));
    const orderAsset=new Map(orders.map(row=>[row.id,row.canonical_asset_id]));
    const orderIds=[...orderAsset.keys()];
    const output=empty('available');
    if(!orderIds.length)return output;
    const now=Date.now();
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
    const [supplyRead,partRead,eventRead,purchaseRead]=await Promise.allSettled([
      context.supabase.from('work_order_supply_chain_v1')
        .select('organization_id,canonical_asset_id,work_order_id,work_order_status,material_requirement_count,material_shortage_count,open_supply_need_count,open_procurement_request_count,undelivered_order_count,part_line_count',{count:'exact'})
        .eq('organization_id',org).in('canonical_asset_id',ids).in('work_order_id',orderIds).order('work_order_id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<SupplyRow[],{merge:false}>(),
      context.supabase.from('work_order_parts')
        .select('organization_id,id,work_order_id,canonical_product_id,status,quantity_reserved,quantity_requested,quantity_installed,quantity_returned',{count:'exact'})
        .eq('organization_id',org).in('work_order_id',orderIds).order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<PartRow[],{merge:false}>(),
      context.supabase.from('work_order_events').select('organization_id,canonical_asset_id,work_order_id,event_type,event_at',{count:'exact'})
        .eq('organization_id',org).in('work_order_id',orderIds).in('event_type',RECOVERY_EVENT_TYPES).order('event_at',{ascending:false}).limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<EventRow[],{merge:false}>(),
      context.supabase.from('procurement_operational_orders').select('id,organization_id,canonical_asset_id,work_order_id,order_number,status,expected_delivery_date',{count:'exact'})
        .eq('organization_id',org).in('work_order_id',orderIds).order('id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<PurchaseRow[],{merge:false}>(),
    ]);
    const supplies=supplyRead.status==='fulfilled'&&supplyRead.value.data?.every(row=>row.organization_id===org&&orderAsset.get(row.work_order_id)===row.canonical_asset_id)?supplyRead.value:unavailable;
    const parts=partRead.status==='fulfilled'&&partRead.value.data?.every(row=>row.organization_id===org&&orderAsset.has(row.work_order_id))?partRead.value:unavailable;
    const events=eventRead.status==='fulfilled'&&eventRead.value.data?.every(row=>row.organization_id===org&&orderAsset.has(row.work_order_id)&&(!row.canonical_asset_id||orderAsset.get(row.work_order_id)===row.canonical_asset_id))?eventRead.value:unavailable;
    const purchases=purchaseRead.status==='fulfilled'&&purchaseRead.value.data?.every(row=>row.organization_id===org&&orderAsset.get(row.work_order_id)===row.canonical_asset_id)?purchaseRead.value:unavailable;
    const orderById=new Map(orders.map(row=>[row.id,row]));
    for(const order of deriveRecoveryOrders(orders,supplies,parts)){
      const assetId=orderAsset.get(order.id);
      if(!assetId)continue;
      // Only the operational fields needed for the summary; no person or source text.
      output[assetId].orders.push({id:order.id,number:order.number,status:order.status,materials:order.materials,
        shortageLines:order.shortageLines,reservedLines:order.reservedLines,openSupplyNeeds:order.openSupplyNeeds,
        openRequests:order.openRequests,pendingOrders:order.pendingOrders,nextAction:order.nextAction,owner:order.owner,
        followup:projectOrderFollowup({id:order.id,timerStatus:orderById.get(order.id)?.timer_status??null,pendingOrders:order.pendingOrders},events,purchases,day,now)});
    }
    return output;
  }catch{return empty('unavailable');}
}
