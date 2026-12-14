// Only derived recommendations. Neither a covered requirement nor a receipt is a warehouse issue.
const qty=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=0?Number(value):null;
const complete=r=>!r?.error&&Array.isArray(r?.data)&&r.count===r.data.length&&new Set(r.data.map(x=>x.id)).size===r.data.length;
const terminal=new Set(['completed','closed','cancelled','canceled']);
const doneNeed=new Set(['covered','cancelled']);
const doneRequest=new Set(['completed','closed','resolved','cancelled','canceled','rejected']);
const isoDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const dayMs=v=>Date.parse(v+'T00:00:00Z');
export function projectRecoveryDependency(item,order,reads){
 const base={state:'unknown',label:'Abastecimiento por comprobar',nextAction:'Comprobar OT y evidencia de materiales.',priority:null,shortages:null,reserved:null,openNeeds:null,openRequests:null,openPurchases:null,issuedProducts:null};
 if(!item.recovery_work_order_id)return {...base,state:'no_order',label:'Sin OT vinculada',nextAction:'Mantenimiento debe confirmar la intervención.'};
 if(!order||order.id!==item.recovery_work_order_id||order.canonical_asset_id!==item.recovery_asset_id||!order.created_by)return base;
 if(terminal.has(order.status))return {...base,state:'review_order',label:'OT vinculada terminada',nextAction:'Ariel debe comprobar la condición del equipo y el retorno.'};
 if(!order.status)return base;
 const priority=['critical','high','medium','low'].includes(order.priority)?order.priority:null;
 const keys=['requirements','parts','needs','requests','purchases','movements'];
 if(keys.some(key=>!complete(reads[key])))return {...base,priority};
 const rows=key=>reads[key].data.filter(r=>r.work_order_id===order.id);
 const requirements=rows('requirements').filter(r=>r.status!=='cancelled');
 const parts=rows('parts').filter(r=>r.status!=='cancelled');
 const needs=rows('needs').filter(r=>!doneNeed.has(r.status));
 const requests=rows('requests').filter(r=>!doneRequest.has(r.status));
 const purchases=rows('purchases').filter(r=>r.status!=='cancelled'&&(!['received','closed'].includes(r.status)||!isoDay(r.actual_delivery_date)));
 const shortages=requirements.every(r=>qty(r.quantity_shortage)!==null)?requirements.filter(r=>qty(r.quantity_shortage)>0).length:null;
 const reserved=parts.filter(p=>p.status==='reserved'&&qty(p.quantity_reserved)>0).length;
 const movements=new Map(rows('movements').map(m=>[m.id,m]));
 const required=new Map(),issued=new Map(),seen=new Set();let valid=true;
 for(const r of requirements){const q=qty(r.quantity_required);if(!r.canonical_product_id||q===null||q<=0){valid=false;continue;}required.set(r.canonical_product_id,(required.get(r.canonical_product_id)||0)+q);}
 for(const p of parts){
  const q=qty(p.quantity_issued),returned=qty(p.quantity_returned);
  if(q===null||returned===null||returned>q){valid=false;continue;}
  if(q===0)continue;
  const m=movements.get(p.stock_movement_id);
  if(!p.canonical_product_id||!m||m.canonical_product_id!==p.canonical_product_id||m.movement_type!=='issue'||qty(m.quantity)!==q||seen.has(m.id)){valid=false;continue;}
  seen.add(m.id);issued.set(p.canonical_product_id,(issued.get(p.canonical_product_id)||0)+q-returned);
 }
 const result={...base,priority,shortages,reserved,openNeeds:needs.length,openRequests:requests.length,openPurchases:purchases.length,issuedProducts:valid?[...issued.values()].filter(q=>q>0).length:null};
 if(order.materials_required!==true||!order.materials_reviewed_at)return {...result,label:'Materiales sin definición revisada',nextAction:'Mantenimiento debe confirmar los materiales requeridos.'};
 if(purchases.length||requests.length)return {...result,state:'open',label:'Compras pendientes',nextAction:'Compras debe revisar los compromisos de entrega existentes.'};
 if(needs.length||shortages>0||reserved>0)return {...result,state:'open',label:'Materiales pendientes',nextAction:'Bodega debe comprobar faltantes y coordinar entregas autorizadas.'};
 if(valid&&shortages===0&&required.size>0&&[...required].every(([id,q])=>(issued.get(id)||0)>=q))return {...result,state:'issued',label:'Requerimientos con entrega registrada',nextAction:'Ariel debe verificar instalación, avance y retorno; no cerrar automáticamente.'};
 return {...result,label:'Entrega completa no comprobada',nextAction:'Conciliar movimientos y cantidades antes de declarar resuelto el abastecimiento.'};
}
// Stable order of the existing queues. No mutation of OT priority or procurement approval.
export function prioritizeRecoveryRows(rows,targets,orderId){
 const byOrder=new Map(targets.filter(x=>x.recovery_work_order_id&&x.status!=='done').map(x=>[x.recovery_work_order_id,x]));
 const rank={critical:0,high:1,medium:2,low:3};
 return rows.map((row,index)=>({row,index,target:byOrder.get(orderId(row))})).sort((a,b)=>{
  if(!a.target||!b.target)return Number(Boolean(b.target))-Number(Boolean(a.target))||a.index-b.index;
  return String(a.target.due_date||'9999-12-31').localeCompare(String(b.target.due_date||'9999-12-31'))||(rank[a.target.dependency?.priority]??4)-(rank[b.target.dependency?.priority]??4)||a.index-b.index;
 }).map(x=>x.row);
}
export function measureRecoveryCycle(rows,events,day,validatedSince){
 const blank={count:0,detectionToReturn:null,withIntervention:0,detectionToIntervention:null,interventionToReturn:null};
 const unavailable={state:'unavailable',recent:blank,baseline:blank,differenceDays:null};
 if(!isoDay(day)||!Array.isArray(rows)||!complete(events)||new Set(rows.map(r=>r.id)).size!==rows.length)return unavailable;
 const format=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
 const cohorts=[[],[]];const end=dayMs(day);
 for(const row of rows){
  if(row.status!=='done')continue;
  if(!row.recovery_return_row_id||!row.recovery_confirmed_at||!isoDay(row.recovery_started_on)||!isoDay(row.recovery_return_on)||row.recovery_return_on<row.recovery_started_on||row.recovery_return_on>day)return unavailable;
  const age=(end-dayMs(row.recovery_return_on))/86400000;if(age>=60)continue;
  const start=dayMs(row.recovery_started_on),finish=dayMs(row.recovery_return_on);
  const earliest=validatedSince?validatedSince.get(row.id)??Infinity:-Infinity;
  const dates=events.data.filter(e=>row.recovery_work_order_id&&e.work_order_id===row.recovery_work_order_id&&e.canonical_asset_id===row.recovery_asset_id&&e.event_type==='timer_play'&&Number.isFinite(Date.parse(e.event_at))&&Date.parse(e.event_at)>=earliest&&(!validatedSince||Date.parse(e.event_at)<=Date.parse(row.recovery_confirmed_at))).map(e=>dayMs(format.format(new Date(e.event_at)))).filter(v=>v>=start&&v<=finish);
  const first=dates.length?Math.min(...dates):null;
  cohorts[age<30?0:1].push({total:(finish-start)/86400000,before:first===null?null:(first-start)/86400000,after:first===null?null:(finish-first)/86400000});
 }
 const aggregate=items=>{const linked=items.filter(i=>i.before!==null);const mean=(arr,k)=>arr.length?arr.reduce((n,r)=>n+r[k],0)/arr.length:null;return {count:items.length,detectionToReturn:mean(items,'total'),withIntervention:linked.length,detectionToIntervention:mean(linked,'before'),interventionToReturn:mean(linked,'after')};};
 const [recent,baseline]=cohorts.map(aggregate);
 return {state:'available',recent,baseline,differenceDays:recent.count>=5&&baseline.count>=5?baseline.detectionToReturn-recent.detectionToReturn:null};
}
