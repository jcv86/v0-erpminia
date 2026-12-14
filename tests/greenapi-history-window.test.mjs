import test from 'node:test';
import assert from 'node:assert/strict';
import {shouldExpandHistory,historyCheckpoint,mergeHistoryWindows,HISTORY_EXPANSION_COOLDOWN_MS} from '../lib/messages/greenapi-history-window.mjs';
const now=Date.parse('2026-12-11T12:00:00Z');
const row=(id,minutes=10)=>({provider_message_id:id,occurred_at:new Date(now-minutes*60000).toISOString()});
test('full normal window with exact previous anchor does not trigger another request',()=>{
 const rows=Array.from({length:50},(_,i)=>row('m'+i,10+i));
 assert.equal(shouldExpandHistory({rows,anchorId:'m49',fetched:50,requested:50,now}),false);
 assert.equal(historyCheckpoint({rows,anchorId:'m49',established:true,now}).coverage,'overlap');
});
test('missing anchor expands a saturated window but not a provider-short result',()=>{
 const rows=[row('new')];
 assert.equal(shouldExpandHistory({rows,anchorId:'old',fetched:50,requested:50,now}),true);
 assert.equal(shouldExpandHistory({rows,anchorId:'old',fetched:49,requested:50,now}),false);
});
test('possible gap never advances the checkpoint, including an empty response',()=>{
 for(const rows of [[],[row('new')]]) assert.deepEqual(historyCheckpoint({rows,anchorId:'old',established:true,now}),{coverage:'gap_possible',anchorId:'old'});
});
test('gap resolves when expanded window contains exact previous ID, not just same timestamp',()=>{
 assert.equal(historyCheckpoint({rows:[row('different')],anchorId:'old',established:true,now}).coverage,'gap_possible');
 assert.deepEqual(historyCheckpoint({rows:[row('old',20),row('new',5)],anchorId:'old',established:true,now}),{coverage:'overlap',anchorId:'new'});
});
test('first observation is baseline, journal lag cannot move checkpoint to unstable message',()=>{
 assert.deepEqual(historyCheckpoint({rows:[row('old',8),row('recent',1)],anchorId:null,established:false,now}),{coverage:'baseline',anchorId:'old'});
 assert.deepEqual(historyCheckpoint({rows:[],anchorId:null,established:false,now}),{coverage:'baseline',anchorId:null});
});
test('persistent gaps have bounded expansion cooldown; manual recovery can expand explicitly',()=>{
 const rows=[row('new')], expandedAt=new Date(now-HISTORY_EXPANSION_COOLDOWN_MS+1000).toISOString();
 const input={rows,anchorId:'old',fetched:50,requested:50,expandedAt,now};
 assert.equal(shouldExpandHistory(input),false); assert.equal(shouldExpandHistory({...input,manual:true}),true);
 assert.equal(shouldExpandHistory({...input,now:now+1000}),true); assert.equal(shouldExpandHistory({...input,requested:400,fetched:400,manual:true}),false);
});
test('expanded snapshot preserves first-only evidence and deduplicates exact identity',()=>{
 const merged=mergeHistoryWindows([{fetched:3,skipped:1,rows:[row('first'),row('both')]},{fetched:3,skipped:0,rows:[row('both'),row('third'),row('third')]}]);
 assert.deepEqual(merged.rows.map(r=>r.provider_message_id),['first','both','third']);
 assert.equal(merged.fetched,6);assert.equal(merged.skipped,1);assert.equal(merged.duplicateOccurrences,2);
});
