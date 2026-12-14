import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePlantSourceRows} from '../lib/production/plant-source-rows.mjs';
const headers=['FECHA','DIA','','Humedad','Tratado [TMS]','Ley Cabeza [%]','Ley Concent [%]','Ley Relave [%]','Recup Teorica [%]','Conc Humedo [TMH]'];
const row=(cells,extra={})=>({attachment_id:'photo-1',table_index:0,row_index:0,headers,source_cells:cells,source_occurred_at:'2026-12-14T00:32:26Z',...extra});
const regular=['11-12-2026','Viernes','A','0,985','201,125','1,25','18,00','0,14','89,00','14,10'];
test('explicit date and TMS/head grade preserve source cells, no canonical approval',()=>{
 const [r]=preparePlantSourceRows([row(regular)]);
 assert.equal(r.resolved_sample_date,'2026-12-11');assert.equal(r.source_cells[4],'201,125');assert.equal(r.source_cells[5],'1,25');assert.equal(r.approved_for_canonical_import,false);
});
test('B inherits only immediately preceding explicit A in the same table',()=>{
 const b=[null,null,'B','0,985','209,375','1,30','17,4','0,1','88,90','15,90'];
 const r=preparePlantSourceRows([row(b,{row_index:1}),row(regular),row(b,{attachment_id:'photo-2',row_index:1}),row(b,{table_index:1,row_index:1})]);
 assert.equal(r.find(x=>x.attachment_id==='photo-1'&&x.table_index===0&&x.row_index===1).resolved_sample_date,'2026-12-11');
 assert.equal(r.find(x=>x.attachment_id==='photo-2').resolved_sample_date,null);assert.equal(r.find(x=>x.table_index===1).resolved_sample_date,null);
});
test('misaligned and split shift headings retain evidence without mapping wrong cells',()=>{
 const split=['FECHA','DIA','T','U','R','N','O','S',...headers.slice(3)];
 const r=preparePlantSourceRows([row(regular.slice(0,-1)),row(['2-2026','Viernes','A',null,null,null,'4','0,985','201,125','1,25','18,00','0,14','89,00','14,10'],{headers:split,row_index:1})]);
 assert.equal(r.length,2);for(const v of r){assert.equal(v.structure_review,true);assert.equal(v.resolved_sample_date,null);assert.equal(v.source_cells[4],'');}
});
test('future template and invalid calendar never become dated measured evidence',()=>{
 const r=preparePlantSourceRows([row(['14-12-2026',...regular.slice(1)]),row(['31-11-2026',...regular.slice(1)],{row_index:1})]);
 assert.equal(r[0].date_resolution,'future_template');assert.equal(r[0].source_cells[4],'');assert.equal(r[1].resolved_sample_date,null);
});
test('only balance headings, unique source row, confirmed units; missing fields stay absent',()=>{
 const r=preparePlantSourceRows([row(regular),row(regular),row(regular,{row_index:1,headers:headers.map((h,i)=>i===4?'Tratado [TMH]':h)}),row(regular,{row_index:2,headers:['Mina','N° Sacos','Nombre','Día','Ley Cu Total','Ley Cu Soluble']})]);
 assert.equal(r.length,2);assert.equal(r[1].structure_review,true);assert.equal(r[1].source_cells[4],'');
});
test('missing or invalid receipt preserves dated row identity but withholds all measured cells',()=>{
 const inputs=[row(regular,{source_occurred_at:null}),row(regular,{row_index:1,source_occurred_at:'invalid'}),row(regular,{row_index:2,whatsapp_sent_date_cl:'31-11-2026'}),row(regular,{row_index:3,source_occurred_at:null,whatsapp_sent_date_cl:'2026-12-11'})];
 const result=preparePlantSourceRows(inputs);
 assert.equal(result.length,4);
 for(const [i,r] of result.slice(0,3).entries()){
  assert.equal(r.attachment_id,inputs[i].attachment_id);assert.equal(r.row_index,inputs[i].row_index);assert.equal(r.resolved_sample_date,'2026-12-11');
  assert.deepEqual(r.source_cells.slice(3),Array(7).fill(''));assert.equal(r.approved_for_canonical_import,false);
 }
 assert.equal(result[3].source_cells[4],'201,125');assert.equal(result[3].source_cells[5],'1,25');
 assert.deepEqual(inputs[0].source_cells,regular);
});
test('an inherited B date does not inherit receipt authority from A',()=>{
 const b=[null,null,'B','0,985','209,375','1,30','17,4','0,1','88,90','15,90'];
 const missing=preparePlantSourceRows([row(regular),row(b,{row_index:1,source_occurred_at:null})]);
 assert.equal(missing[0].source_cells[4],'201,125');assert.equal(missing[1].resolved_sample_date,'2026-12-11');assert.equal(missing[1].date_resolution,'inherited_from_preceding_dated_row');assert.deepEqual(missing[1].source_cells.slice(3),Array(7).fill(''));
 const valid=preparePlantSourceRows([row(regular),row(b,{row_index:1})]);
 assert.equal(valid[1].source_cells[4],'209,375');assert.equal(valid[1].source_cells[5],'1,30');assert.equal(valid[1].approved_for_canonical_import,false);
});
