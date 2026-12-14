import type {RecoveryCommitmentRow} from './recovery-commitments.mjs';
export type RecoveryDependency={
 state:'unknown'|'no_order'|'review_order'|'open'|'issued';label:string;nextAction:string;priority:string|null;
 shortages:number|null;reserved:number|null;openNeeds:number|null;openRequests:number|null;openPurchases:number|null;issuedProducts:number|null;
};
export type RecoveryTarget=Pick<RecoveryCommitmentRow,'id'|'status'|'due_date'|'recovery_work_order_id'|'recovery_asset_id'>&{dependency?:RecoveryDependency};
export type CycleRow={id:string|number;organization_id:string;work_order_id:string;canonical_asset_id?:string|null;canonical_product_id?:string|null;status?:string|null;quantity_required?:number|string|null;quantity_shortage?:number|string|null;quantity_reserved?:number|string|null;quantity_issued?:number|string|null;quantity_returned?:number|string|null;stock_movement_id?:string|null;movement_type?:string|null;quantity?:number|string|null;actual_delivery_date?:string|null;event_type?:string|null;event_at?:string|null};
export type CycleRead={data:CycleRow[]|null;count:number|null;error:unknown};
export type CycleOrder={id:string;organization_id:string;canonical_asset_id:string|null;created_by:string|null;status:string|null;priority:string|null;materials_required:boolean|null;materials_reviewed_at:string|null;title:string|null;description:string|null};
export type CycleCohort={count:number;detectionToReturn:number|null;withIntervention:number;detectionToIntervention:number|null;interventionToReturn:number|null};
export type RecoveryCycleMetrics={state:'available'|'unavailable';recent:CycleCohort;baseline:CycleCohort;differenceDays:number|null};
export function projectRecoveryDependency(item:RecoveryTarget,order:CycleOrder|null|undefined,reads:Record<string,CycleRead>):RecoveryDependency;
export function prioritizeRecoveryRows<T>(rows:T[],targets:RecoveryTarget[],orderId:(row:T)=>string|null|undefined):T[];
export function measureRecoveryCycle(rows:RecoveryCommitmentRow[]|null,events:CycleRead,day:string,validatedSince?:ReadonlyMap<string,number>):RecoveryCycleMetrics;
