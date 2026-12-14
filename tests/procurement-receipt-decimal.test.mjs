import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { receiptQuantityError } from '../lib/procurement/receipt-quantities.mjs';

test('receipt quantities remain exact in millionths without floating-point tolerance', () => {
  for (const [received, accepted, rejected] of [['0.25','0.25','0'],['1.5','1.25','0.25'],['2.75','2.75','0'],['0.000001','0.000001','0'],['0.3','0.1','0.2']]) {
    assert.equal(receiptQuantityError({quantity_received:received,quantity_accepted:accepted,quantity_rejected:rejected}), null);
  }
  for (const [received, accepted, rejected] of [['1','0.999999','0'],['0.0000001','0.0000001','0'],['1','2','-1'],['NaN','NaN','0'],['Infinity','Infinity','0'],['1e2','100','0'],['0','0','0']]) {
    assert.notEqual(receiptQuantityError({quantity_received:received,quantity_accepted:accepted,quantity_rejected:rejected}), null);
  }
});

test('both receipt endpoints share exact validation and both forms allow six decimals', async () => {
  for (const path of ['../app/api/procurement/receipt-inbox/route.ts','../app/api/procurement/workflow/route.ts']) {
    const s = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(s, /receiptQuantityError\(line\)/);
    assert.doesNotMatch(s, /Math\.abs\(accepted \+ rejected - received\)/);
  }
  for (const path of ['../components/procurement/procurement-receipt-inbox.tsx','../components/procurement/progressive-procurement-workflow.tsx']) {
    const s = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(s, /step="0\.000001"/);
    assert.match(s, /inputMode="decimal"/);
  }
});

test('migration preserves RPC ACL and fails closed on schema or function drift', async () => {
  const s = await readFile(new URL('../supabase/migrations/20261128154000_fix_decimal_purchase_receipts.sql', import.meta.url), 'utf8');
  assert.match(s, /public\.receive_purchase_order\(uuid,jsonb,text,uuid,text,text\)/);
  assert.match(s, /public\.receive_operational_order\(uuid,jsonb,text\)/);
  assert.match(s, /cast_count <> 3/);
  assert.match(s, /numeric_scale=6/);
  assert.match(s, /proacl IS DISTINCT FROM old_acl/);
  assert.match(s, /has_function_privilege\('authenticated'/);
  assert.match(s, /round\(accepted,6\)<>accepted/);
  assert.match(s, /round\(v_accepted,6\)<>v_accepted/);
});
