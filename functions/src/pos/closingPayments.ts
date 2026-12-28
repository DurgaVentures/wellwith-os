// A paid POS invoice contributes only once. Split tender parts are validated
// against the originally collected payment; credit/COD receipts are separate.
export type TenderMethod = 'Cash' | 'UPI' | 'Card' | 'Bank transfer' | 'Cheque';
export type PaidPart = { method: TenderMethod; paise: number };
export const tenderMethods: readonly TenderMethod[] = ['Cash','UPI','Card','Bank transfer','Cheque'];
export const canonicalTender=(v:unknown): TenderMethod|null=>{
 const lower=String(v??'').trim().toLowerCase();
 return tenderMethods.find(method=>method.toLowerCase()===lower)??null;
};
export function moneyPaise(v:unknown):number|null {
 if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;
 const amount=Math.round(v*100);
 return Number.isSafeInteger(amount)&&amount<=1e12&&Math.abs(v*100-amount)<0.00001?amount:null;
}
export function directPaidParts(sale:Record<string,any>):{parts:PaidPart[];issue:string|null} {
 if(String(sale.status??'completed')!=='completed')return {parts:[],issue:null};
 const mode=String(sale.paymentMode??'').trim(),lower=mode.toLowerCase();
 if(['credit','cod'].includes(lower))return {parts:[],issue:null};
 const total=moneyPaise(sale.total??sale.subtotal);
 const paid=sale.paidAmount===undefined?total:moneyPaise(sale.paidAmount);
 if(total===null||paid===null||paid>total)return {parts:[],issue:'Invalid recorded payment amount'};
 if(paid===0&&total===0)return{parts:[],issue:null};
 if(paid!==total||['unpaid','partial'].includes(String(sale.paymentStatus??'')))
  return {parts:[],issue:'Direct invoice is not fully paid'};
 if(lower==='split'){
  if(!Array.isArray(sale.paymentBreakdown)||sale.paymentBreakdown.length<2||sale.paymentBreakdown.length>20)
   return {parts:[],issue:'Missing split payment breakdown'};
  const parts:PaidPart[]=[];
  for(const tender of sale.paymentBreakdown){
   const method=canonicalTender(tender?.method),paise=moneyPaise(tender?.amount);
   if(!method||paise===null||paise<=0)return {parts:[],issue:'Invalid split payment part'};
   parts.push({method,paise});
  }
  if(parts.reduce((sum,part)=>sum+part.paise,0)!==paid)return {parts:[],issue:'Split payment does not match invoice amount'};
  const combined=new Map<TenderMethod,number>();
  for(const part of parts)combined.set(part.method,(combined.get(part.method)??0)+part.paise);
  return {parts:[...combined].map(([method,paise])=>({method,paise})),issue:null};
 }
 const method=canonicalTender(mode);
 return method?{parts:[{method,paise:paid}],issue:null}:{parts:[],issue:'Unknown payment method'};
}

// Shared DTO, intentionally free of server SDK imports.
export type CounterTenderTotals={cash:number;upi:number;card:number;bank:number};
export type CounterExpenseSource='direct'|'staff_request'|'legacy_unknown';
export type CounterExpenseRow={receiptNo:string|null;category:string;paidPaise:number;paidAt:number;source:CounterExpenseSource;paymentEvidence:'recorded_paid'|'status_unclear'};
export type CounterExpenseEvidence={rows:CounterExpenseRow[];totalCount:number;totalPaidPaise:number;omittedCount:number;omittedPaidPaise:number;uncertainCount:number;uncertainPaidPaise:number;bySource:Record<CounterExpenseSource,{count:number;paidPaise:number}>};
export type CounterClosingSummary={version:1;shiftId:string;date:string;shiftStartedAt:number;openingCashPaise:number;
 shift:CounterTenderTotals;today:CounterTenderTotals;pettyCashPaise:number;pettyCount:number;todayPettyCashPaise:number;expectedCashPaise:number;
 otherCashMovements:number;unresolvedPayments:number;businessDayChanged:boolean;reviewDigest:string;asOf:number;expenseEvidence?:CounterExpenseEvidence;automaticCloseEvidence?:{version:1;unclearSourceCount:number}};
