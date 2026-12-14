import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextRequest } from 'next/server';

export const LAPATAGUA_ORGANIZATION_ID = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';

const deriveKey = promisify(scrypt);
const emptyHash = '0'.repeat(96);
const portalHashPattern = /^[0-9a-f]{96}$/;

export async function hashPortalCredential(password: string) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 32) as Buffer;
  return salt.toString('hex') + key.toString('hex');
}

export async function verifyPortalCredential(password: string, hash?: string | null) {
  if (!password || password.length > 512) return false;
  const validHash = typeof hash === 'string' && portalHashPattern.test(hash);
  const value = validHash ? hash : emptyHash;
  const key = await deriveKey(password, Buffer.from(value.slice(0, 32), 'hex'), 32) as Buffer;
  return timingSafeEqual(key, Buffer.from(value.slice(32), 'hex')) && validHash;
}

export function getPortalAttemptKey(rut: string, request: NextRequest) {
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')
    || 'unknown';
  return createHash('sha256').update(`${rut}|${ip}`).digest('hex');
}
