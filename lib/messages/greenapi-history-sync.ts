import 'server-only';
import { historyMessage } from './greenapi-history';
import { greenConfigured, greenDb, greenInstance, greenRequest } from './greenapi';
import { isExcludedMotilWhatsappGroup } from './greenapi-group-scope';
import { HISTORY_LIMIT, HISTORY_RECENT_LIMIT, HISTORY_EXPANDED_LIMIT, HISTORY_JOURNAL_LAG_MS,
  shouldExpandHistory, historyCheckpoint, mergeHistoryWindows } from './greenapi-history-window.mjs';
import type { HistoryCoverage } from './greenapi-history-window.mjs';

// Webhook remains the fast path. This journal reconciliation is bounded,
// incoming-only and cannot certify a complete historical WhatsApp archive.
const MAX_GROUPS_PER_RUN = 4;
type GroupScope = { id:string; organization_id:string; chat_id:string };
type CheckpointState = {
  version:1; anchor_id:string|null; expanded_at:string|null; coverage:HistoryCoverage;
  window_limit:number; fetched:number; eligible:number; inserted:number; existing:number;
  skipped:number; repeated:number; expansion_deferred:boolean;
};
type PublicHistory = Omit<CheckpointState,'version'|'anchor_id'|'expanded_at'>;
type SyncResult = {
  group_id:string; status:'ok'|'disabled'|'error'; fetched:number; eligible:number; inserted:number;
  truncated:boolean; existing?:number; skipped?:number; checked_at?:string; history_state?:PublicHistory; error_code?:string;
};
type Reader = (chatId:string,count:number)=>Promise<unknown[]>;

function readState(raw:unknown):CheckpointState|null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('history_checkpoint_invalid');
  const v = raw as Record<string,unknown>;
  const counts=['window_limit','fetched','eligible','inserted','existing','skipped','repeated'];
  if (v.version!==1 || !['overlap','baseline','gap_possible'].includes(String(v.coverage)) ||
      !(v.anchor_id===null || typeof v.anchor_id==='string' && v.anchor_id.length>0 && v.anchor_id.length<=255) ||
      !(v.expanded_at===null || typeof v.expanded_at==='string' && Number.isFinite(Date.parse(v.expanded_at))) ||
      counts.some(k=>typeof v[k]!=='number' || !Number.isSafeInteger(v[k]) || Number(v[k])<0) ||
      typeof v.expansion_deferred!=='boolean' || Number(v.eligible)!==Number(v.inserted)+Number(v.existing) ||
      Number(v.fetched)!==Number(v.eligible)+Number(v.skipped)+Number(v.repeated)) throw new Error('history_checkpoint_invalid');
  return v as CheckpointState;
}
export function publicHistoryState(raw:unknown):PublicHistory|null {
  try {
    const state=readState(raw);
    if(!state)return null;
    return {coverage:state.coverage,window_limit:state.window_limit,fetched:state.fetched,
      eligible:state.eligible,inserted:state.inserted,existing:state.existing,skipped:state.skipped,
      repeated:state.repeated,expansion_deferred:state.expansion_deferred};
  }catch{return null;}
}

export function createHistoryReader(deadline:number):Reader {
  let requested=0;
  return async (chatId,count)=>{
    if (Date.now()+14_000>deadline) throw new Error('history_budget_exceeded');
    if (requested++>0) await new Promise<void>(resolve => setTimeout(resolve, 1350));
    let history:unknown;
    try {
      history=await greenRequest('getChatHistory',{chatId,count});
    } catch(error) {
      if (!(error instanceof Error) || error.message !== 'Proveedor HTTP 429') throw error;
      if (Date.now()+15_000>deadline) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, 2200));
      history=await greenRequest('getChatHistory',{chatId,count});
    }
    if(!Array.isArray(history))throw new Error('invalid_history_response');
    return history;
  };
}

export async function syncGreenApiHistoryGroup(group:GroupScope,read:Reader,options:{manual?:boolean;allowExpand:()=>boolean}):Promise<SyncResult> {
  if(!greenConfigured())throw new Error('greenapi_not_configured');
  if(isExcludedMotilWhatsappGroup(group.chat_id))throw new Error('group_excluded');
  const db=greenDb(), instanceId=greenInstance();
  const scoped=()=>db.from('motil_whatsapp_groups').select('id,history_checked_at,history_sync_state')
    .eq('id',group.id).eq('organization_id',group.organization_id).eq('chat_id',group.chat_id)
    .eq('instance_id', instanceId).eq('enabled', true).maybeSingle();
  const {data:current,error:groupError}=await scoped();
  if(groupError)throw new Error('group_recheck_failed');
  const disabled=():SyncResult=>({group_id:group.id,status:'disabled',fetched:0,eligible:0,inserted:0,truncated:false});
  if(!current)return disabled();
  const prior=readState(current.history_sync_state);
  let anchorId=prior?.anchor_id??null;
  const established=Boolean(anchorId && prior && current.history_checked_at);
  // Initial baseline comes from an existing stable incoming message, not
  // the receipt heartbeat (which can move ahead of the journal).
  if(!anchorId){
    const {data:seed,error:seedError}=await db.from('motil_whatsapp_messages')
      .select('provider_message_id').eq('organization_id',group.organization_id).eq('group_id',group.id)
      .lte('occurred_at',new Date(Date.now()-HISTORY_JOURNAL_LAG_MS).toISOString())
      .order('occurred_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
    if(seedError)throw new Error('history_anchor_lookup_failed');
    anchorId=typeof seed?.provider_message_id==='string'?seed.provider_message_id:null;
  }
  let requested=established?HISTORY_RECENT_LIMIT:HISTORY_LIMIT;
  let expandedAt=prior?.expanded_at??null;
  let expansionDeferred=false;
  const normalize=(history:unknown[],limit:number)=>{
    const bounded=history.slice(0,limit);
    const rows=bounded.map(entry=>historyMessage(entry, group)).filter((row):row is NonNullable<typeof row>=>row!==null);
    return {fetched:bounded.length,skipped:bounded.length-rows.length,rows};
  };
  const first=await read(group.chat_id,requested);
  const windows=[normalize(first,requested)];
  let saturated=first.length>=requested;
  if(shouldExpandHistory({fetched:windows[0].fetched,requested,anchorId,rows:windows[0].rows,expandedAt,manual:options.manual})){
    if(options.allowExpand()){
      const {data:allowed,error}=await scoped();
      if(error)throw new Error('group_recheck_failed');
      if(!allowed)return disabled();
      expandedAt=new Date().toISOString();
      try{
        const second=await read(group.chat_id,HISTORY_EXPANDED_LIMIT);
        requested=HISTORY_EXPANDED_LIMIT;
        windows.push(normalize(second,requested));
        saturated=second.length>=requested;
      }catch{
        // Preserve first window; do not erase the old checkpoint or report
        // that the historical gap was resolved by an unsuccessful expansion.
        expansionDeferred=true;
      }
    }else expansionDeferred=true;
  }
  const observedAt=new Date().toISOString();
  const merged=mergeHistoryWindows(windows);
  const checkpoint=historyCheckpoint({rows:merged.rows,anchorId,established,now:Date.parse(observedAt)});
  // Recheck the allowlist immediately before persistence. Save every eligible
  // identity once; a concurrent webhook/history scan is safe via the unique key.
  const {data:allowed,error:checkError}=await scoped();
  if(checkError)throw new Error('group_recheck_failed');
  if(!allowed)return disabled();
  let inserted=0;
  for(let offset=0;offset<merged.rows.length;offset+=100){
    const {data:stillEnabled,error:scopeError}=await scoped();
    if(scopeError)throw new Error('group_recheck_failed');
    if(!stillEnabled)return disabled();
    const {data:saved,error:saveError}=await db.from('motil_whatsapp_messages')
      .upsert(merged.rows.slice(offset,offset+100),{onConflict:'group_id,provider_message_id', ignoreDuplicates: true}).select('id');
    if(saveError)throw new Error('history_write_failed');
    inserted+=saved?.length||0;
  }
  const state:CheckpointState={version:1,anchor_id:checkpoint.anchorId,expanded_at:expandedAt,
    coverage:checkpoint.coverage,window_limit:requested,fetched:merged.fetched,eligible:merged.rows.length,
    inserted,existing:merged.rows.length-inserted,skipped:merged.skipped,repeated:merged.duplicateOccurrences,
    expansion_deferred:expansionDeferred};
  // An older concurrent scan must never overwrite a newer checkpoint.
  const patch=db.from('motil_whatsapp_groups').update({history_checked_at:observedAt,history_sync_state:state})
    .eq('id',group.id).eq('organization_id',group.organization_id).eq('chat_id',group.chat_id)
    .eq('instance_id', instanceId).eq('enabled', true);
  const {data:committed,error:checkpointError}=await (current.history_checked_at?
    patch.eq('history_checked_at',current.history_checked_at):patch.is('history_checked_at',null)).select('id').maybeSingle();
  if(checkpointError)throw new Error('history_checkpoint_write_failed');
  if(!committed)throw new Error('history_checkpoint_conflict');
  if(inserted>0){
    const receiptAt=new Date().toISOString();
    const {error:heartbeatError}=await db.from('motil_whatsapp_groups')
      .update({last_received_at:receiptAt}).eq('id',group.id).eq('organization_id',group.organization_id)
      .eq('instance_id', instanceId).eq('enabled', true)
      .or('last_received_at.is.null,last_received_at.lt.'+receiptAt);
    if(heartbeatError)console.error('[greenapi-history] heartbeat update failed',heartbeatError.code);
  }
  return {group_id:group.id,status:'ok',fetched:state.fetched,eligible:state.eligible,inserted,
    truncated:saturated,existing:state.existing,skipped:state.skipped,checked_at:observedAt,history_state:publicHistoryState(state)!};
}

export async function syncGreenApiGroupHistory() {
  if(!greenConfigured())throw new Error('greenapi_not_configured');
  const db=greenDb(),instanceId=greenInstance();
  const {data:groups,error:groupError}=await db.from('motil_whatsapp_groups')
    .select('id,organization_id,chat_id').eq('instance_id', instanceId).eq('enabled', true)
    .order('id').limit(MAX_GROUPS_PER_RUN+1);
  if(groupError)throw new Error('group_lookup_failed');
  if((groups?.length||0)>MAX_GROUPS_PER_RUN)throw new Error('group_budget_exceeded');
  const active=(groups||[]).filter(group=>!isExcludedMotilWhatsappGroup(group.chat_id));
  const deadline=Date.now()+75_000;
  const read=createHistoryReader(deadline);
  const results:SyncResult[]=[];
  for(const [index,group] of active.entries()){
    try{
      results.push(await syncGreenApiHistoryGroup(group,read,{
        allowExpand:()=>Date.now()+15_000+(active.length-index-1)*15_000<deadline,
      }));
    }catch(error){
      const message=error instanceof Error?error.message:'';
      const errorCode=/^Proveedor HTTP \d{3}$/.test(message)?message.replace('Proveedor HTTP ','provider_http_'):
        ['invalid_history_response','group_recheck_failed','history_anchor_lookup_failed','history_write_failed','history_checkpoint_invalid','history_checkpoint_conflict','history_checkpoint_write_failed','history_budget_exceeded'].includes(message)?message:'provider_unavailable';
      console.error('[greenapi-history] group sync failed',{group_id:group.id,error_code:errorCode});
      results.push({group_id:group.id,status:'error',fetched:0,eligible:0,inserted:0,truncated:false,error_code:errorCode});
    }
  }
  return {groups:results.length,failures:results.filter(result=>result.status==='error').length,
    inserted:results.reduce((sum,result)=>sum+result.inserted,0),
    truncated_groups:results.filter(result=>result.truncated).length,
    coverage_gaps:results.filter(result=>result.history_state?.coverage==='gap_possible').length,results};
}
