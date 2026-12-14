import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../'+path, import.meta.url), 'utf8');
test('production portal checks company, folder and account revision', async () => {
  const page = await read('app/lapatagua/proveedores/page.tsx');
  const legacy = await read('app/portal/subcontratistas/page.tsx');
  const login = await read('app/api/portal/subcontratistas/login/route.ts');
  const sessions = await read('lib/subcontractor-session.ts');
  const admin = await read('app/api/eecc/[id]/portal-access/route.ts');
  assert.match(page, /<SubcontractorPortal/);
  assert.ok(legacy.includes("redirect('/lapatagua/proveedores')"));
  assert.match(login, /eecc_portal_login_attempt/);
  assert.ok(login.includes('await verifyPortalCredential(password, account?.password_hash)'));
  assert.doesNotMatch(login, /getPortalPilot|deriveSubcontractorPassword/);
  assert.ok(sessions.includes(".eq('organization_id', LAPATAGUA_ORGANIZATION_ID)"));
  assert.ok(sessions.includes(".eq('is_active', true)"));
  assert.ok(sessions.includes(".eq('id', folderId)"));
  assert.ok(sessions.includes(".eq('revision', session.account_revision)"));
  assert.ok(sessions.includes(".eq('enabled', true)"));
  assert.match(admin, /auth\.organizationId !== LAPATAGUA_ORGANIZATION_ID/);
  assert.match(admin, /auth\.user\.email\?\.trim\(\)\.toLowerCase\(\) === IAS_PORTAL_REVIEWER_EMAIL/);
  assert.match(admin, /getModuleAccessLevel\(auth\.user\.id, auth\.role, MODULE_KEYS\.LEGAL_EECC\) === 'ED'/);
  assert.match(admin, /!isAdmin && rut !== IAS_PORTAL_RUT/);
  assert.match(admin, /!context\.isAdmin\) return NextResponse\.json\(\{ error: 'Sin permiso para crear carpetas'/);
  assert.match(admin, /\.update\(\{ password_hash: await hashPortalCredential\(password\), revision: randomUUID\(\) \}\)/);
  assert.ok(admin.includes('folders.some((folder) => folder.id === body.folderId)'));
  for (const route of ['session', 'carpeta/[id]/upload-doc', 'carpeta/[id]/submit']) {
    const handler = await read(`app/api/portal/subcontratistas/${route}/route.ts`);
    assert.ok(handler.includes('await resolvePortalSession(supabase, session.user)'));
  }
});
test('internal folder detail and submission require module permission and tenant', async () => {
  for (const path of ['route.ts','submit/route.ts']) {
    const source = await read('app/api/carpeta-arranque/[id]/'+path);
    assert.match(source, /!== LAPATAGUA_ORGANIZATION_ID/);
    assert.match(source, /MODULE_KEYS.LEGAL_EECC/);
    assert.match(source, /MODULE_KEYS.HSE_DOCUMENTACION/);
    assert.match(source, path.startsWith('submit') ? /legal !== 'ED' && hse !== 'ED'/ : /legal === 'SR' && hse === 'SR'/);
  }
});
