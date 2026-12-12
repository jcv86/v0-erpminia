import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
const root=process.env.N3_WORKSHOP_BASELINE==='1'?new URL('file:///tmp/n3-preflight/base/'):new URL('../',import.meta.url);
const source=readFileSync(new URL('lib/maintenance/workshop-site-scope.ts',root),'utf8');
const start='export function workshopSiteFromRoleTitle(',end='export type WorkshopAssignee';
const i=source.indexOf(start),j=source.indexOf(end,i);
assert.ok(i>=0&&j>i&&source.indexOf(start,i+1)===-1);
const region=source.slice(i,j).trimEnd().replace(/^export /,'');
const classify=runInNewContext(stripTypeScriptTypes(region,{mode:'strip'})+'\nworkshopSiteFromRoleTitle',{}, {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
const cases=[['MECANICO DON JAIME','Don Jaime'],['JEFE DE TALLER PEUMO','Peumo'],['TALLER SAN PEDRO','San Pedro'],['MECÁNICO PEUMO','Peumo']];
const allowed=(title,site)=>{const value=classify(title);return !value||value===site};
test('explicit workshop and mechanic labels without MINA cannot evade same-mine assignment',()=>{
 for(const [title,site] of cases){assert.equal(classify(title),site);assert.equal(allowed(title,site),true);for(const other of ['Don Jaime','Peumo','San Pedro'].filter(x=>x!==site))assert.equal(allowed(title,other),false)}
});
test('contradictory explicit mine labels fail closed rather than selecting the first mine or becoming unknown',()=>{
 for(const title of ['MECANICO MINA DON JAIME / MINA PEUMO','TALLER DON JAIME PEUMO','TALLER MINA SAN PEDRO Y MINA DON JAIME']){assert.equal(classify(title),'CONFLICT');for(const site of ['Don Jaime','Peumo','San Pedro'])assert.equal(allowed(title,site),false)}
});
test('preserve exact historical labels and the existing genuinely unclassified-person behavior',()=>{
 for(const site of ['Don Jaime','Peumo','San Pedro'])assert.equal(classify('JEFE DE TALLER MINA '+site),site);
 for(const title of [null,'','MECANICO','ASISTENTE ADMINISTRATIVO'])assert.equal(classify(title),null);
});
