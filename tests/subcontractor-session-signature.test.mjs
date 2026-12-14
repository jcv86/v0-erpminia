import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const session = readFileSync('lib/subcontractor-session.ts', 'utf8');
test('subcontractor cookies can never be issued unsigned',()=> {
 assert.match(session,/throw new Error\('Subcontractor session signing key is not configured'\)/);
 assert.doesNotMatch(session,/return JSON\.stringify\(payload\)/);
});
test('unsigned legacy cookies and malformed token shapes fail closed',()=> {
 assert.match(session,/if \(!secret\) return null;/);
 assert.match(session,/token\.split\('\.'\)\.length !== 2/);
 assert.doesNotMatch(session,/legacyPayload/);
});
test('portal passwords use independently salted hashes and reject missing or incorrect credentials', async () => {
 const { hashPortalCredential, verifyPortalCredential } = await import('../lib/api/lapatagua-eecc-portal.ts');
 const sample = 'synthetic password for a unit test';
 const hash = await hashPortalCredential(sample);
 assert.notEqual(hash, await hashPortalCredential(sample));
 assert.equal(await verifyPortalCredential(sample, hash), true);
 assert.equal(await verifyPortalCredential('different', hash), false);
 assert.equal(await verifyPortalCredential(sample), false);
 assert.equal(await verifyPortalCredential(sample, 'invalid'), false);
 assert.doesNotMatch(session, /deriveSubcontractorPassword/);
});
