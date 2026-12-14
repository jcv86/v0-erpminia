export const RECOVERY_LOOKBACK_DAYS:number;
export const ACTIVITY_REVIEW_HOURS:number;
export const RECOVERY_EVENT_TYPES:string[];
type Read<T>={data:T[]|null;count:number|null;error:unknown};
export type FollowupEvent={work_order_id:string;event_type:string;event_at:string};
export type FollowupPurchase={id:string;work_order_id:string;order_number:string|null;status:string|null;expected_delivery_date:string|null};
export type OrderFollowup={
 activityState:'available'|'no_evidence'|'unavailable';lastActivityAt:string|null;lastProgressAt:string|null;
 hoursSinceActivity:number|null;reviewActivity:boolean|null;timerRunning:boolean;
 purchaseState:'available'|'partial'|'unavailable';purchaseCount:number|null;overdueCount:number|null;undatedCount:number|null;
 commitments:Array<{number:string|null;status:string;expectedDate:string|null;overdue:boolean|null}>;
};
export type RecoveryObservation={assetId:string;date:string;mine:string;state:string|null;matched:boolean;confirmed:boolean};
export type RecentRecoveryEntry={assetId:string;mine:string|null;state:'still_reported'|'available_review'|'available_validated'|'no_update'|'conflict_or_unknown';latestDay:string;lastStopDay:string;observedSince:string;reportedDays:number|null};
export type RecoveryHistory={state:'available'|'unavailable'|'restricted'|'no_reports';windowStart:string|null;date:string;entries:Array<RecentRecoveryEntry & {name:string}>;hiddenCount:number|null};
export function shiftRecoveryDay(day:string,offset:number):string|null;
export function projectOrderFollowup(order:{id:string;timerStatus:string|null;pendingOrders:number|null},events:Read<FollowupEvent>,purchases:Read<FollowupPurchase>,day:string,nowMs:number):OrderFollowup;
export function projectRecentRecovery(day:string,rows:RecoveryObservation[]):RecentRecoveryEntry[];
