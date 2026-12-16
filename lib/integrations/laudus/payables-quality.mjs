// A bounded, complete read of one tenant's open-payable quality view.
/**
 * @template {{id:string,quality_status:string|null,currency_code:string|null,outstanding_amount:number|string|null}} T
 * @param {(from:number,to:number)=>PromiseLike<{count:number|null,data:T[]|null,error:{message:string}|null}>} fetchPage
 * @param {number} [pageSize]
 * @param {number} [maxRows]
 * @returns {Promise<T[]>}
 */
export async function readCompletePayables(fetchPage,pageSize=500,maxRows=5000){
  if(!Number.isSafeInteger(pageSize)||pageSize<1||!Number.isSafeInteger(maxRows)||maxRows<1)throw Error('Invalid payables page limits');
  const rows=[];
  const seen=new Set();
  let expected=-1;
  for(let from=0;from<maxRows;from+=pageSize){
    const to=Math.min(from+pageSize-1,maxRows-1);
    const page=await fetchPage(from,to);
    if(page.error)throw Error(page.error.message);
    if(!Number.isSafeInteger(page.count)||page.count<0||page.count>maxRows||!Array.isArray(page.data))throw Error('Unconfirmed payable coverage');
    if(expected!==-1&&expected!==page.count)throw Error('Payable count changed during reading');
    expected=page.count;
    if(page.data.length!==Math.min(to-from+1,expected-from))throw Error('Incomplete payable page');
    for(const row of page.data){
      if(!row||typeof row.id!=='string'||!row.id.trim()||seen.has(row.id))throw Error('Missing or duplicate payable identity');
      seen.add(row.id);rows.push(row);
    }
    if(rows.length===expected)return rows;
  }
  throw Error('Unconfirmed payable coverage');
}
/** @param {string|null|undefined} value */
export function payableCurrency(value){return typeof value==='string'&&value.trim()?value.trim().toUpperCase():null;}
/**
 * @template {{id:string,quality_status:string|null,currency_code:string|null,outstanding_amount:number|string|null}} T
 * @param {T[]} rows
 */
export function partitionPayablesQuality(rows){
  const verified=[];
  let excludedOpenItems=0,excludedClpItems=0,excludedOpenAmountClp=0,excludedUnknownCurrencyItems=0,excludedOtherCurrencyItems=0,verifiedNonClpItems=0;
  for(const row of rows){
    const amount=typeof row.outstanding_amount==='number'||(typeof row.outstanding_amount==='string'&&row.outstanding_amount.trim())?Number(row.outstanding_amount):NaN;
    if(!Number.isFinite(amount)||amount<=0)throw Error('Invalid open payable amount');
    const currency=payableCurrency(row.currency_code);
    if(row.quality_status==='verificado'&&currency){
      verified.push(row);
      if(currency!=='CLP')verifiedNonClpItems++;
      continue;
    }
    excludedOpenItems++;
    if(currency==='CLP'){excludedClpItems++;excludedOpenAmountClp+=amount;}
    else if(currency===null)excludedUnknownCurrencyItems++;
    else excludedOtherCurrencyItems++;
  }
  return {verified,excludedOpenItems,excludedClpItems,excludedOpenAmountClp,excludedUnknownCurrencyItems,excludedOtherCurrencyItems,verifiedNonClpItems,sourceOpenItems:rows.length};
}
