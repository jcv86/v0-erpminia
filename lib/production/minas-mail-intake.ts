import { createHash } from 'node:crypto';
import type { getSupabaseServerClient } from '@/lib/supabase-server';
import { extractionFileLimit, parseExtractionStatistics } from './extraction-statistics';

type Db = ReturnType<typeof getSupabaseServerClient>;
type Header = { name: string; value: string };
type Part = { partId?: string; filename?: string; mimeType?: string; body?: { attachmentId?: string; data?: string; size?: number }; parts?: Part[] };
type Message = { id: string; threadId?: string; internalDate: string; payload?: Part & { headers?: Header[] } };
type Profile = Record<string, unknown>;
type Manifest = {
  id: string; filename: string; gmail_message_id: string; attachment_index: number;
  source_sha256: string | null; source_size_bytes: number | null;
  source_cutoff_date: string | null; download_state: string; ingest_state: string;
  source_profile: Profile | null;
};

const BUCKET = 'document-intake';
const PIPELINE = 'minas_gmail_v1';
const CATALOG_VERSION = 2;
const CATALOG_MAX_BYTES = 12 * 1024 * 1024;
const CATALOG_BATCH = 12;
const CATALOG_QUERY = 'from:(@lapatagua.cl) newer_than:30d -in:spam -in:trash';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{64}$/;
const MAIL_ID = /^[0-9a-f]+$/i;
const FIELDS = 'id,filename,gmail_message_id,attachment_index,source_sha256,source_size_bytes,source_cutoff_date,download_state,ingest_state,source_profile';
const normalized = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const todayChile = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function classifyMinasAttachment(filename: string) {
  const name = normalized(filename);
  if (/^ESTADISTICAS DE PRODUCCION \d{1,2}(?: DE)? [A-Z]+ \d{4}\.XLSX$/.test(name)) return 'production';
  if (/^NUEVA STOCK AL \d{1,2}(?: DE)? [A-Z]+ \d{4}\.XLSX$/.test(name)) return 'production_stock';
  return null;
}
export function pataguaSender(headers: Header[]) {
  const from = headers.filter(h => h.name.toLowerCase() === 'from');
  if (from.length !== 1) return null;
  const value = from[0].value.trim();
  const match = /^(?:[^<>\r\n]*<)?([a-z0-9.!#$%&'*+/=?^_`{|}~-]+@lapatagua\.cl)>?$/i.exec(value);
  if (!match) return null;
  // Google adds Authentication-Results at its receiving boundary. Fail closed
  // if an aligned DMARC pass is absent; never infer authenticity from From alone.
  const authentication = headers.find(h => h.name.toLowerCase() === 'authentication-results');
  const results = authentication?.value.replace(/\r?\n[ \t]+/g, ' ') ?? '';
  const verified = /^mx\.google\.com\s*;/i.test(results)
    && /(?:^|;)\s*dmarc=pass\b[^;]*\bheader\.from=lapatagua\.cl(?=\s|;|$)/i.test(results);
  return { email: match[1].toLowerCase(), verified };
}
export function numberedAttachments(part: Part | undefined) {
  const files: Array<{ part: Part; index: number }> = [];
  const walk = (node: Part) => {
    if (node.filename && node.body) files.push({ part: node, index: files.length });
    for (const child of node.parts ?? []) walk(child);
  };
  if (part) walk(part);
  return files;
}
export function minasMailPath(org: string, hash: string) {
  if (!UUID.test(org) || !SHA.test(hash)) throw new Error('invalid_source_identity');
  return 'gmail-minas/' + org.toLowerCase() + '/' + hash + '.xlsx';
}
export function canReuseMinasManifest(row: Manifest, part: Part) {
  if (row.filename !== part.filename || row.source_size_bytes !== part.body?.size) return false;
  const profile = row.source_profile ?? {};
  if (profile.gmail_part_id !== undefined) return profile.gmail_part_id === part.partId && profile.gmail_attachment_id === (part.body?.attachmentId ?? null);
  return profile.original_gmail_attachment_hash_verified === true && SHA.test(row.source_sha256 ?? '');
}
export function minasMailConfig(env: NodeJS.ProcessEnv = process.env) {
  const org = env.MOTIL_GMAIL_ORGANIZATION_ID?.trim() ?? '';
  const mailbox = env.MOTIL_GMAIL_MAILBOX?.trim().toLowerCase() ?? '';
  const clientId = env.MOTIL_GMAIL_READONLY_CLIENT_ID;
  const clientSecret = env.MOTIL_GMAIL_READONLY_CLIENT_SECRET;
  const refreshToken = env.MOTIL_GMAIL_READONLY_REFRESH_TOKEN;
  if (!UUID.test(org) || !mailbox || !clientId || !clientSecret || !refreshToken) return null;
  return { org, mailbox, clientId, clientSecret, refreshToken };
}
class IntakeError extends Error {}
async function response<T>(url: string, signal: AbortSignal, options: RequestInit = {}) {
  const result = await fetch(url, { ...options, cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]) });
  if (!result.ok) throw new IntakeError('provider_http_' + result.status);
  return await result.json() as T;
}
async function originalInStorage(db: Db, org: string, hash: string, bytes: Buffer) {
  const path = minasMailPath(org, hash);
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: XLSX_MIME, upsert: false });
  if (error) {
    // A concurrent attempt may have uploaded the same content. Only reuse it
    // after verifying the bytes; do not overwrite an existing object.
    const stored = await db.storage.from(BUCKET).download(path);
    if (stored.error || !stored.data) throw new IntakeError('storage_unavailable');
    const previous = Buffer.from(await stored.data.arrayBuffer());
    if (previous.length !== bytes.length || sha256(previous) !== hash) throw new IntakeError('storage_hash_conflict');
  }
  return path;
}
async function patchManifest(db: Db, org: string, row: Manifest, patch: Record<string, unknown>) {
  const result = await db.from('motil_email_source_manifest').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('organization_id', org).eq('id', row.id).eq('gmail_message_id', row.gmail_message_id)
    .eq('attachment_index', row.attachment_index).eq('download_state', row.download_state)
    .eq('ingest_state', row.ingest_state).select('id').maybeSingle();
  if (result.error || !result.data) throw new IntakeError('manifest_state_changed');
}
async function existingCanonical(db: Db, org: string, hash: string) {
  const result = await db.from('production_source_documents').select('id,canonical_role,period_end,source_file,source_kind')
    .eq('organization_id', org).eq('source_file_sha256', hash).limit(2);
  if (result.error) throw new IntakeError('canonical_lookup_failed');
  return result.data ?? [];
}


type CatalogRow = { id: string; gmail_message_id: string; source_profile: Profile | null; updated_at: string };
type CatalogPart = { part: Part; index: number };
type CatalogException = { index: number | null; code: string };
type GmailReader = <T>(path: string) => Promise<T>;

// Keep the historical named-attachment indexes unchanged. Append otherwise
// unrepresented MIME parts, including externalized reply bodies.
export function numberedPataguaParts(payload: Part | undefined): CatalogPart[] {
  const named = numberedAttachments(payload);
  const extra: Part[] = [];
  const walk = (part: Part) => {
    if ((part.filename && !part.body) || (!part.filename && part.body?.attachmentId)) extra.push(part);
    for (const child of part.parts ?? []) walk(child);
  };
  if (payload) walk(payload);
  return [...named, ...extra.map((part, index) => ({ part, index: named.length + index }))];
}
export function classifyPataguaAttachment(filename: string) {
  return classifyMinasAttachment(filename) ??
    (/^REPORTE DIARIO MINA (DON JAIME|PEUMO|RAIZ DEL COBRE|SAN PEDRO)(?: |$)/.test(normalized(filename.replace(/_/g, ' ')))
      ? 'maintenance_daily_report' : 'unclassified');
}
export function prioritizePataguaMessages(ids: string[], rows: Array<Pick<CatalogRow,'gmail_message_id'|'source_profile'|'updated_at'>>) {
  const states = new Map(rows.map(row => [row.gmail_message_id, row]));
  const complete = (id: string) => {
    const profile = states.get(id)?.source_profile;
    return profile?.mail_catalog_version === CATALOG_VERSION && profile.mail_catalog_state === 'complete';
  };
  const fresh = ids.filter(id => !states.has(id) || states.get(id)?.source_profile?.mail_catalog_version !== CATALOG_VERSION);
  const pending = ids.filter(id => !complete(id) && !fresh.includes(id))
    .sort((a,b) => (states.get(a)?.updated_at ?? '').localeCompare(states.get(b)?.updated_at ?? ''));
  return { queue: [...fresh, ...pending], complete: ids.filter(complete).length };
}
function catalogPath(org: string, hash: string, kind: 'message'|'attachment') {
  if (!UUID.test(org) || !SHA.test(hash)) throw new IntakeError('invalid_source_identity');
  return 'gmail-patagua/' + org.toLowerCase() + '/' + kind + '/' + hash + (kind === 'message' ? '.json' : '.bin');
}
async function archiveCatalogBytes(db: Db, org: string, bytes: Buffer, kind: 'message'|'attachment') {
  const hash = sha256(bytes), path = catalogPath(org, hash, kind);
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/octet-stream', upsert: false });
  if (error) {
    const stored = await db.storage.from(BUCKET).download(path);
    if (stored.error || !stored.data) throw new IntakeError('storage_unavailable');
    const previous = Buffer.from(await stored.data.arrayBuffer());
    if (previous.length !== bytes.length || sha256(previous) !== hash) throw new IntakeError('storage_hash_conflict');
  }
  return { hash, path };
}
async function readCatalogRow(db: Db, org: string, messageId: string) {
  const result = await db.from('motil_email_source_manifest').select('id,gmail_message_id,source_profile,updated_at')
    .eq('organization_id',org).eq('gmail_message_id',messageId).eq('attachment_index',-1).maybeSingle();
  if (result.error) throw new IntakeError('message_manifest_lookup_failed');
  return result.data as CatalogRow | null;
}
async function ensureCatalogRow(db: Db, org: string, message: Message, sender: {email:string;verified:boolean}, received: Date, parts: CatalogPart[]) {
  const known = await readCatalogRow(db,org,message.id);
  if (known) return known;
  const result = await db.from('motil_email_source_manifest').upsert({
    organization_id:org, gmail_message_id:message.id, attachment_index:-1,
    email_sent_at:received.toISOString(), email_sender:sender.email,
    email_subject:message.payload?.headers?.find(h=>h.name.toLowerCase()==='subject')?.value ?? '',
    gmail_url:'https://mail.google.com/mail/u/0/#all/'+message.id,
    filename:parts.length ? '[email]' : '[email sin adjuntos]', mime_type:'message/rfc822',
    domain:'unclassified', download_state:'not_applicable', ingest_state:'needs_review',
    source_notes:'Correo fuente; clasificación y decisiones operacionales requieren revisión.',
    source_profile:{mail_catalog_version:CATALOG_VERSION,mail_catalog_state:'pending',sender_verified:sender.verified},
  },{onConflict:'organization_id,gmail_message_id,attachment_index',ignoreDuplicates:true});
  if (result.error) throw new IntakeError('message_manifest_insert_failed');
  const row = await readCatalogRow(db,org,message.id);
  if (!row) throw new IntakeError('message_manifest_unavailable');
  return row;
}
async function saveCatalogRow(db: Db, org: string, row: CatalogRow, profile: Profile) {
  const result = await db.from('motil_email_source_manifest').update({
    source_profile:{...(row.source_profile ?? {}),...profile}, updated_at:new Date().toISOString(),
  }).eq('organization_id',org).eq('id',row.id).eq('gmail_message_id',row.gmail_message_id)
    .eq('attachment_index',-1).eq('updated_at',row.updated_at).select('id').maybeSingle();
  if (result.error || !result.data) throw new IntakeError('message_manifest_state_changed');
}
function terminalCatalogError(error: unknown) {
  if (!(error instanceof IntakeError)) return false;
  return ['attachment_identity_invalid','manifest_identity_conflict','attachment_bytes_invalid',
    'attachment_hash_conflict','attachment_too_large','attachment_data_missing'].includes(error.message);
}
async function archiveGeneralAttachment(db: Db, org: string, message: Message, received: Date, sender: {email:string;verified:boolean}, source: CatalogPart, gmail: GmailReader) {
  const {part,index}=source, filename=part.filename || '[parte MIME '+(part.partId ?? String(index))+']';
  const size=part.body?.size;
  const validSize=typeof size==='number' && Number.isSafeInteger(size) && size>=0;
  const identity={gmail_part_id:part.partId ?? null,gmail_attachment_id:part.body?.attachmentId ?? null};
  const find=()=>db.from('motil_email_source_manifest').select(FIELDS)
    .eq('organization_id',org).eq('gmail_message_id',message.id).eq('attachment_index',index).maybeSingle();
  let known=await find();
  if (known.error) throw new IntakeError('manifest_lookup_failed');
  if (!known.data) {
    const result=await db.from('motil_email_source_manifest').upsert({
      organization_id:org,gmail_message_id:message.id,attachment_index:index,email_sent_at:received.toISOString(),
      email_sender:sender.email,email_subject:message.payload?.headers?.find(h=>h.name.toLowerCase()==='subject')?.value ?? '',
      gmail_url:'https://mail.google.com/mail/u/0/#all/'+message.id,filename,mime_type:part.mimeType ?? 'application/octet-stream',
      source_size_bytes:validSize?size:null,domain:classifyPataguaAttachment(filename),download_state:'pending',ingest_state:'source_only',
      source_profile:{pipeline:'patagua_gmail_v2',...identity,sender_verified:true,original_gmail_attachment_hash_verified:false},
    },{onConflict:'organization_id,gmail_message_id,attachment_index',ignoreDuplicates:true});
    if(result.error) throw new IntakeError('manifest_insert_failed');
    known=await find();
  }
  if(known.error || !known.data) throw new IntakeError('manifest_unavailable');
  const row=known.data as Manifest, prior=row.source_profile ?? {};
  if(row.filename!==filename || (row.source_size_bytes!==null && row.source_size_bytes!==size) ||
     (prior.gmail_part_id!==undefined && (prior.gmail_part_id!==identity.gmail_part_id || prior.gmail_attachment_id!==identity.gmail_attachment_id)))
    throw new IntakeError('manifest_identity_conflict');
  if(!validSize || !part.body || typeof part.partId!=='string') throw new IntakeError('attachment_identity_invalid');
  if(size>CATALOG_MAX_BYTES) {
    if(row.download_state==='pending') await patchManifest(db,org,row,{download_state:'unsupported',ingest_state:'needs_review',source_notes:'Adjunto excede límite automático; original disponible en Gmail.'});
    throw new IntakeError('attachment_too_large');
  }
  if(row.download_state==='downloaded' && prior.original_gmail_attachment_hash_verified===true &&
     prior.gmail_part_id===identity.gmail_part_id && prior.gmail_attachment_id===identity.gmail_attachment_id &&
     SHA.test(row.source_sha256 ?? '') && prior.storage_path===catalogPath(org,row.source_sha256!,'attachment')) return 'duplicate';
  // Preserve the existing specialized importer's state and storage contract.
  if(row.ingest_state==='prepared' || prior.pipeline===PIPELINE) throw new IntakeError('manifest_identity_conflict');
  const attachment=part.body.attachmentId
    ? await gmail<{data?:string;size?:number}>('messages/'+encodeURIComponent(message.id)+'/attachments/'+encodeURIComponent(part.body.attachmentId))
    : part.body;
  if(typeof attachment.data!=='string') throw new IntakeError('attachment_data_missing');
  const bytes=Buffer.from(attachment.data,'base64url');
  if(bytes.length!==size || bytes.length>CATALOG_MAX_BYTES) throw new IntakeError('attachment_bytes_invalid');
  const hash=sha256(bytes);
  if(row.source_sha256 && row.source_sha256!==hash) throw new IntakeError('attachment_hash_conflict');
  const original=await archiveCatalogBytes(db,org,bytes,'attachment');
  await patchManifest(db,org,row,{
    source_sha256:hash,source_size_bytes:size,download_state:'downloaded',
    ingest_state:row.ingest_state==='source_only'?'needs_review':row.ingest_state,
    source_profile:{...prior,pipeline:prior.pipeline ?? 'patagua_gmail_v2',...identity,sender_verified:true,
      original_gmail_attachment_hash_verified:true,storage_path:original.path},
    source_notes:'Original Gmail conservado; sin promoción operacional automática.',
  });
  return 'archived';
}

export async function runMinasMailIntake(db: Db) {
  const report = { status: 'not_configured', messages: 0, eligible: 0, prepared: 0, duplicate: 0, review: 0, errors: 0, partial: false, scope: 'patagua_mail', lookbackDays: 30, discovered:0, accounted:0, remaining:0, generic_archived:0, generic_duplicate:0, explicit_exceptions:0, excluded:0 };
  // Preview must never process a real mailbox against shared production data.
  if (process.env.VERCEL_ENV !== 'production') return { ...report, status: 'disabled_nonproduction' };
  const config = minasMailConfig();
  if (!config) return report;
  const org = config.org;
  const deadline = AbortSignal.timeout(24000);
  try {
    const owner = await db.from('organizations').select('id').eq('id', org).maybeSingle();
    if (owner.error || !owner.data) return { ...report, status: 'organization_unverified' };
    const token = await response<{ access_token?: string; scope?: string }>('https://oauth2.googleapis.com/token', deadline, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken, grant_type: 'refresh_token' }),
    });
    if (!token.access_token || token.scope?.trim() !== 'https://www.googleapis.com/auth/gmail.readonly') return { ...report, status: 'readonly_scope_unverified' };
    const gmail = <T>(path: string) => response<T>('https://gmail.googleapis.com/gmail/v1/users/me/' + path, deadline, { headers: { Authorization: 'Bearer ' + token.access_token } });
    const profile = await gmail<{ emailAddress?: string }>('profile');
    if (profile.emailAddress?.toLowerCase() !== config.mailbox) return { ...report, status: 'mailbox_mismatch' };
    // Bounded overlap deliberately avoids claiming a complete mailbox audit.
    // Re-scan exact message identities; retain all versions and late arrivals.
    let next: string | undefined;
    const ids = new Set<string>();
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({ q: CATALOG_QUERY, maxResults: '100' });
      if (next) params.set('pageToken', next);
      const listed = await gmail<{ messages?: Array<{ id: string }>; nextPageToken?: string }>('messages?' + params.toString());
      for (const m of listed.messages ?? []) if (MAIL_ID.test(m.id)) ids.add(m.id);
      next = listed.nextPageToken;
      if (!next) break;
    }
    report.partial = Boolean(next);
    report.discovered=ids.size;
    const known: CatalogRow[]=[];
    const allIds=[...ids];
    for(let offset=0;offset<allIds.length;offset+=50){
      const result=await db.from('motil_email_source_manifest').select('id,gmail_message_id,source_profile,updated_at')
        .eq('organization_id',org).eq('attachment_index',-1).in('gmail_message_id',allIds.slice(offset,offset+50));
      if(result.error)throw new IntakeError('message_catalog_lookup_failed');
      known.push(...(result.data ?? []) as CatalogRow[]);
    }
    const plan=prioritizePataguaMessages(allIds,known);
    report.accounted=plan.complete;
    for (const messageId of plan.queue.slice(0,CATALOG_BATCH)) {
      if (deadline.aborted) { report.partial = true; break; }
      let message: Message;
      try { message = await gmail<Message>('messages/' + encodeURIComponent(messageId) + '?format=full'); }
      catch { report.errors++; report.partial = true; continue; }
      if (message.id !== messageId) { report.errors++; report.partial = true; continue; }
      report.messages++;
      const sender = pataguaSender(message.payload?.headers ?? []);
      const received = new Date(Number(message.internalDate));
      if (!sender) { report.excluded++; continue; }
      if (!Number.isFinite(received.getTime()) || !message.payload) { report.errors++; continue; }
      const parts=numberedPataguaParts(message.payload);
      let envelope: CatalogRow;
      try { envelope=await ensureCatalogRow(db,org,message,sender,received,parts); }
      catch { report.errors++; continue; }
      if(envelope.source_profile?.mail_catalog_version===CATALOG_VERSION && envelope.source_profile.mail_catalog_state==='complete'){
        report.accounted++; continue;
      }
      let incomplete=false;
      const exceptions:CatalogException[]=[];
      const evidence:Profile={mail_catalog_version:CATALOG_VERSION,mail_catalog_state:'pending',
        gmail_thread_id:message.threadId ?? null,sender_verified:sender.verified,source_part_count:parts.length};
      if(!sender.verified){
        exceptions.push({index:null,code:'sender_authentication_unverified'});
        for(const {index} of parts)exceptions.push({index,code:'sender_authentication_unverified'});
      }else{
        try {
          const bytes=Buffer.from(JSON.stringify({id:message.id,threadId:message.threadId ?? null,internalDate:message.internalDate,payload:message.payload}),'utf8');
          if(bytes.length>CATALOG_MAX_BYTES)exceptions.push({index:null,code:'message_payload_too_large'});
          else {
            const archived=await archiveCatalogBytes(db,org,bytes,'message');
            Object.assign(evidence,{message_evidence_format:'gmail_full_payload_json',message_evidence_sha256:archived.hash,message_evidence_storage_path:archived.path});
          }
        }catch{report.errors++;incomplete=true;}
      }
      for (const source of sender.verified?parts:[]) {
        const {part,index}=source;
        const filename = part.filename ?? '';
        const domain = classifyMinasAttachment(filename);
        report.eligible++;
        if (deadline.aborted) { report.partial = true; incomplete=true; break; }
        if(!domain){
          try{
            const result=await archiveGeneralAttachment(db,org,message,received,sender,source,gmail);
            if(result==='duplicate')report.generic_duplicate++;else report.generic_archived++;
          }catch(error){
            if(terminalCatalogError(error))exceptions.push({index,code:(error as Error).message});
            else{report.errors++;incomplete=true;}
          }
          continue;
        }
        try {
          if (!part.partId || !Number.isSafeInteger(part.body?.size) || !part.body?.size) throw new IntakeError('attachment_identity_invalid');
          const profileBase = { pipeline: PIPELINE, gmail_part_id: part.partId, gmail_attachment_id: part.body.attachmentId ?? null, sender_verified: sender.verified, original_gmail_attachment_hash_verified: false };
          const find = () => db.from('motil_email_source_manifest').select(FIELDS).eq('organization_id', org)
            .eq('gmail_message_id', messageId).eq('attachment_index', index).maybeSingle();
          let known = await find();
          if (known.error) throw new IntakeError('manifest_lookup_failed');
          if (!known.data) {
            const created = await db.from('motil_email_source_manifest').upsert({
              organization_id: org, gmail_message_id: messageId, attachment_index: index, email_sent_at: received.toISOString(),
              email_sender: sender.email, email_subject: message.payload?.headers?.find(h => h.name.toLowerCase() === 'subject')?.value ?? '',
              gmail_url: 'https://mail.google.com/mail/u/0/#all/' + messageId, filename, mime_type: part.mimeType ?? XLSX_MIME,
              source_size_bytes: part.body.size, domain, download_state: 'pending', ingest_state: 'source_only', source_profile: profileBase,
            }, { onConflict: 'organization_id,gmail_message_id,attachment_index', ignoreDuplicates: true });
            if (created.error) throw new IntakeError('manifest_insert_failed');
            known = await find();
          }
          if (known.error || !known.data) throw new IntakeError('manifest_unavailable');
          const row = known.data as Manifest;
          if (!canReuseMinasManifest(row, part)) throw new IntakeError('manifest_identity_conflict');
          if (row.download_state === 'downloaded' && SHA.test(row.source_sha256 ?? '') && ['prepared','catalogued','needs_review'].includes(row.ingest_state)) {
            if (row.ingest_state === 'prepared') {
              const existing = await existingCanonical(db, org, row.source_sha256!);
              if (existing.length === 1 && existing[0].canonical_role === 'canonical' && existing[0].source_kind === 'actual' && existing[0].period_end === row.source_cutoff_date) {
                await patchManifest(db, org, row, { ingest_state: 'catalogued' });
                report.duplicate++;
              } else report.prepared++;
            } else if (row.ingest_state === 'catalogued') report.duplicate++;
            else report.review++;
            continue;
          }
          if (part.body.size > extractionFileLimit) {
            await patchManifest(db, org, row, { download_state: 'unsupported', ingest_state: 'needs_review', source_notes: 'Archivo supera límite de 4 MiB; revisar original en Gmail.' });
            report.review++; exceptions.push({index,code:'attachment_too_large'}); continue;
          }
          const attachment = part.body.attachmentId
            ? await gmail<{ data?: string; size?: number }>('messages/' + encodeURIComponent(messageId) + '/attachments/' + encodeURIComponent(part.body.attachmentId))
            : part.body;
          if (!attachment.data) throw new IntakeError('attachment_data_missing');
          const bytes = Buffer.from(attachment.data, 'base64url');
          if (bytes.length !== part.body.size || bytes.length > extractionFileLimit || !bytes.subarray(0,4).equals(Buffer.from([0x50,0x4b,0x03,0x04]))) throw new IntakeError('attachment_bytes_invalid');
          const hash = sha256(bytes);
          if (row.source_sha256 && row.source_sha256 !== hash) throw new IntakeError('attachment_hash_conflict');
          const path = await originalInStorage(db, org, hash, bytes);
          const evidence = { ...profileBase, original_gmail_attachment_hash_verified: true, storage_path: path };
          let state = 'needs_review';
          let notes = sender.verified ? 'Stock recibido; pendiente de normalización de cierres.' : 'Remitente sin autenticación DMARC alineada; revisar evidencia.';
          let cutoff: string | null = null;
          const existing = await existingCanonical(db, org, hash);
          if (existing.length === 1 && existing[0].canonical_role === 'canonical' && existing[0].source_kind === 'actual'
            && classifyMinasAttachment(existing[0].source_file) === domain) {
            state = 'catalogued'; cutoff = existing[0].period_end; notes = 'Mismo original ya registrado; sin reimportación.';
          } else if (existing.length) {
            notes = 'Hash existente con clasificación incompatible; requiere conciliación.';
          } else if (sender.verified && domain === 'production') {
            try {
              const parsed = parseExtractionStatistics(filename, bytes);
              cutoff = parsed.cutoff;
              const latest = await db.from('production_source_documents').select('period_end').eq('organization_id', org)
                .eq('canonical_role', 'canonical').ilike('source_file', 'ESTADISTICAS DE PRODUCCION %.xlsx')
                .not('period_end','is',null).order('period_end',{ascending:false}).limit(1).maybeSingle();
              if (latest.error) throw new IntakeError('canonical_cutoff_failed');
              if (cutoff > todayChile() || (latest.data?.period_end && cutoff <= latest.data.period_end)) {
                notes = 'Corte futuro, igual o anterior al vigente; requiere revisión.';
              } else { state = 'prepared'; notes = 'Original verificado y prevalidado; disponible en el importador existente.'; }
            } catch (error) {
              if (error instanceof IntakeError) throw error;
              notes = 'Formato o valores de extracción no válidos; revisar original.';
            }
          }
          await patchManifest(db, org, row, { source_sha256: hash, source_cutoff_date: cutoff, download_state: 'downloaded', ingest_state: state, source_profile: evidence, source_notes: notes });
          if (state === 'prepared') report.prepared++;
          else if (state === 'catalogued') report.duplicate++;
          else report.review++;
        } catch (error) {
          if(terminalCatalogError(error))exceptions.push({index,code:(error as Error).message});
          else{report.errors++;incomplete=true;}
        }
      }
      try {
        await saveCatalogRow(db,org,envelope,{...evidence,mail_catalog_state:incomplete?'pending':'complete',mail_catalog_exceptions:exceptions});
        report.explicit_exceptions+=exceptions.length;
        if(!incomplete)report.accounted++;
      }catch{report.errors++;}
    }
    report.remaining=Math.max(0,report.discovered-report.accounted-report.excluded);
    report.partial=report.partial || report.remaining>0;
    return { ...report, status: report.errors ? 'partial' : report.partial ? 'backlog' : report.review || report.explicit_exceptions ? 'review_required' : 'checked' };
  } catch (error) {
    return { ...report, status: error instanceof IntakeError ? error.message : 'intake_unavailable', errors: report.errors + 1, partial: true };
  }
}

export async function readPreparedMinasMail(db: Db, org: string, id: string) {
  if (!UUID.test(id)) throw new IntakeError('invalid_manifest');
  const result = await db.from('motil_email_source_manifest').select(FIELDS)
    .eq('organization_id', org).eq('id', id).eq('domain','production')
    .eq('download_state','downloaded').eq('ingest_state','prepared').maybeSingle();
  if (result.error || !result.data) throw new IntakeError('prepared_source_unavailable');
  const row = result.data as Manifest;
  const profile = row.source_profile ?? {};
  if (!row.source_sha256 || !row.source_cutoff_date || !MAIL_ID.test(row.gmail_message_id)
    || classifyMinasAttachment(row.filename) !== 'production' || profile.pipeline !== PIPELINE
    || profile.sender_verified !== true || profile.original_gmail_attachment_hash_verified !== true) throw new IntakeError('source_provenance_invalid');
  const path = minasMailPath(org, row.source_sha256);
  if (profile.storage_path !== path) throw new IntakeError('source_storage_mismatch');
  const competing = await db.from('motil_email_source_manifest').select('id').eq('organization_id',org).eq('domain','production')
    .eq('source_cutoff_date',row.source_cutoff_date).eq('ingest_state','prepared').neq('source_sha256',row.source_sha256).limit(1);
  if (competing.error || competing.data?.length) throw new IntakeError('competing_source_cutoff');
  const download = await db.storage.from(BUCKET).download(path);
  if (download.error || !download.data || download.data.size > extractionFileLimit) throw new IntakeError('source_storage_unavailable');
  const bytes = Buffer.from(await download.data.arrayBuffer());
  if (!bytes.length || bytes.length !== row.source_size_bytes || sha256(bytes) !== row.source_sha256) throw new IntakeError('source_hash_mismatch');
  return { row, bytes, filename: row.filename, reference: 'Gmail ' + row.gmail_message_id + ' · adjunto ' + row.attachment_index };
}

export async function markPreparedMinasMailImported(db: Db, org: string, row: Manifest) {
  try { await patchManifest(db, org, row, { ingest_state: 'catalogued' }); return true; } catch { return false; }
}
