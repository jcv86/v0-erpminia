import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {STOCK_RECORD_TYPES} from '@/lib/production/stock-reconciliation.mjs';
type StockDocument={id:string;source_file:string;source_file_sha256:string;period_start:string|null;period_end:string|null};
type StockRow={record_type:string;source_sheet:string|null;source_row:number|null;normalized_values:unknown};
type StockSource={state:'available'|'missing'|'conflict'|'unavailable';document:StockDocument|null;rows:StockRow[];revision:string|null};
const empty=(state:StockSource['state']):StockSource=>({state,document:null,rows:[],revision:null});
export async function readMinasStockSource(ctx:OrganizationSuccessContext):Promise<StockSource>{
 const db=ctx.supabase,org=ctx.organizationId;
 const result=await db.rpc('read_minas_stock_review_snapshot',{p_org:org});
 if(!result.error){
  const v=result.data as StockSource|null;
  if(v?.state==='available'&&v.document&&Array.isArray(v.rows)&&typeof v.revision==='string')return v;
  if(v?.state==='missing'||v?.state==='conflict'||v?.state==='unavailable')return empty(v.state);
  return empty('unavailable');
 }
 // Preserve the old closure during additive rollout only, not on authorization or other errors.
 if(!['PGRST202','42883'].includes(result.error.code))return empty('unavailable');
 const docs=await db.from('production_source_documents').select('id,source_file,source_file_sha256,period_start,period_end')
 .eq('organization_id',org).eq('canonical_role','canonical').eq('source_kind','actual').ilike('source_file','Nueva stock %.xlsx').not('period_end','is',null)
 .order('period_end',{ascending:false}).order('created_at',{ascending:false}).limit(2);
 if(docs.error)return empty('unavailable');
 if(docs.data?.length===2&&docs.data[0].period_end===docs.data[1].period_end)return empty('conflict');
 const document=docs.data?.[0]??null;
 if(!document)return empty('missing');
 const rows=await db.from('production_source_normalized_records').select('record_type,source_sheet,source_row,normalized_values')
 .eq('organization_id',org).eq('source_file_sha256',document.source_file_sha256).eq('semantic_status','source_reported').in('record_type',STOCK_RECORD_TYPES).limit(100);
 if(rows.error||(rows.data?.length??0)>=100)return empty('unavailable');
 return {state:'available',document,rows:rows.data??[],revision:null};
}
