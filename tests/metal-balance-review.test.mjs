import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileMetalBalance } from '../lib/production/metal-balance-review.mjs';
const headers=['FECHA','DIA','TURNOS','Tratado [TMS]','Ley Cabeza [%]','Ley Concentrado [%]','Ley Relave [%]','Recup Teorica [%]'];
const row=(rowIndex,date,shift,tons,head='1,74',conc='20,73',tail='0,24',rec='87,22')=>({rowIndex,candidateDate:date||null,cells:[date||'',date?'Viernes':'',shift,tons,head,conc,tail,rec]});
const total=(index,tons,date='')=>({rowIndex:index,candidateDate:date||null,cells:[date,'','',tons,'','','','']});
const doc=(rows,patch={})=>({id:'a',sha256:'a',messageId:1,sourceGroup:'p',sentDate:'2026-12-06',sentAt:'2026-12-07T01:00:00Z',tables:[{kind:'balance',tableIndex:0,headers,rows}],...patch});
const run=(docs)=>reconcileMetalBalance(docs,'2026-12');
test('shared date is a candidate only, adjacent A/B stays separate and subtotal is exact',()=>{const v=run([doc([row(0,'2026-12-04','A','222,005'),row(1,'','B','216,790','1,69','22,72','0,21','88,39'),total(2,'438,795')])]);assert.equal(v.turns.length,2);assert.equal(v.turns[1].date,'2026-12-04');assert.equal(v.turns[1].latest.values.treatedTms,216.790);assert.equal(v.turns[1].latest.derivedRecovery,88.39);assert.ok(v.turns[1].issues.includes('fecha compartida candidata'));assert.equal(v.checks[0].status,'arithmetic_match');assert.equal(v.checks[0].deltaTms,0);assert.equal(v.publicationAllowed,false);});
test('old versions never add to current turn; conflicts and exact evidence remain',()=>{const a=doc([row(0,'2026-12-04','A','200,000')]),b=doc([row(0,'2026-12-04','A','201,000')],{id:'b',sha256:'b',messageId:2,sentAt:'2026-12-08T01:00:00Z'});const v=run([b,a,a]);assert.equal(v.turns[0].versions.length,2);assert.equal(v.turns[0].latest.values.treatedTms,201);assert.ok(v.turns[0].issues.includes('versiones con diferencias'));assert.equal(v.turns[1].latest,null);});
test('same values on different turns are flagged, not merged or counted as proven',()=>{const v=run([doc([row(0,'2026-12-04','A','222,005'),row(1,'','B','222,005')])]);assert.equal(v.turns.length,2);assert.ok(v.turns.every(t=>t.issues.includes('misma medición en otro turno')));});
test('no date imputation across totals, gaps, future rows or conflicting explicit dates',()=>{const v=run([doc([row(0,'2026-12-04','A','222,005'),total(1,'222,005'),row(2,'','B','100'),row(3,'2026-12-07','A','200'),row(4,'2026-12-05','B','100')])]);assert.equal(v.unresolved.length,2);assert.ok(v.turns.some(t=>t.date==='2026-12-05'&&t.shift==='B'&&t.issues.includes('fecha A/B contradictoria')));assert.ok(!v.turns.some(t=>t.date==='2026-12-07'));});
test('incomplete values and localized formula errors stay visible, no zero or false approval',()=>{const v=run([doc([row(0,'2026-12-04','A','', '1,74','20,73','0,24','#¡DIV/0!'),total(1,'0')])]);assert.equal(v.turns[0].latest.values.treatedTms,null);assert.ok(v.turns[0].issues.includes('error de fórmula'));assert.equal(v.checks[0].status,'coverage_review');assert.equal(v.publicationAllowed,false);});
test('nonzero discrepancy and ambiguous dated subtotal are distinct',()=>{const v=run([doc([row(0,'2026-12-04','A','222,005'),total(1,'218,295'),row(2,'2026-12-05','A','100'),total(3,'100','2026-12-07')])]);assert.equal(v.checks[0].deltaTms,3.71);assert.equal(v.checks[0].status,'mismatch');assert.equal(v.checks[1].status,'role_review');});
test('different authorized source streams never reconcile against each other',()=>{const rows=[row(0,'2026-12-04','A','222,005')];const v=run([doc(rows),doc(rows,{id:'b',sourceGroup:'other',messageId:2})]);assert.equal(v.turns.length,4);assert.equal(new Set(v.turns.map(t=>t.sourceSeries)).size,2);assert.ok(v.turns.filter(t=>t.latest).every(t=>t.versions.length===1));});

test('an omitted numeric shift subcolumn never shifts tonnage and assays into false facts',()=>{
  const invalid=row(0,'2026-12-04','A','210,000');
  invalid.cells.splice(3,0,'4');
  const result=run([doc([invalid,total(1,'210,000')])]);
  assert.equal(result.turns.length,0);
  assert.equal(result.unresolved[0].reason,'columnas desplazadas');
  assert.equal(result.checks[0].status,'coverage_review');
  assert.equal(result.checks[0].sumTms,null);
});
test('duplicated roles and merged A/B rows are held for original review',()=>{
  const ambiguous=doc([row(0,'2026-12-04','A','210,000')]);
  ambiguous.tables[0].headers=[...headers,'Ley Cabeza [%]'];
  assert.equal(run([ambiguous]).unresolved[0].reason,'estructura sin columnas inequívocas');
  const combined=row(0,'2026-12-04','A/B','210,000');
  const result=run([doc([combined])]);
  assert.equal(result.turns.length,0);
  assert.equal(result.unresolved[0].reason,'turnos A/B combinados en una fila');
});
test('formula-only placeholders never create a measured turn or lend a date to another row',()=>{
  const placeholder=row(0,'2026-12-04','A','','','','','#DIV/0!');
  const result=run([doc([placeholder,row(1,'','B','210,000')])]);
  assert.equal(result.turns.length,0);
  assert.equal(result.unresolved.length,2);
  assert.equal(result.unresolved[0].reason,'plantilla con error de fórmula sin mediciones');
  assert.equal(result.unresolved[1].reason,'fecha de turno no resuelta');
  assert.equal(result.publicationAllowed,false);
});
test('a truncated extraction cannot certify subtotal coverage even if visible arithmetic matches',()=>{
  const result=run([doc([row(0,'2026-12-04','A','210,000'),total(1,'210,000')],{partialDueToLimits:true})]);
  assert.equal(result.checks[0].status,'coverage_review');
  assert.ok(result.turns[0].issues.includes('extracción parcial por límites'));
  assert.equal(result.publicationAllowed,false);
});
