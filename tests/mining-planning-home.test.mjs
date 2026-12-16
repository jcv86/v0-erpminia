import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMiningPlanningRole, miningPlanningLinks, buildMiningPlanningHome } from '../lib/dashboard/mining-planning-home.mjs';

test('resolve planning by verified cargo, not person, generic engineering or maintenance',()=>{
  assert.equal(resolveMiningPlanningRole('JEFE ING. PLA MINA'),'mining_planning_lead');
  assert.equal(resolveMiningPlanningRole('ASISTENTE INGENIERÍA Y PLANIFICACIÓN MINAS'),'mining_planning_support');
  assert.equal(resolveMiningPlanningRole('  Asistente  Ingeniería y Planificación Minas '),'mining_planning_support');
  for(const other of ['Fernando Maldonado','Javiera Iturrieta Barría','JEFE INGENIERIA Y PROYECTOS','Jefe de Planificación',null]) assert.equal(resolveMiningPlanningRole(other),null);
});

test('shortcuts fail closed and Gantt requires its actual ED permission',()=>{
  const grants={prod_operaciones:'ED',prod_topografia:'LEC',prod_sondaje_produccion:'ED',prod_sondaje_exploracion:'SR',prod_geologia:'SR',gerencia_gantt_acceptance:'LEC'};
  const links=()=>miningPlanningLinks(k=>['ED','LEC'].includes(grants[k]),k=>grants[k]==='ED').map(x=>x.label);
  assert.deepEqual(links(),['Programa mensual','Mina / Sector','Topografía','Sondaje de producción']);
  grants.gerencia_gantt_acceptance='ED';
  assert.ok(links().includes('Avance Gantt'));
  grants.prod_geologia='ED';
  assert.ok(links().includes('Geología'));
  assert.deepEqual(miningPlanningLinks(()=>false,()=>false),[]);
});

const snapshot={
  selectedDate:'2026-11-30',sourceCutoff:'2026-11-30',planDate:'2026-12-03',
  history:[{date:'2026-11-23',status:'source_balanced',adjustment:-10,needsReview:true},{date:'2026-11-30',status:'source_balanced',adjustment:null,needsReview:false}],
  balance:{status:'source_balanced',closingReported:100,independentReceiptVerified:false},
  monthlySummary:{status:'reported',cutoff:'2026-11-30',rows:[
    {key:'peumo',actual:{amount:110,unit:'TMS'},expected:{amount:100,unit:'TMS'},compliance:110,gap:10},
    {key:'don_jaime',actual:{amount:70,unit:'TMS'},expected:{amount:100,unit:'TMH'},compliance:70,gap:-30}]},
  receivedProgram:{state:'received',code:'PLAN-DRAFT',source:'program.pdf',start:'2026-12-01',end:'2026-12-31'}
};
test('daily planning keeps the original period, reported stock, adjustments and draft distinct',()=>{
  const lead=buildMiningPlanningHome(snapshot,'mining_planning_lead');
  const support=buildMiningPlanningHome(snapshot,'mining_planning_support');
  assert.equal(lead.isHistorical,true);
  assert.equal(lead.closingReported,100);
  assert.equal(lead.priorities[0].href,'/dashboard/produccion/minas?date=2026-11-23');
  assert.match(lead.priorities[0].title,/Ajuste/);
  assert.notEqual(lead.priorities[0].detail,support.priorities[0].detail);
  assert.equal(lead.programState,'received');
  assert.match(lead.priorities[1].title,/pendiente de validación/);
  assert.equal(lead.receiptVerified,false);
  assert.ok(Math.abs(lead.monthlyRows[0].compliance - 110) < 1e-10, 'compliance must be 110% within floating-point tolerance');
  assert.equal(lead.monthlyRows[1].compliance,null);
  assert.equal(lead.monthlyRows[1].gap,null);
});

test('missing sources are not zero, empty history is not compliance, conflicts cannot appear approved',()=>{
  const result=buildMiningPlanningHome({selectedDate:null,sourceCutoff:null,planDate:'2026-12-03',planConflict:true,receivedProgram:{state:'approved'},monthlySummary:{status:'missing'}},'mining_planning_support');
  assert.equal(result.closingReported,null);
  assert.equal(result.programState,'conflict');
  assert.deepEqual(result.monthlyRows,[]);
  assert.match(result.priorities[0].title,/No hay cierre/);
  assert.match(result.priorities[1].title,/conflicto/);
});


test('engineering restrictions prioritize authorized evidence without turning denied access into an operational alarm',()=>{
 const report={...snapshot,restrictions:{asOf:'2026-12-03',mines:[{key:'peumo',name:'Peumo',signals:[{key:'equipment',state:'restricted'}]},{key:'don_jaime',name:'Don Jaime',signals:[{key:'drilling',state:'review'}]}]}};
 const lead=buildMiningPlanningHome(report,'mining_planning_lead');
 const item=lead.priorities.find(p=>p.key==='restrictions');
 assert.ok(item);assert.match(item.detail,/Don Jaime/);assert.doesNotMatch(item.detail,/Peumo/);assert.equal(item.href,'/dashboard/produccion/minas#restricciones');
 const denied=buildMiningPlanningHome({...snapshot,restrictions:{asOf:'2026-12-03',mines:[{name:'Peumo',signals:[{key:'equipment',state:'restricted'}]}]}},'mining_planning_support');
 assert.ok(!denied.priorities.some(p=>p.key==='restrictions'));
});
