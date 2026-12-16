// A candidate is never a validated relationship. Only a server-issued audit receipt is evidence.
export const LINK_NOTE_PREFIX = '[RECOVERY_LINK_V2] ';
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const isReservedRecoveryNote = v => typeof v === 'string' && /^\s*\[RECOVERY_(?:LINK|REVALIDATE)_/i.test(v);
const validNote = v => typeof v === 'string' && v.trim().length >= 10 && v.trim().length <= 1000 && !isReservedRecoveryNote(v);
export function selectRecoveryLink(evidence, input) {
  if (!evidence || input?.confirmLink !== true || !validNote(input.note) ||
      evidence.assetId !== input.assetId || !input.sourceRowId || evidence.sourceRowId !== input.sourceRowId ||
      !digest(input.sourceVersion) || evidence.sourceVersion !== input.sourceVersion ||
      !input.orderId || !digest(input.orderScope) || !Array.isArray(evidence.orders)) return null;
  const matches=evidence.orders.filter(order=>order.id===input.orderId);
  return matches.length===1 && matches[0].scope===input.orderScope ? matches[0] : null;
}
export function recoveryLinkNote(input, action='create') {
  if(!['create','revalidate'].includes(action)||!validNote(input?.note)||!digest(input.sourceVersion)||!digest(input.orderScope))throw new Error('Invalid recovery link justification');
  return LINK_NOTE_PREFIX+action+':'+input.sourceVersion+':'+input.orderScope+'\n'+input.note.trim();
}
function parseNote(value) {
  if(typeof value!=='string'||!value.startsWith(LINK_NOTE_PREFIX))return null;
  const text=value.slice(LINK_NOTE_PREFIX.length), boundary=text.indexOf('\n');
  if(boundary<0)return null;
  const [action,sourceVersion,orderScope,...extra]=text.slice(0,boundary).split(':');
  const note=text.slice(boundary+1);
  return !extra.length&&['create','revalidate'].includes(action)&&digest(sourceVersion)&&digest(orderScope)&&validNote(note)?{action,sourceVersion,orderScope,note}:null;
}
export function displayRecoveryLinkNote(value){return parseNote(value)?.note??value;}
// Latest explicit receipt wins. Ordinary status changes do not supersede it.
// Receipts bind the immutable failure row, the exact scope, the revision and the actor.
export function findRecoveryLinkReceipt(row,events,currentScope,currentSourceVersion){
  if(!row?.id||!row.recovery_asset_id||!row.recovery_work_order_id||!row.recovery_source_row_id||!row.created_by_profile_id||
     !Number.isSafeInteger(row.recovery_revision)||row.recovery_revision<1||!Array.isArray(events)||!digest(currentScope)||!digest(currentSourceVersion))return null;
  const receipts=events.filter(e=>e.commitment_id===row.id&&isReservedRecoveryNote(e.resolution_note));
  if(!receipts.length)return null;
  // A malformed reserved note or conflicting revision cannot validate a link.
  const parsed=receipts.map(e=>({event:e,proof:parseNote(e.resolution_note),rev:e.recovery_after?.revision}));
  if(parsed.some(x=>!x.proof||!Number.isSafeInteger(x.rev)||x.rev<1||x.rev>row.recovery_revision)||new Set(parsed.map(x=>x.rev)).size!==parsed.length)return null;
  const latest=parsed.sort((a,b)=>b.rev-a.rev)[0],{event,proof}=latest,after=event.recovery_after;
  const authorizedReceipt=proof.action==='create'
    ? event.previous_status===null&&event.status==='open'&&latest.rev===1&&event.actor_profile_id===row.created_by_profile_id
    : ['open','in_progress','blocked'].includes(event.previous_status)&&event.status===event.previous_status&&latest.rev>1&&Boolean(event.actor_profile_id);
  return authorizedReceipt&&after.asset_id===row.recovery_asset_id&&after.work_order_id===row.recovery_work_order_id&&
    after.source_row_id===row.recovery_source_row_id&&proof.orderScope===currentScope&&proof.sourceVersion===currentSourceVersion ? event : null;
}
