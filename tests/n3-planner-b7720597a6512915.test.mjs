import test from 'node:test';
import assert from 'node:assert/strict';
const m=await import(process.env.N3_PLANNER_BASELINE==='1'?"file:///tmp/n3-preflight/base/lib/procurement/supply-need-eligibility.mjs":"../lib/procurement/supply-need-eligibility.mjs");
const cases=JSON.parse("[{\"args\":[{\"work_order_id\":\"wo-1\",\"organization_id\":\"org-1\",\"supply_status\":\"open\",\"shortage_lines\":\"Infinity\"},{\"id\":\"wo-1\",\"organization_id\":\"org-1\",\"status\":\"open\"}],\"expected\":\"review\",\"baseline_fail\":true},{\"args\":[{\"work_order_id\":\"wo-1\",\"organization_id\":\"org-1\",\"supply_status\":\"open\",\"shortage_lines\":2},{\"id\":\"wo-1\",\"organization_id\":\"org-1\",\"status\":\"open\"}],\"expected\":\"active\",\"baseline_fail\":false}]");
for (const [i,c] of cases.entries()) test('case '+(i+1),async()=>assert.deepEqual(await m["supplyNeedDisposition"](...c.args),c.expected));
