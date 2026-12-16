import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeGanttSource} from '../lib/gerencia/gantt-live-evidence.mjs';
test('Gantt source cutoff is bounded by the operational day',()=>{
 const row={source_file:'fixture.xlsx',period_start:'2026-12-01',period_end:'2026-12-13'};
 assert.deepEqual(summarizeGanttSource([row],null,'2026-12-12'),{state:'conflict',file:null,start:null,end:null});
 assert.deepEqual(summarizeGanttSource([row],null,'2026-12-13'),{state:'available',file:row.source_file,start:row.period_start,end:row.period_end});
 assert.equal(summarizeGanttSource([],null,'2026-12-12').state,'missing');
 assert.equal(summarizeGanttSource([row],true,'2026-12-12').state,'unavailable');
 assert.equal(summarizeGanttSource([row],null).state,'available');
 // Both source readers must supply the same operational day. Preserve the
 // existing authorization tests and the existing balance cutoff.
 const loader=readFileSync(new URL('../lib/gerencia/gantt-live-evidence.ts',import.meta.url),'utf8');
 assert.match(loader,/summarizeGanttSource\(d\s*\?\s*\[d\]\s*:\s*\[\]\s*,\s*null\s*,\s*day\s*\)/);
 assert.match(loader,/summarizeGanttSource\(statistics\.value\.data\s*,\s*statistics\.value\.error\s*,\s*day\s*\)/);
});
