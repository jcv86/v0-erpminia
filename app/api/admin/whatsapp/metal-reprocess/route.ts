export const dynamic='force-dynamic';
export const maxDuration=90;
import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/lib/api/guard';
import {REPROCESS_ORG} from '@/lib/production/metal-reprocess-policy.mjs';
import {runMetalReprocess,readMetalReceipt,recoverMetalManifest} from '@/lib/production/metal-reprocess';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const errorResponse=(error:unknown)=>{
  const code=error instanceof Error?error.message:'unknown';
  const safe:Record<string,string>={manifest_invalid:'El lote no coincide con las 62 fotografías autorizadas.',manifest_recovery_conflict:'La evidencia histórica no coincide exactamente con el lote autorizado. No se ha iniciado ninguna lectura.',scope_denied:'Origen no autorizado.',source_baseline_changed:'La extracción histórica cambió; revisar el original.',source_hash_mismatch:'El archivo no coincide con su hash histórico.',source_binary_unavailable:'Original no disponible.',attempt_claimed_or_unavailable:'Ya existe un intento o no se pudo reservar el archivo.',receipt_save_failed:'El modelo respondió pero no se pudo confirmar el recibo. No repetir automáticamente.',receipt_inventory_conflict:'Revisar los recibos antes de continuar.',authorized_runtime_unavailable:'Falta el entorno autorizado de extracción.'};
  return NextResponse.json({error:safe[code]||'Extracción o lectura no confirmada. Revisar el estado antes de continuar.'},{status:code==='manifest_invalid'?400:code==='scope_denied'?403:409,headers});
};
export async function POST(request:NextRequest) {
  const auth=await requireAdmin(request);
  if(!auth.authorized)return auth.response;
  if(auth.organizationId!==REPROCESS_ORG||typeof auth.user?.id!=='string'||request.headers.get('origin')!==request.nextUrl.origin)return NextResponse.json({error:'Sin autorización'},{status:403,headers});
  try{
    if(Number(request.headers.get('content-length')||'0')>65536)throw Error('manifest_invalid');
    const text=await request.text();
    if(text.length>65536)throw Error('manifest_invalid');
    const body=JSON.parse(text);
    if(body?.action==='manifest')return NextResponse.json(await recoverMetalManifest(auth.organizationId),{headers});
    if(!['status','next'].includes(body?.action))throw Error('manifest_invalid');
    return NextResponse.json(await runMetalReprocess(auth.organizationId,auth.user.id,body.manifest,body.action==='next'),{headers});
  }catch(error){return errorResponse(error);}
}
export async function GET(request:NextRequest) {
  const auth=await requireAdmin(request);
  if(!auth.authorized)return auth.response;
  if(auth.organizationId!==REPROCESS_ORG)return NextResponse.json({error:'Sin autorización'},{status:403,headers});
  try{
    const id=request.nextUrl.searchParams.get('receipt')||'';
    const receipt=await readMetalReceipt(auth.organizationId,id);
    return NextResponse.json(receipt,{headers:{...headers,'Content-Disposition':'attachment; filename="metalurgia-'+id+'.json"'}});
  }catch(error){return errorResponse(error);}
}
