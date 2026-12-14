export type MiningPlanningRole = 'mining_planning_lead' | 'mining_planning_support';
type Metric = {amount:number;unit:string};
type PlanPace = {monthProgress?:number|null;remaining?:number|null;projection?:{amount:number;unit:string;elapsedDays:number;totalDays:number}|null;closureCoverage?:{through:string|null;days:number;expectedDays:number|null}};
type BalanceStatus = 'source_balanced'|'difference'|'pending_evidence';
type ProgramState = 'received'|'approved'|'missing'|'conflict'|'unavailable';
export type DailyClosureData = {
  selectedDate:string|null; sourceCutoff:string|null; planDate:string;
  history?:Array<{date:string;status:BalanceStatus;adjustment:number|null;needsReview:boolean;workflowPending?:boolean;workflowState?:'pending'|'submitted'|'returned'|'acknowledged'|null}>;
  balance?:{status:BalanceStatus;closingReported:number|null;independentReceiptVerified?:boolean};
  monthlySummary?:{status:'reported'|'missing'|'conflict'|'unavailable';cutoff:string|null;
    rows?:Array<{key:string;actual:Metric|null;expected:Metric|null;gap:number|null;compliance:number|null}&PlanPace>};
  receivedProgram?:{state:ProgramState;code:string|null;source:string|null;start:string|null;end:string|null};
  planConflict?:boolean;
  restrictions?:{asOf:string;mines:Array<{key:string;name:string;signals:Array<{key:string;state:string}>}>}|null;
};
export type MiningPlanningLink={label:string;href:string;detail:string};
export type MiningPlanningPriority={key:string;title:string;detail:string;href:string;date?:string};
export type MiningPlanningHomeModel={
  selectedDate:string|null;sourceCutoff:string|null;isHistorical:boolean;historyCount:number;pendingCount:number;
  priorities:MiningPlanningPriority[];receiptVerified:boolean;closingReported:number|null;
  monthlyRows:Array<{key:string;name:string;actual:Metric|null;expected:Metric|null;compliance:number|null;gap:number|null}&PlanPace>;
  monthlyCutoff:string|null;programState:ProgramState;programCode:string|null;programSource:string|null;
  programStart:string|null;programEnd:string|null;
};
export function resolveMiningPlanningRole(cargo?:string|null):MiningPlanningRole|null;
export function miningPlanningLinks(canView:(key:string)=>boolean,canEdit:(key:string)=>boolean):MiningPlanningLink[];
export function buildMiningPlanningHome(data:DailyClosureData,role:MiningPlanningRole):MiningPlanningHomeModel;
