import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash,createHmac } from 'node:crypto';
import { REPO, PROJECT, ENVIRONMENT, BLOB, candidate, auditCandidate, AUDIT_PROTOCOL, authorize, requestCatalogReceipt, assessCatalog } from '../scripts/availability-migration-review.mjs';

const sha='a'.repeat(40);
const review = () => ({
  event:'workflow_dispatch',repo:REPO,ref:'refs/heads/main',sha,currentMain:sha,runAttempt:'1',stage:'preflight',
  authorizedSha:sha,actor:'operator',triggeringActor:'operator',
  environment:{id:1,name:ENVIRONMENT,can_admins_bypass:false,protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{type:'User',reviewer:{login:'admin'}}]}],
    deployment_branch_policy:{custom_branch_policies:true,protected_branches:false}},
  policies:{total_count:1,branch_policies:[{type:'branch',name:'main'}]},
  approvals:[{state:'approved',user:{login:'admin'},environments:[{id:1,name:ENVIRONMENT}],comment:'MOTIL '+PROJECT+' preflight '+sha+' '+BLOB}]
});
test('pinned candidate and workflow explicitly exclude production writes',()=>{
  assert.ok(candidate().length > 1000);assert.ok(auditCandidate().length>1000);
  const workflow=readFileSync(new URL('../.github/workflows/availability-migration-review.yml',import.meta.url),'utf8');
  assert.match(workflow,/environment: motil-production-migrations/);
  assert.match(workflow,/github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(workflow,/db push|SUPABASE_SERVICE_ROLE_KEY|VERCEL_TOKEN|apply_migration/);
  assert.ok(workflow.indexOf('mjs authorize') < workflow.indexOf('secrets.MOTIL_MIGRATION_AUDIT_SIGNING_KEY'));
  assert.doesNotMatch(workflow,/MOTIL_MIGRATION_READONLY_DATABASE_URL|PGPASSWORD|psql/);
});
test('exact independent approval, scope and main required; deny self-review or replay',()=>{
  assert.equal(authorize(review()).reviewer,'admin');
  for(const patch of [{event:'pull_request'},{repo:'other/repo'},{ref:'refs/heads/other'},{currentMain:'b'.repeat(40)},
    {authorizedSha:''},{runAttempt:'2'},{actor:'admin'},{triggeringActor:'admin'},{approvals:[]},
    {approvals:[{...review().approvals[0],comment:'Approved'}]},{approvals:[{...review().approvals[0],user:{login:'someone'}}]},
    {policies:{total_count:1,branch_policies:[{name:'*',type:'branch'}]}}]) assert.throws(()=>authorize({...review(),...patch}));
  const missing=review();missing.environment.protection_rules=[];assert.throws(()=>authorize(missing));
  const bypass=review();bypass.environment.protection_rules[0].prevent_self_review=false;assert.throws(()=>authorize(bypass));
  const adminBypass=review();adminBypass.environment.can_admins_bypass=true;assert.throws(()=>authorize(adminBypass));
});
const before={protocol:AUDIT_PROTOCOL,project:PROJECT,sha,stage:'preflight',version:'',runId:'42',epoch:1797031000,readOnly:true,metadataOnly:true,authorizationBound:true,prerequisites:true,sourceRls:true,servicePrerequisites:true,auditExists:false,functionExists:false,auditAcl:false,functionAcl:false,functionBodySha256:null,versionRecorded:null};
const env={MOTIL_MIGRATION_AUDIT_PUBLISHABLE_KEY:'sb_publishable_synthetic_example_key_123456789',MOTIL_MIGRATION_AUDIT_SIGNING_KEY:'a'.repeat(64)};
const options={approval:authorize(review()),runId:'42',env,now:()=>1797031000000};
test('signed audit request uses only the fixed Data API endpoint and never sends the reusable key',async()=>{
  let calls=0;const r=await requestCatalogReceipt({...options,fetcher:async(url,o)=>{
    calls++;assert.equal(url,'https://'+PROJECT+'.supabase.co/rest/v1/rpc/motil_preflight_catalog_v1');assert.equal(o.method,'POST');assert.equal(o.redirect,'error');
    assert.equal(o.headers.apikey,env.MOTIL_MIGRATION_AUDIT_PUBLISHABLE_KEY);assert.equal(o.headers.authorization,undefined);
    assert.equal(JSON.stringify(o).includes(env.MOTIL_MIGRATION_AUDIT_SIGNING_KEY),false);
    const b=JSON.parse(o.body);assert.deepEqual(b,{p_sha:sha,p_stage:'preflight',p_version:'',p_run_id:'42',p_epoch:1797031000,p_proof:createHmac('sha256',env.MOTIL_MIGRATION_AUDIT_SIGNING_KEY).update(['motil-preflight/v1',PROJECT,sha,'preflight','','42','1797031000'].join('|')).digest('hex')});
    return Response.json(before);
  }});assert.deepEqual(r,before);assert.equal(calls,1);
});
test('missing/privileged keys and invalid scope cannot make network calls',async()=>{
  let calls=0;const fetcher=async()=>{calls++;throw Error('unexpected')};
  for(const patch of [{env:{}},{env:{...env,MOTIL_MIGRATION_AUDIT_PUBLISHABLE_KEY:'sb_secret_fake'}},{env:{...env,MOTIL_MIGRATION_AUDIT_SIGNING_KEY:'short'}},{approval:{...options.approval,sha:'bad'}},{approval:{...options.approval,project:'elsewhere'}},{runId:'0'},{version:'20261211000000'}])
    await assert.rejects(requestCatalogReceipt({...options,...patch,fetcher}));
  assert.equal(calls,0);
});
test('receipt rejects wrong identity, stale run, extra data and denial without retry',async()=>{
  for(const v of [{...before,project:'other'},{...before,sha:'b'.repeat(40)},{...before,runId:'43'},{...before,epoch:before.epoch-1},{...before,extra:'data'},{...before,metadataOnly:'true'}]){
    let n=0;await assert.rejects(requestCatalogReceipt({...options,fetcher:async()=>{n++;return Response.json(v)}}),/receipt/i);assert.equal(n,1);
  }
  let n=0;await assert.rejects(requestCatalogReceipt({...options,fetcher:async()=>{n++;throw Error('sensitive provider detail')}}),/^Error: Restricted audit request failed; no retry or fallback$/);assert.equal(n,1);
});
test('catalog check is metadata-only and refuses partial migration',()=>{
  assert.equal(assessCatalog(before,'preflight','body').result,'PASS_METADATA_ONLY');
  for(const patch of [{servicePrerequisites:false},{auditExists:true},{metadataOnly:false},{authorizationBound:false},{readOnly:false}])assert.throws(()=>assessCatalog({...before,...patch},'preflight','body'));
  const after={...before,stage:'postcheck',version:'20261211000000',auditExists:true,functionExists:true,auditAcl:true,functionAcl:true,versionRecorded:true,functionBodySha256:createHash('sha256').update('body').digest('hex')};
  assert.equal(assessCatalog(after,'postcheck','body').versionRecorded,true);
  for(const patch of [{versionRecorded:false},{functionBodySha256:'0'.repeat(64)},{functionAcl:false},{auditAcl:false},{readOnly:false}])assert.throws(()=>assessCatalog({...after,...patch},'postcheck','body'));
});
