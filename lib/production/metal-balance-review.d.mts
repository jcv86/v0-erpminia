import type {PlantReviewDocument} from './plant-report-review.mjs';
export type BalanceReference={attachmentId:string;messageId:number;sentAt:string;tableIndex:number;rowIndex:number};
export type BalanceValues={treatedTms:number|null;headGrade:number|null;concentrateGrade:number|null;tailGrade:number|null;reportedRecovery:number|null};
export type BalanceVersion=BalanceReference & {values:BalanceValues;derivedRecovery:number|null;issues:string[]};
export type BalanceTurn={date:string;shift:string;sourceSeries:number;versions:BalanceVersion[];latest:BalanceVersion|null;issues:string[]};
export type BalanceCheck=BalanceReference & {section:number;reportedTms:number;sumTms:number|null;deltaTms:number|null;status:'role_review'|'coverage_review'|'arithmetic_match'|'mismatch'};
export type BalanceReview={turns:BalanceTurn[];checks:BalanceCheck[];unresolved:(BalanceReference & {reason:string})[];publicationAllowed:false};
export function reconcileMetalBalance(documents:(PlantReviewDocument & {sourceGroup?:string;sha256?:string|null;sentAt?:string})[],month:string):BalanceReview;
