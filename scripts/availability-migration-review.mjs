import { createHash, createHmac } from 'node:crypto';
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

export const REPO = 'juanvialcomber/v0-erpminia';
export const PROJECT = 'ttlptyheuqeotadtcbaw';
export const ENVIRONMENT = 'motil-production-migrations';
export const CANDIDATE = 'supabase/review/availability-identity-reconciliation-v1.sql';
export const BLOB = '95243151569cfa11c7c7e1e570df541dc4af8d26';
export const AUDIT_CANDIDATE = 'supabase/review/availability-preflight-data-api-v1.sql';
export const AUDIT_BLOB = '28eb96919fb05161f264351cff078396176afc31';
export const AUDIT_PROTOCOL = 'motil-preflight-metadata-v1';
const auditEndpoint = 'https://' + PROJECT + '.supabase.co/rest/v1/rpc/motil_preflight_catalog_v1';
const root = new URL('../', import.meta.url);
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^\d{14}$/;
const check = (condition, message) => { if (!condition) throw new Error(message); };
export function blobHash(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}
export function candidate() {
  const bytes = readFileSync(new URL(CANDIDATE, root));
  check(blobHash(bytes) === BLOB, 'Candidate changed: new review required');
  return bytes;
}

export function auditCandidate() {
  const bytes=readFileSync(new URL(AUDIT_CANDIDATE,root));
  check(blobHash(bytes)===AUDIT_BLOB,'Audit transport changed: new review required');
  return bytes;
}

export function authorize({ event, repo, ref, sha, currentMain, runAttempt, stage, authorizedSha, actor, triggeringActor, environment, policies, approvals }) {
  check(event === 'workflow_dispatch' && repo === REPO && ref === 'refs/heads/main', 'Only manual runs from canonical main');
  check(shaPattern.test(sha) && sha === currentMain && sha === authorizedSha, 'Missing or stale administrator authorization for exact SHA');
  check(runAttempt === '1' && ['preflight','postcheck'].includes(stage), 'New dispatch required for each live stage');
  check(environment?.name === ENVIRONMENT && environment.can_admins_bypass === false,
    'Protected environment and disabled administrative bypass required');
  const rule = environment.protection_rules?.find(x => x.type === 'required_reviewers');
  const reviewers = rule?.reviewers?.filter(x => x.type === 'User').map(x => x.reviewer?.login?.toLowerCase()).filter(Boolean) ?? [];
  check(rule?.prevent_self_review === true && reviewers.length > 0, 'Independent named reviewers required');
  check(environment.deployment_branch_policy?.custom_branch_policies === true &&
    environment.deployment_branch_policy?.protected_branches === false, 'Exact main branch restriction required');
  check(policies?.total_count === 1 && policies.branch_policies?.length === 1 &&
    policies.branch_policies[0].name === 'main' && policies.branch_policies[0].type === 'branch', 'Environment must allow only main branch');
  const comment = 'MOTIL ' + PROJECT + ' ' + stage + ' ' + sha + ' ' + BLOB;
  const relevant = Array.isArray(approvals) ? approvals.filter(x => x.environments?.some(e => e.name === ENVIRONMENT && e.id === environment.id)) : [];
  check(relevant.length === 1, 'Require one unambiguous review receipt for this run');
  const approved = relevant[0];
  const login = approved?.user?.login?.toLowerCase();
  check(approved?.state === 'approved' && approved.comment?.trim() === comment &&
    login && reviewers.includes(login) && login !== actor?.toLowerCase() && login !== triggeringActor?.toLowerCase(),
    'Independent approval with exact stage, project, SHA and candidate checksum required');
  return { reviewer:login,stage,sha,project:PROJECT,candidateBlob:BLOB };
}

export function versionedFile(version) {
  check(versionPattern.test(version), 'Postcheck requires an exact migration version');
  const files = readdirSync(new URL('supabase/migrations/', root)).filter(f => f.startsWith(version + '_') && f.endsWith('.sql'));
  check(files.length === 1, 'No unique versioned migration in reviewed main');
  check(blobHash(readFileSync(new URL('supabase/migrations/' + files[0], root))) === BLOB,
    'Versioned migration differs from reviewed candidate');
  return files[0];
}

// The signing key never crosses the network. A short-lived HMAC binds this fixed
// source-owned endpoint to the reviewed SHA, stage, version and exact Actions run.
export async function requestCatalogReceipt({approval,version='',runId,env=process.env,fetcher=fetch,now=Date.now}={}){
  const sha=approval?.sha,stage=approval?.stage;
  check(approval?.project===PROJECT&&approval.candidateBlob===BLOB&&typeof approval.reviewer==='string'&&approval.reviewer.length>0&&
    shaPattern.test(sha??'')&&['preflight','postcheck'].includes(stage)&&
    ((stage==='preflight'&&version==='')||(stage==='postcheck'&&versionPattern.test(version)))&&
    typeof runId==='string'&&/^[1-9][0-9]{0,19}$/.test(runId),'Invalid approved audit binding');
  const publishableKey=env.MOTIL_MIGRATION_AUDIT_PUBLISHABLE_KEY, signingKey=env.MOTIL_MIGRATION_AUDIT_SIGNING_KEY;
  check(typeof publishableKey==='string'&&/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(publishableKey)&&
    typeof signingKey==='string'&&/^[0-9a-f]{64}$/.test(signingKey),'No approved restricted audit capability');
  const epoch=Math.floor(now()/1000);
  check(Number.isSafeInteger(epoch)&&epoch>0,'Invalid audit timestamp');
  const message=['motil-preflight/v1',PROJECT,sha,stage,version,runId,String(epoch)].join('|');
  const proof=createHmac('sha256',signingKey).update(message,'utf8').digest('hex');
  const body={p_sha:sha,p_stage:stage,p_version:version,p_run_id:runId,p_epoch:epoch,p_proof:proof};
  let receipt;
  try {
    const response=await fetcher(auditEndpoint,{method:'POST',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(12000),headers:{apikey:publishableKey,accept:'application/json','content-type':'application/json'},body:JSON.stringify(body)});
    check(response.ok,'Audit endpoint denied');
    const payload=await response.text();
    check(payload.length<=16384,'Audit response too large');
    receipt=JSON.parse(payload);
  } catch { throw new Error('Restricted audit request failed; no retry or fallback'); }
  const allowed=['protocol','project','sha','stage','version','runId','epoch','readOnly','metadataOnly','authorizationBound',
    'prerequisites','sourceRls','servicePrerequisites','auditExists','functionExists','auditAcl','functionAcl','functionBodySha256','versionRecorded'];
  check(receipt&&typeof receipt==='object'&&!Array.isArray(receipt)&&Object.keys(receipt).length===allowed.length&&
    allowed.every(k=>Object.hasOwn(receipt,k))&&receipt.protocol===AUDIT_PROTOCOL&&receipt.project===PROJECT&&
    receipt.sha===sha&&receipt.stage===stage&&receipt.version===version&&receipt.runId===runId&&receipt.epoch===epoch,
    'Audit receipt binding unverified');
  check(['readOnly','metadataOnly','authorizationBound','prerequisites','sourceRls','servicePrerequisites','auditExists','functionExists','auditAcl','functionAcl']
    .every(k=>typeof receipt[k]==='boolean')&&(receipt.functionBodySha256===null||/^[0-9a-f]{64}$/.test(receipt.functionBodySha256))&&
    (receipt.versionRecorded===null||typeof receipt.versionRecorded==='boolean'),'Invalid metadata-only receipt');
  return receipt;
}

export function assessCatalog(data, stage, expectedBody) {
  check(data.protocol === AUDIT_PROTOCOL && data.project === PROJECT && data.stage === stage && data.readOnly === true && data.metadataOnly === true && data.authorizationBound === true && data.prerequisites === true &&
    data.sourceRls === true && data.servicePrerequisites === true, 'Live metadata or restricted capability not certified');
  if (stage === 'preflight') {
    check(data.auditExists === false && data.functionExists === false, 'Unexpected existing migration objects: reconcile first');
  } else if (stage === 'postcheck') {
    check(data.auditExists === true && data.functionExists === true && data.auditAcl === true &&
      data.functionAcl === true && data.versionRecorded === true && typeof expectedBody === 'string' && data.functionBodySha256 === createHash('sha256').update(expectedBody,'utf8').digest('hex'), 'Postcheck failed: version, body or grants differ');
  } else throw new Error('Unknown stage');
  return {stage,result:'PASS_METADATA_ONLY',sourceRls:true,servicePrerequisites:true,auditExists:data.auditExists,functionExists:data.functionExists,versionRecorded:data.versionRecorded};
}
const summary = message => {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n');
};
async function api(path) {
  const r = await fetch('https://api.github.com/repos/' + REPO + path, {
    headers:{authorization:'Bearer ' + process.env.GH_TOKEN,accept:'application/vnd.github+json'},
    signal:AbortSignal.timeout(10000),redirect:'error'
  });
  check(r.ok, 'GitHub approval evidence unavailable');
  return r.json();
}
async function verifyApproval(stage,version) {
  check(process.env.GH_TOKEN && /^\d+$/.test(process.env.GITHUB_RUN_ID ?? ''), 'GitHub run identity unavailable');
  const [mainRef,environment,policies,approvals] = await Promise.all([
    api('/git/ref/heads/main'),api('/environments/' + ENVIRONMENT),
    api('/environments/' + ENVIRONMENT + '/deployment-branch-policies'),
    api('/actions/runs/' + process.env.GITHUB_RUN_ID + '/approvals')
  ]);
  const receipt = authorize({event:process.env.GITHUB_EVENT_NAME,repo:process.env.GITHUB_REPOSITORY,ref:process.env.GITHUB_REF,
    sha:process.env.GITHUB_SHA,currentMain:mainRef.object?.sha,runAttempt:process.env.GITHUB_RUN_ATTEMPT,
    stage,authorizedSha:process.env.MOTIL_MIGRATION_AUTHORIZED_SHA,actor:process.env.GITHUB_ACTOR,
    triggeringActor:process.env.GITHUB_TRIGGERING_ACTOR,environment,policies,approvals});
  if (stage === 'postcheck') versionedFile(version);
  return receipt;
}
async function main() {
  const command = process.argv[2];
  const bytes = candidate();
  auditCandidate();
  if (command === 'plan') {
    summary('REVIEW ONLY: ' + PROJECT + ' | candidate ' + BLOB + ' | audit transport ' + AUDIT_BLOB + ' | no database access or migration application');
    return;
  }
  check(['authorize','inspect'].includes(command), 'Unknown command');
  const stage = process.env.MIGRATION_STAGE, version = process.env.MIGRATION_VERSION ?? '';
  const approval = await verifyApproval(stage,version);
  summary('Administrative receipt: ' + JSON.stringify(approval));
  if (command === 'authorize') return;
  const data=await requestCatalogReceipt({approval,version,runId:process.env.GITHUB_RUN_ID});
  const body = bytes.toString('utf8').match(/as \$\$([\s\S]*?)\$\$;/i)?.[1];
  check(typeof body === 'string', 'Candidate body unavailable');
  summary(JSON.stringify(assessCatalog(data,stage,body)));
  summary('Not an activation certificate: writer inventory, actual role matrix, database advisors and authenticated QA remain separate gates.');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => { console.error('HOLD: ' + (error instanceof SyntaxError || error instanceof TypeError || error instanceof URIError ? 'Invalid verification response' : error.message)); process.exitCode=1; });
}
