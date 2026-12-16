import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { hasMaintenanceWriteRole } from '@/lib/api/organization-context';
import { getMaintenanceWorkOrderCreationCapability } from './work-order-create-access';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { resolveMaintenanceViewerMode } from './viewer-mode';
import { resolveWorkshopHeadScope } from './workshop-site-scope';
import { recoveryDueState, summarizeRecoveryCommitments } from './recovery-commitments.mjs';
import {loadRecoveryDependencies,loadRecoveryCycleMetrics} from './load-recovery-cycle';
import {loadVerifiedRecoveryLinks} from './load-recovery-link-receipts';
import {displayRecoveryLinkNote} from './recovery-link.mjs';
import type { RecoveryArea, RecoveryAssignee, RecoveryCommitmentRow, RecoveryCommitmentPayload } from './recovery-commitments.mjs';

export const recoveryColumns='id,created_by_profile_id,recovery_asset_id,recovery_work_order_id,recovery_source_row_id,recovery_restriction,recovery_area,assignee_profile_id,title,detail,status,due_date,recovery_original_due_date,recovery_started_on,recovery_reschedules,recovery_revision,recovery_return_on,recovery_return_row_id,recovery_confirmed_at,resolution_note';
export const recoveryModules={Mantenimiento:MODULE_KEYS.MANT_OPERACIONES,Bodega:MODULE_KEYS.BODEGA_INVENTARIO,Compras:MODULE_KEYS.FIN_COMPRAS} as const;
export function recoveryLocalDay(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
export async function canManageRecovery(context:OrganizationSuccessContext){
  if(!hasMaintenanceWriteRole(context.role))return false;
  const [scope,capability]=await Promise.all([resolveWorkshopHeadScope(context),getMaintenanceWorkOrderCreationCapability(context)]);
  const mode=resolveMaintenanceViewerMode(capability.cargoName);
  // Reuse the existing ED/active-person planning capability. No new grant.
  return !scope.isWorkshopHead&&capability.canCreate&&(mode==='planning'||mode==='leadership');
}
export function emptyRecoveryCommitments(day:string,state:RecoveryCommitmentPayload['state']):RecoveryCommitmentPayload{
  return {state,date:day,items:[],metrics:summarizeRecoveryCommitments(null,day),assignees:[],canManage:false};
}
export async function validRecoveryAssignee(context:OrganizationSuccessContext,id:string,area:RecoveryArea){
  const [profile,person]=await Promise.all([
    context.supabase.from('profiles').select('id,role').eq('organization_id',context.organizationId).eq('status','active').eq('id',id).maybeSingle(),
    context.supabase.from('people').select('id').eq('organization_id',context.organizationId).eq('employment_status','active').eq('profile_id',id).maybeSingle(),
  ]);
  if(profile.error||person.error||!profile.data||!person.data)return false;
  return await getModuleAccessLevel(id,profile.data.role,recoveryModules[area])==='ED';
}
type RoleMatrix={module_key:string;access_level:string};
type CargoJoin={role_matrix:RoleMatrix[]|null};
type ProfileJoin={id:string;full_name:string|null;cargos:CargoJoin|CargoJoin[]|null};
async function listRecoveryAssignees(context:OrganizationSuccessContext):Promise<RecoveryAssignee[]>{
  const org=context.organizationId;
  const [profiles,people]=await Promise.all([
    context.supabase.from('profiles').select('id,full_name,cargos!profiles_cargo_id_fkey(role_matrix!role_matrix_cargo_id_fkey(module_key,access_level))',{count:'exact'})
      .eq('organization_id',org).eq('status','active').order('id').limit(500).overrideTypes<ProfileJoin[],{merge:false}>(),
    context.supabase.from('people').select('profile_id,full_name',{count:'exact'}).eq('organization_id',org)
      .eq('employment_status','active').not('profile_id','is',null).order('id').limit(500),
  ]);
  if(profiles.error||people.error||profiles.count!==profiles.data?.length||people.count!==people.data?.length)throw new Error('assignees unavailable');
  const active=people.data??[];
  return (profiles.data??[]).flatMap(profile=>{
    const matches=active.filter(person=>person.profile_id===profile.id);
    if(matches.length!==1)return [];
    const cargo=Array.isArray(profile.cargos)?profile.cargos.length===1?profile.cargos[0]:null:profile.cargos;
    const areas=(Object.keys(recoveryModules) as RecoveryArea[]).filter(area=>cargo?.role_matrix?.some(row=>row.module_key===recoveryModules[area]&&row.access_level==='ED'));
    return areas.length?[{id:profile.id,name:matches[0].full_name||profile.full_name||'Responsable',areas}]:[];
  }).sort((a,b)=>a.name.localeCompare(b.name,'es'));
}
export async function loadRecoveryCommitments(context:OrganizationSuccessContext,day:string,includeAssignees=false,assetId?:string):Promise<RecoveryCommitmentPayload>{
  try{
    if(!await canManageRecovery(context))return emptyRecoveryCommitments(day,'restricted');
    const org=context.organizationId;
    const query=context.supabase.from('motil_operational_commitments').select(recoveryColumns,{count:'exact'})
      .eq('organization_id',org).not('recovery_asset_id','is',null);
    const scoped=assetId===undefined?query:query.eq('recovery_asset_id',assetId);
    const result=await scoped.order('id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<RecoveryCommitmentRow[],{merge:false}>();
    if(result.error||!result.data||result.count!==result.data.length)return emptyRecoveryCommitments(day,'unavailable');
    if(assetId!==undefined&&result.data.some(row=>row.recovery_asset_id!==assetId))return emptyRecoveryCommitments(day,'unavailable');
    const verified=await loadVerifiedRecoveryLinks(context,result.data);
    if(!verified)return emptyRecoveryCommitments(day,'unavailable');
    const verifiedRows=result.data.filter(row=>verified.has(row.id));
    const metrics=summarizeRecoveryCommitments(verifiedRows,day);
    if(metrics.state!=='available')return emptyRecoveryCommitments(day,'unavailable');
    const ids=[...new Set(result.data.map(row=>row.recovery_asset_id))],owners=[...new Set(result.data.map(row=>row.assignee_profile_id))];
    const [assets,profiles,assignees,dependencies,cycle]=await Promise.all([
      ids.length?context.supabase.from('canonical_assets_current').select('id,name').eq('organization_id',org).in('id',ids).limit(500):Promise.resolve({data:[],error:null}),
      owners.length?context.supabase.from('profiles').select('id,full_name').eq('organization_id',org).in('id',owners).limit(500):Promise.resolve({data:[],error:null}),
      includeAssignees?listRecoveryAssignees(context):Promise.resolve([]),
      loadRecoveryDependencies(context,verifiedRows),
      assetId===undefined?loadRecoveryCycleMetrics(context,verifiedRows,day,verified):Promise.resolve(undefined),
    ]);
    if(assets.error||profiles.error||assets.data?.length!==ids.length||profiles.data?.length!==owners.length)return emptyRecoveryCommitments(day,'unavailable');
    const names=new Map((assets.data??[]).map(row=>[row.id,row.name]));
    const people=new Map((profiles.data??[]).map(row=>[row.id,row.full_name]));
    const items=result.data.map(row=>({...row,linkVerified:verified.has(row.id),resolution_note:displayRecoveryLinkNote(row.resolution_note),assetName:names.get(row.recovery_asset_id)||'Equipo sin nombre',assigneeName:people.get(row.assignee_profile_id)||'Responsable sin nombre',dueState:recoveryDueState(row,day),dependency:dependencies[row.id]}))
      .sort((a,b)=>Number(a.status==='done')-Number(b.status==='done')||a.due_date.localeCompare(b.due_date)||a.id.localeCompare(b.id));
    return {state:'available',date:day,items,metrics,assignees,canManage:true,unverifiedCount:result.data.length-verifiedRows.length,cycle};
  }catch{return emptyRecoveryCommitments(day,'unavailable');}
}
