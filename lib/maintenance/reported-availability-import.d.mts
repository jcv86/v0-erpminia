export type DailyRow = {
  sourceSheet:string;sourceRow:number;evidenceRole:'reported'|'expected_missing';rawAssetName:string;rawStatus:string;
  normalizedState:string;classification:string;downtimeKind:string|null;meterUnit:string|null;meterValue:number|null;
  detail:string|null;workPerformed:string|null;partRequired:string|null;responsible:string|null;
  planningObservation:string|null;costCenterRaw:string|null;sourceCells?:Record<string,unknown>;
};
export type ParsedDaily = {mine:string;sheetName:string;reportedDate:string;baseSheetName:string|null;rows:DailyRow[];expectedRows:DailyRow[]};
export type MasterRow={asset_name_raw:string|null;canonical_asset_id:string|null;reconciliation_status:string;canonical_name:string|null;asset_code:string|null};
export type MasterCrosswalk={exact:Map<string,Set<string>>;plateCandidates:Map<string,Set<string>>};
export type Resolution={canonicalAssetId:string|null;status:string;method:string|null;reviewReason?:string};
export function inspectDailyWorkbook(bytes:Buffer,filename:string):ParsedDaily|null;
export function buildMasterCrosswalk(rows:MasterRow[]):MasterCrosswalk;
export function prepareReportedRows(parsed:ParsedDaily,maps:MasterCrosswalk,sourceSha:string):Array<{row:DailyRow;resolution:Resolution;classification:string;rowHash:string;reviewReason:string|null}>;
export function normalized(value:unknown):string;
