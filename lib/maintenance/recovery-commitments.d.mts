import type {RecoveryDependency,RecoveryCycleMetrics} from './recovery-cycle.mjs';
export type RecoveryArea='Mantenimiento'|'Bodega'|'Compras';
export type RecoveryCommitmentRow={
 id:string;recovery_asset_id:string;recovery_work_order_id:string|null;recovery_source_row_id:string;created_by_profile_id:string;
 recovery_restriction:string;recovery_area:RecoveryArea;assignee_profile_id:string;
 title:string;detail:string;status:'open'|'in_progress'|'blocked'|'done';due_date:string;
 recovery_original_due_date:string;recovery_started_on:string;recovery_reschedules:number;
 recovery_revision:number;recovery_return_on:string|null;recovery_return_row_id:string|null;
 recovery_confirmed_at:string|null;resolution_note:string|null;
};
export type RecoveryCommitment=RecoveryCommitmentRow&{assetName:string;assigneeName:string;linkVerified?:boolean;dependency?:RecoveryDependency;dueState:'unknown'|'confirmed'|'overdue'|'open'};
export type RecoveryCommitmentMetrics={
 state:'available'|'unavailable';open:number|null;overdue:number|null;confirmed:number|null;reprogrammed:number|null;
 original:{onTime:number;due:number}|null;current:{onTime:number;due:number}|null;
 observedDaysMean:number|null;observedDaysCount:number|null;
};
export type RecoveryAssignee={id:string;name:string;areas:RecoveryArea[]};
export type RecoveryCommitmentPayload={
 state:'available'|'unavailable'|'restricted';date:string;items:RecoveryCommitment[];
 metrics:RecoveryCommitmentMetrics;assignees:RecoveryAssignee[];canManage:boolean;unverifiedCount?:number;cycle?:RecoveryCycleMetrics;
};
export function recoveryDueState(row:RecoveryCommitmentRow,day:string):RecoveryCommitment['dueState'];
export function summarizeRecoveryCommitments(rows:RecoveryCommitmentRow[]|null,day:string):RecoveryCommitmentMetrics;
