export type ReportedEquipmentRow = {
  source_id:string;canonical_asset_id:string|null;normalized_state:string|null;
  reconciliation_status:string|null;validation_status:string|null;
};
export type ReportedEquipmentCandidate={assetId:string;mine:string|null;conflict:boolean};
export type ReportedEquipmentMaster={id:string;organization_id:string;name:string|null;location:string|null;is_active:boolean|null};
export type ReportedEquipmentExceptionSummary={total:number;hiddenCount:number;entries:Array<ReportedEquipmentCandidate & {name:string}>};
export function collectReportedEquipmentExceptions(rows:ReportedEquipmentRow[],sourceMines:Map<string,string>,site?:string|null):ReportedEquipmentCandidate[];
export function projectReportedEquipmentExceptions(candidates:ReportedEquipmentCandidate[],assets:ReportedEquipmentMaster[],organizationId:string,site?:string|null):ReportedEquipmentExceptionSummary;
