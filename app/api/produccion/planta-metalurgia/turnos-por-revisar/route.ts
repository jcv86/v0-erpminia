
export const dynamic='force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { reconcilePlantShiftEvidence } from '@/lib/production/plant-shift-evidence.mjs';
import { preparePlantSourceRows } from '@/lib/production/plant-source-rows.mjs';
import { readMinasStockSource } from '@/lib/production/minas-stock-source';
import { summarizeStockPeriod } from '@/lib/production/stock-reconciliation.mjs';
import { buildPlantStockAlignment } from '@/lib/production/plant-stock-alignment.mjs';

type RawPlantRow={message_id:number;attachment_id:string;table_index:number;row_index:number;headers:unknown;source_cells:unknown;source_occurred_at:string};

export async function GET(request:NextRequest) {
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized)return access.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  const cutoff='2026-08-19';
  // Read the existing raw extraction view across enabled groups. The historic
  // laboratory-activity classification excludes valid recent balance photos.
  const readSource=async()=>{
    const rows:RawPlantRow[]=[];
    const pageSize=1000,maxRows=4000;
    let expected:number|null=null;
    for(let offset=0;offset<maxRows;offset+=pageSize){
      const page=await ctx.supabase.from('motil_whatsapp_extracted_table_rows_v1')
        .select('message_id,attachment_id,table_index,row_index,headers,source_cells,source_occurred_at',{count:'exact'})
        .eq('organization_id',ctx.organizationId)
        .gte('source_occurred_at',cutoff+'T00:00:00-04:00')
        .in('headers->>0',['FECHA','Fecha','fecha'])
        .order('attachment_id').order('table_index').order('row_index')
        .range(offset,offset+pageSize-1);
      if(page.error||page.count===null||page.count>maxRows||(expected!==null&&expected!==page.count))
        return {rows:[],verified:false};
      expected=page.count;
      if((page.data||[]).length!==Math.min(pageSize,expected-offset))return {rows:[],verified:false};
      rows.push(...(page.data||[]));
      if(rows.length===expected){
        const keys=new Set(rows.map(r=>r.attachment_id+'|'+r.table_index+'|'+r.row_index));
        return {rows:preparePlantSourceRows(rows),verified:keys.size===rows.length};
      }
    }
    return {rows:[],verified:false};
  };
  const [source,stock,canonical,latest]=await Promise.all([
    readSource(),
    readMinasStockSource(ctx),
    ctx.supabase.from('production_plant_shifts')
      .select('operation_date,shift_code',{count:'exact'})
      .eq('organization_id',ctx.organizationId).gte('operation_date',cutoff).limit(500),
    ctx.supabase.from('production_plant_shifts').select('operation_date')
      .eq('organization_id',ctx.organizationId).order('operation_date',{ascending:false}).limit(1).maybeSingle(),
  ]);
  const fail=canonical.error||latest.error;
  if(fail)return NextResponse.json({error:fail.message},{status:503,headers:{'Cache-Control':'private, no-store'}});
  if(!source.verified||canonical.count===null||canonical.count!==(canonical.data||[]).length)
    return NextResponse.json({error:'Cobertura de fuentes no confirmada; revisar antes de emitir cifras.'},{status:503,headers:{'Cache-Control':'private, no-store'}});
  const sourceRows=source.rows;
  const ids=[...new Set(sourceRows.map(row=>row.attachment_id).filter(Boolean))] as string[];
  const hashes=new Map<string,string|null>();
  for(let i=0;i<ids.length;i+=50){
    const response=await ctx.supabase.from('motil_whatsapp_attachments').select('id,sha256')
      .eq('organization_id',ctx.organizationId).in('id',ids.slice(i,i+50));
    if(response.error)return NextResponse.json({error:response.error.message},{status:503});
    for(const row of response.data||[])hashes.set(row.id,row.sha256||null);
  }
  if(hashes.size!==ids.length)return NextResponse.json({error:'Algunas evidencias no tienen vínculo con su adjunto original.'},{status:503});
  const reconciled=reconcilePlantShiftEvidence(sourceRows.map(row=>({
    ...row,sha256:hashes.get(row.attachment_id)||null,
  })),canonical.data||[]);
  const stockSummary=stock.state==='available'?summarizeStockPeriod(stock.rows,stock.document):null;
  const stockAlignment=buildPlantStockAlignment(stock,stockSummary,reconciled,canonical.data||[]);
  return NextResponse.json({...reconciled,stockAlignment,canonicalThrough:latest.data?.operation_date||null,
    note:'Solo evidencia: no sumar al balance, ni considerar las toneladas secas (TMS) como húmedas, ni promover sin validación humana.',
  },{headers:{'Cache-Control':'private, no-store'}});
}
