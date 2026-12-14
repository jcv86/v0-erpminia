import type { SupabaseClient } from '@supabase/supabase-js';
import { LAPATAGUA_ORGANIZATION_ID } from '@/lib/api/lapatagua-eecc-portal';
import {
  CARPETA_ARRANQUE_DOCUMENTS,
  formatRutDisplay,
  normalizeRutDigits,
} from '@/lib/carpeta-arranque';

export { normalizeRutDigits } from '@/lib/carpeta-arranque';

const SESSION_COOKIE_VERSION = 2;
const DEFAULT_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
export const SUBCONTRACTOR_SESSION_COOKIE = 'subcontractor_token';

export interface SubcontractorSessionUser {
  session_id: string;
  rut: string;
  eecc_id: string;
  account_revision: string;
  eecc_name?: string;
  contacto_email?: string;
}

export interface SubcontractorSessionPayload {
  user: SubcontractorSessionUser;
  role: 'subcontratista';
  session_token: string;
  issued_at: number;
  expires_at: number;
  version: number;
}

export interface PortalEeccRecord {
  id: string;
  name: string;
  rut: string;
  representative: string;
  email: string;
  phone: string;
  is_active: boolean;
  notes: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PortalCarpetaDocument {
  id: string;
  slot_index: number;
  documento_nombre: string;
  file_name: string | null;
  file_path: string | null;
  file_size_bytes: number | null;
  uploaded_at: string | null;
  l1_status: 'cumple' | 'no_cumple' | null;
  l1_observaciones: string | null;
  l1_reviewed_at: string | null;
  l2_status: 'cumple' | 'no_cumple' | null;
  l2_observaciones: string | null;
  l2_reviewed_at: string | null;
}

export interface PortalCarpetaRecord {
  id: string;
  empresa_nombre: string;
  empresa_rut: string | null;
  contacto_email: string | null;
  status: string;
  submitted_at: string | null;
  created_at: string;
  updated_at?: string | null;
  compliance_period: string | null;
  carpeta_documentos: PortalCarpetaDocument[];
}

export interface PortalSessionState {
  rut: string;
  rut_display: string;
  eecc: PortalEeccRecord | null;
  eecc_list: PortalEeccRecord[];
  carpeta: PortalCarpetaRecord | null;
  docs: PortalCarpetaDocument[];
  required_documents: string[];
  uploaded_count: number;
  total_documents: number;
  can_upload: boolean;
  warning?: string | null;
}

function getSessionSecret() {
  const secret = process.env.SUBCONTRACTOR_SESSION_SECRET ||
    process.env.AUTH_COOKIE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret ? `motil:eecc-portal:v2:${secret}` : null;
}

function toBase64Url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString('base64url');
}

function fromBase64Url(value: string) {
  return new Uint8Array(Buffer.from(value, 'base64url'));
}

async function importHmacKey(secret: string) {
  return globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function isSessionPayload(value: unknown): value is SubcontractorSessionPayload {
  if (!value || typeof value !== 'object') return false;

  const payload = value as Partial<SubcontractorSessionPayload>;
  return (
    payload.version === SESSION_COOKIE_VERSION &&
    payload.role === 'subcontratista' &&
    typeof payload.session_token === 'string' &&
    typeof payload.issued_at === 'number' &&
    typeof payload.expires_at === 'number' &&
    !!payload.user?.session_id &&
    !!payload.user?.eecc_id &&
    !!payload.user?.account_revision &&
    !!payload.user?.rut
  );
}

export function buildSubcontractorSessionPayload(input: {
  rut: string;
  eeccId: string;
  accountRevision: string;
  eeccName?: string;
  contactoEmail?: string;
  sessionId?: string;
  maxAgeSeconds?: number;
}): SubcontractorSessionPayload {
  const now = Date.now();

  return {
    user: {
      session_id: input.sessionId || crypto.randomUUID(),
      rut: normalizeRutDigits(input.rut),
      eecc_id: input.eeccId,
      account_revision: input.accountRevision,
      eecc_name: input.eeccName,
      contacto_email: input.contactoEmail,
    },
    role: 'subcontratista',
    session_token: crypto.randomUUID(),
    issued_at: now,
    expires_at: now + (input.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS) * 1000,
    version: SESSION_COOKIE_VERSION,
  };
}

export async function createSubcontractorCookieValue(payload: SubcontractorSessionPayload) {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error('Subcontractor session signing key is not configured');
  }

  const json = JSON.stringify(payload);
  const data = new TextEncoder().encode(json);
  const key = await importHmacKey(secret);
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, data);

  return `${toBase64Url(data)}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySubcontractorCookieValue(token?: string | null) {
  if (!token) return null;

  const secret = getSessionSecret();
  if (!secret) return null;

  const [encodedPayload, encodedSignature] = token.split('.');
  if (!encodedPayload || !encodedSignature || token.split('.').length !== 2) return null;

  try {
    const payloadBytes = fromBase64Url(encodedPayload);
    const signatureBytes = fromBase64Url(encodedSignature);
    const key = await importHmacKey(secret);
    const valid = await globalThis.crypto.subtle.verify('HMAC', key, signatureBytes, payloadBytes);

    if (!valid) return null;

    const parsed = safeJsonParse<unknown>(new TextDecoder().decode(payloadBytes));
    if (!isSessionPayload(parsed)) return null;

    if (parsed.expires_at <= Date.now()) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function findPortalAccount(supabase: SupabaseClient, rut: string, session?: SubcontractorSessionUser) {
  let accountQuery = supabase.from('eecc_portal_accounts')
    .select('eecc_id, folder_id, revision' + (session ? '' : ', password_hash'))
    .eq('rut', rut)
    .eq('enabled', true);
  if (session) {
    accountQuery = accountQuery.eq('eecc_id', session.eecc_id).eq('revision', session.account_revision);
  }
  const { data, error } = await accountQuery.maybeSingle<{
    eecc_id: string;
    folder_id: string;
    revision: string;
    password_hash?: string;
  }>();
  if (error) throw error;
  return data;
}

export async function findActivePortalCompany(
  supabase: SupabaseClient,
  eeccId: string,
) {
  const { data, error } = await supabase
    .from('eecc')
    .select('id, name, rut, representative, email, phone, is_active, notes, created_by, created_at, updated_at')
    .eq('organization_id', LAPATAGUA_ORGANIZATION_ID)
    .eq('id', eeccId)
    .eq('is_active', true)
    .maybeSingle<PortalEeccRecord>();
  if (error) throw error;
  return data;
}

export function currentCompliancePeriod() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return `${year}-${month}-01`;
}

async function loadPortalCarpeta(
  supabase: SupabaseClient,
  rut: string,
  folderId: string,
  compliancePeriod = currentCompliancePeriod()
): Promise<PortalCarpetaRecord | null> {
  const { data, error } = await supabase
    .from('carpetas_arranque')
    .select(`
      id, empresa_nombre, empresa_rut, contacto_email, status, submitted_at, created_at, updated_at, compliance_period,
      carpeta_documentos (
        id, slot_index, documento_nombre, file_name, file_path, file_size_bytes,
        uploaded_at, l1_status, l1_observaciones, l1_reviewed_at, l2_status, l2_observaciones, l2_reviewed_at
      )
    `)
    .eq('id', folderId)
    .eq('organization_id', LAPATAGUA_ORGANIZATION_ID)
    .eq('compliance_period', compliancePeriod)
    .limit(1);

  if (error) {
    throw error;
  }

  const found = (data || []).find((row) => normalizeRutDigits(row.empresa_rut) === rut);
  if (!found) return null;

  return {
    id: found.id,
    empresa_nombre: found.empresa_nombre || '',
    empresa_rut: found.empresa_rut || null,
    contacto_email: found.contacto_email || null,
    status: found.status || 'pendiente',
    submitted_at: found.submitted_at || null,
    created_at: found.created_at,
    updated_at: found.updated_at || null,
    compliance_period: found.compliance_period || null,
    carpeta_documentos: (found.carpeta_documentos || []).map((doc: any) => ({
      id: doc.id,
      slot_index: doc.slot_index,
      documento_nombre: doc.documento_nombre,
      file_name: doc.file_name || null,
      file_path: doc.file_path || null,
      file_size_bytes: doc.file_size_bytes || null,
      uploaded_at: doc.uploaded_at || null,
      l1_status: doc.l1_status || null,
      l1_observaciones: doc.l1_observaciones || null,
      l1_reviewed_at: doc.l1_reviewed_at || null,
      l2_status: doc.l2_status || null,
      l2_observaciones: doc.l2_observaciones || null,
      l2_reviewed_at: doc.l2_reviewed_at || null,
    })),
  };
}

export async function resolvePortalAccess(
  supabase: SupabaseClient,
  rut: string,
  account: { eecc_id: string; folder_id: string },
) {
  const eecc = await findActivePortalCompany(supabase, account.eecc_id);
  if (!eecc || normalizeRutDigits(eecc.rut) !== rut) return null;

  const carpeta = await loadPortalCarpeta(supabase, rut, account.folder_id);
  const warning = carpeta ? null : 'No hay una carpeta autorizada para el período actual.';
  return { eecc, carpeta, warning };
}

export async function resolvePortalSession(supabase: SupabaseClient, user: SubcontractorSessionUser) {
  const account = await findPortalAccount(supabase, user.rut, user);
  return account ? resolvePortalAccess(supabase, user.rut, account) : null;
}

export function summarizePortalSession(
  rutValue: string,
  eeccList: PortalEeccRecord[],
  carpeta: PortalCarpetaRecord | null,
  warning?: string | null
): PortalSessionState {
  const uploadedDocs = carpeta?.carpeta_documentos?.filter((doc) => Boolean(doc.file_name)) || [];
  return {
    rut: normalizeRutDigits(rutValue),
    rut_display: formatRutDisplay(rutValue),
    eecc: eeccList.find((item) => item.is_active) || eeccList[0] || null,
    eecc_list: eeccList,
    carpeta,
    docs: carpeta?.carpeta_documentos || [],
    required_documents: CARPETA_ARRANQUE_DOCUMENTS,
    uploaded_count: uploadedDocs.length,
    total_documents: CARPETA_ARRANQUE_DOCUMENTS.length,
    can_upload: Boolean(carpeta),
    warning: warning || null,
  };
}
