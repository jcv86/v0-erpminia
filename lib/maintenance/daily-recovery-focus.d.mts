import type { DailyReportSummary } from './daily-report-summary';
import type { RecoveryHistory } from './recovery-followup.mjs';
import type { DailyRecoveryOrder } from './daily-equipment-recovery';
import type { RecoveryArea } from './recovery-commitments.mjs';
export type DailyRecoveryFocusEntry={
 assetId:string;name:string;mine:string|null;orderCount:number|null;orderNumbers:string[];
 kind:'conflict'|'unknown'|'no_order'|'materials'|'supply'|'progress';
 label:string;owner:string;nextAction:string;orderId:string|null;
 activityReviewOrders:number|null;reservationOrders:number|null;overduePurchases:number|null;observedSince:string|null;reportedDays:number|null;
};
export type DailyRecoveryFocus={
 date:string;state:'available'|'unavailable'|'no_reports';reported:number|null;withoutOrder:number|null;
 materialsReview:number|null;supplyReview:number|null;linkReview:number|null;unresolved:number|null;entries:DailyRecoveryFocusEntry[];history:RecoveryHistory|null;
};
export function projectSelectedRecoveryOrder(order:DailyRecoveryOrder):{kind:DailyRecoveryFocusEntry['kind'];rank:number;label:string;owner:RecoveryArea;nextAction:string;orderId:string};
export function projectDailyRecoveryFocus(day:string,summary:DailyReportSummary|null|undefined):DailyRecoveryFocus;
