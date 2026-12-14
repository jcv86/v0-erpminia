// Operational review focus, not a new work order, priority, or validated stop.
const positive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const materialReview=new Set(['pending_review','registered_without_review','required_unplanned']);
function orderFocus(order){
  if(order.materials==='conflict')return {kind:'conflict',rank:0,label:'Materiales por conciliar'};
  if(order.owner==='Compras'&&(positive(order.pendingOrders)||positive(order.openRequests)))return {kind:'supply',rank:3,label:positive(order.pendingOrders)?'Compra por recibir':'Solicitud de compra abierta'};
  if(order.owner==='Bodega'&&(positive(order.shortageLines)||positive(order.openSupplyNeeds)||positive(order.reservedLines)))return {kind:'supply',rank:3,label:positive(order.shortageLines)||positive(order.openSupplyNeeds)?'Faltantes o necesidades abiertas':'Reserva por coordinar'};
  if(order.materials==='unavailable')return {kind:'unknown',rank:1,label:'Abastecimiento no comprobado'};
  if(materialReview.has(order.materials))return {kind:'materials',rank:4,label:order.materials==='required_unplanned'?'Materiales por definir':'Materiales por revisar'};
  if(order.materials==='planned'&&(order.shortageLines==null||order.reservedLines==null||order.openSupplyNeeds==null||order.openRequests==null||order.pendingOrders==null))return {kind:'unknown',rank:1,label:'Abastecimiento no comprobado'};
  return {kind:'progress',rank:5,label:'Avance por comprobar'};
}
export function projectSelectedRecoveryOrder(order){
  const focus=orderFocus(order);
  const owner=order.owner==='Bodega'?'Bodega':order.owner==='Compras'?'Compras':'Mantenimiento';
  return {...focus,owner,nextAction:order.nextAction,orderId:order.id};
}
export function projectDailyRecoveryFocus(day,summary){
  const history=summary?.recoveryHistory??null;
  const base={date:day,state:'unavailable',reported:null,withoutOrder:null,materialsReview:null,supplyReview:null,linkReview:null,unresolved:null,entries:[],history};
  if(summary?.state!=='available'||!summary.exceptions)return base;
  if(!summary.reports)return {...base,state:'no_reports'};
  const {total,entries}=summary.exceptions;
  if(!Number.isSafeInteger(total)||total<0||!Array.isArray(entries)||entries.length>total)return base;
  const seen=new Set();
  let withoutOrder=0,linkReview=0,unresolved=Math.max(0,total-entries.length);
  const items=[];
  for(const item of entries){
    if(seen.has(item.assetId))return base;
    seen.add(item.assetId);
    const recovery=summary.recoveryByAsset?.[item.assetId];
    const known=recovery?.state==='available';
    const orders=known?recovery.orders:[];
    const orderCount=known?orders.length:null;
    const orderNumbers=orders.map(order=>order.number).filter(Boolean);
    let focus;
    if(known&&!orders.length)withoutOrder++;
    if(!known)unresolved++;
    if(item.conflict)focus={kind:'conflict',rank:0,label:'Reportes contradictorios',owner:'Mantenimiento',nextAction:'Conciliar las observaciones antes de decidir una intervención.',orderId:null};
    else if(!known)focus={kind:'unknown',rank:1,label:'OT no comprobadas',owner:'Mantenimiento',nextAction:'Comprobar el alcance y las órdenes vinculadas.',orderId:null};
    else if(!orders.length)focus={kind:'no_order',rank:2,label:'Sin OT activa identificada',owner:'Mantenimiento',nextAction:'Confirmar necesidad de intervención.',orderId:null};
    else {
      linkReview++;
      focus={kind:'unknown',rank:2,label:'OT candidatas por validar',owner:'Mantenimiento',nextAction:'Confirmar qué OT corresponde a la falla reportada.',orderId:null};
    }
    // These are candidate orders, not a validated chain of recovery.
    const activityReviewOrders=null,reservationOrders=null,overduePurchases=null;
    const recent=history?.state==='available'?history.entries.find(row=>row.assetId===item.assetId):null;
    items.push({assetId:item.assetId,name:item.name,mine:item.mine,orderCount,orderNumbers,...focus,activityReviewOrders,reservationOrders,overduePurchases,
      observedSince:recent?.state==='still_reported'?recent.observedSince:null,reportedDays:recent?.state==='still_reported'?recent.reportedDays:null});
  }
  items.sort((a,b)=>a.rank-b.rank||(a.mine||'').localeCompare(b.mine||'','es')||a.name.localeCompare(b.name,'es'));
  return {date:day,state:'available',reported:total,withoutOrder,materialsReview:null,supplyReview:null,linkReview,unresolved,entries:items.map(({rank,...item})=>item),history};
}
