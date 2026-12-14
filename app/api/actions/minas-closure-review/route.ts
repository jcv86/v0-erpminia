export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess,getUserModuleAccess} from '@/lib/api/module-access';
import {readMinasStockSource} from '@/lib/production/minas-stock-source';
import {isCalendarDate,reconcileStockDay,buildDailyClosureHistory} from '@/lib/production/stock-reconciliation.mjs';
import {resolveMiningPlanningRole} from '@/lib/dashboard/mining-planning-home.mjs';
import {closureCaseKind,closureReviewActions,type ClosureReviewEvent,type ClosureReviewAction} from '@/lib/production/minas-closure-review.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:NextRequest){
 const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES,true);
 if(!access.authorized)return access.response;
 const ctx=await getOrganizationContext(request);
 if(!ctx.ok)return ctx.response;
 if(access.user?.id!==ctx.userId||access.organizationId!==ctx.organizationId)return fail('Identidad no verificable',403);
 const matrix=await getUserModuleAccess(ctx.userId);
 const role=resolveMiningPlanningRole(matrix.cargoName);
 if(!role||matrix.access[MODULE_KEYS.PROD_OPERACIONES]!=='ED')return fail('Tu cargo no está habilitado',403);
 const body=await request.json().catch(()=>null);
 const date=body?.date,revision=body?.revision,previous=body?.previousEventId;
 const action=body?.action as ClosureReviewAction;
 const note=typeof body?.note==='string'?body.note.trim():'';
 const reference=typeof body?.evidenceReference==='string'?body.evidenceReference.trim():'';
 if(!isCalendarDate(date)||typeof revision!=='string'||!/^[0-9a-f]{64}$/.test(revision)
 ||(previous!==null&&(typeof previous!=='string'||!uuid.test(previous)))||!['submit','return','acknowledge'].includes(action)
 ||note.length<8||note.length>2000||reference.length<3||reference.length>1000)return fail('Indica explicación y referencia documental',400);
 const stock=await readMinasStockSource(ctx);
 if(stock.state!=='available'||!stock.revision||!stock.document||stock.revision!==revision)return fail('La fuente cambió o no está disponible. Actualiza el cierre.',409);
 const daily=reconcileStockDay(stock.rows,stock.document,date);
 if(!daily.dates.includes(date))return fail('Fecha fuera del cierre documentado',404);
 const kind=closureCaseKind(buildDailyClosureHistory(stock.rows,stock.document,[date])[0]);
 if(!kind)return fail('No existe una excepción revisable para esa fecha',409);
 const read=await ctx.supabase.rpc('read_minas_closure_reviews',{p_org:ctx.organizationId,p_revision:revision,p_date:date});
 if(read.error||!Array.isArray(read.data?.current))return fail('No se pudo consultar la revisión',503);
 const latest=(read.data.current as ClosureReviewEvent[]).find(e=>e.closure_date===date)??null;
 if((latest?.id??null)!==previous)return fail('La revisión cambió. Actualiza antes de continuar.',409);
 if(!closureReviewActions(role,true,kind,latest?.state??'pending').includes(action))return fail('Acción no autorizada para este cargo o estado',403);
 const result=await ctx.supabase.rpc('record_minas_closure_review',{p_org:ctx.organizationId,p_actor:ctx.userId,p_document:stock.document.id,p_revision:revision,p_date:date,p_kind:kind,p_action:action,p_previous:previous,p_note:note,p_reference:reference});
 if(result.error)return fail(result.error.code==='40001'?'La fuente o revisión cambió; actualiza antes de continuar.':result.error.code==='42501'?'Acción no autorizada':'No se pudo registrar la revisión',result.error.code==='40001'?409:result.error.code==='42501'?403:503);
 if(!result.data?.id)return fail('No se recibió comprobante',503);
 return NextResponse.json({receiptId:result.data.id,state:result.data.state},{headers:{'Cache-Control':'private, no-store'}});
}
