import test from 'node:test';
import assert from 'node:assert/strict';
import {selectRecoveryLink,recoveryLinkNote,findRecoveryLinkReceipt,displayRecoveryLinkNote,isReservedRecoveryNote} from '../lib/maintenance/recovery-link.mjs';
const hash=x=>x.repeat(64);
const orders=[{id:'wash',title:'Lavado y engrase',scope:hash('a')},{id:'brake',title:'Diagnóstico freno de parqueo',scope:hash('b')}];
const evidence={assetId:'a',sourceRowId:'report',sourceVersion:hash('c'),orders};
const input={assetId:'a',orderId:'brake',orderScope:hash('b'),sourceRowId:'report',sourceVersion:hash('c'),confirmLink:true,note:'Revisé el reporte y el alcance del diagnóstico.'};
const row={id:'c',recovery_asset_id:'a',recovery_work_order_id:'brake',recovery_source_row_id:'report',created_by_profile_id:'planner',recovery_revision:1};
const receipt={commitment_id:'c',previous_status:null,status:'open',actor_profile_id:'planner',resolution_note:recoveryLinkNote(input),recovery_after:{asset_id:'a',work_order_id:'brake',source_row_id:'report',revision:1}};
const valid=(r,ev,scope=hash('b'),source=hash('c'))=>Boolean(findRecoveryLinkReceipt(r,ev,scope,source));
test('same asset does not select an order without explicit human validation',()=>{
  assert.equal(selectRecoveryLink(evidence,{...input,orderId:undefined}),null);
  assert.equal(selectRecoveryLink(evidence,{...input,confirmLink:false}),null);
  assert.equal(selectRecoveryLink(evidence,{...input,note:'ok'}),null);
  assert.equal(selectRecoveryLink(evidence,input).id,'brake');
});
test('stale evidence, changed scope, foreign asset or order, ambiguous options fail closed',()=>{
  for(const override of [{sourceRowId:'old'},{sourceVersion:hash('d')},{assetId:'other'},{orderId:'foreign'},{orderScope:hash('d')}])assert.equal(selectRecoveryLink(evidence,{...input,...override}),null);
  assert.equal(selectRecoveryLink(null,input),null);
  assert.equal(selectRecoveryLink({...evidence,orders:[orders[1],orders[1]]},input),null);
});
test('creation receipt binds actor, original source, asset, work order, scope and revision',()=>{
  assert.equal(valid(row,[receipt]),true);
  assert.equal(valid(row,[receipt],hash('d')),false);
  assert.equal(valid(row,[receipt],hash('b'),hash('d')),false);
  for(const override of [{recovery_work_order_id:'wash'},{recovery_source_row_id:'different'},{created_by_profile_id:'other'},{recovery_revision:0}])assert.equal(valid({...row,...override},[receipt]),false);
  assert.equal(valid(row,[receipt,receipt]),false);
  assert.equal(valid(row,[{...receipt,previous_status:'open'}]),false);
  assert.equal(valid(row,[{...receipt,resolution_note:'old commitment'}]),false);
  assert.equal(valid(row,[]),false);
});
test('ordinary status updates do not supersede creation evidence',()=>{
  assert.equal(valid({...row,recovery_revision:2},[receipt,{...receipt,previous_status:'open',status:'blocked',resolution_note:'Otro motivo',recovery_after:{...receipt.recovery_after,revision:2}}]),true);
  assert.equal(displayRecoveryLinkNote(receipt.resolution_note),input.note);
});
const revised={...input,orderScope:hash('d'),note:'Revisé expresamente el nuevo alcance de la misma OT.'};
const revalidation={...receipt,previous_status:'open',status:'open',actor_profile_id:'reviewer',resolution_note:recoveryLinkNote(revised,'revalidate'),recovery_after:{...receipt.recovery_after,revision:3}};
test('explicit revalidation revives a changed scope without replacing origin or date',()=>{
  const current={...row,recovery_revision:3};
  assert.equal(valid(current,[receipt],hash('d')),false);
  assert.equal(valid(current,[revalidation,receipt],hash('d')),true);
  assert.equal(valid(current,[receipt,revalidation],hash('b')),false);
  assert.equal(valid(current,[receipt,revalidation],hash('d'),hash('e')),false);
  assert.equal(valid({...current,recovery_source_row_id:'new'},[receipt,revalidation],hash('d')),false);
});
test('legacy commitment without a creation receipt requires an explicit authorized revalidation',()=>{
  assert.equal(valid({...row,recovery_revision:3},[revalidation],hash('d')),true);
  assert.equal(valid({...row,recovery_revision:2},[revalidation],hash('d')),false);
  for(const override of [{actor_profile_id:null},{previous_status:null},{status:'done'},{previous_status:'done',status:'done'}])assert.equal(valid({...row,recovery_revision:3},[{...revalidation,...override}],hash('d')),false);
});
test('latest revalidation wins, a duplicate or malformed reserved receipt fails closed',()=>{
  const current={...row,recovery_revision:3};
  assert.equal(valid(current,[receipt,revalidation,revalidation],hash('d')),false);
  assert.equal(valid(current,[receipt,{...revalidation,resolution_note:'[RECOVERY_LINK_V2] forged'}],hash('d')),false);
  assert.equal(valid(current,[receipt,{...revalidation,recovery_after:{...revalidation.recovery_after,work_order_id:'wash'}}],hash('d')),false);
});
test('user notes cannot inject a receipt; reserved namespaces remain blocked',()=>{
  for(const note of ['[RECOVERY_LINK_V2] fake','  [RECOVERY_LINK_V1] fake','[RECOVERY_REVALIDATE_V1] fake']){
    assert.equal(isReservedRecoveryNote(note),true);
    assert.equal(selectRecoveryLink(evidence,{...input,note}),null);
    assert.throws(()=>recoveryLinkNote({...input,note}));
  }
  assert.equal(isReservedRecoveryNote('Revisé la documentación.'),false);
});
