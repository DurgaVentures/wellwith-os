// Read-only projection of existing cashier closing snapshots. Money is displayed
// in paise exactly as recorded; never infer a reconciliation from the ledger.
import type { CounterClosingSummary } from '../../../functions/src/pos/closingPayments';

export type ClosingSnapshot=CounterClosingSummary & {
  observedCashPaise:number; observedUpiPaise:number; observedCardPaise:number;
  variances:{cashPaise:number;upiPaise:number;cardPaise:number};
};
export type ClosingShift={
  id:string; cashierName?:string; cashierUid?:string; closedBy?:string; status:string; automaticCounterReview?:unknown; counterExpenseCorrectionVersion?:unknown; lastManagerEventId?:unknown; openingCash?:unknown; closingCash?:unknown;
  openedAt?:unknown; openedAtClient?:unknown; closedAt?:unknown; closedAtClient?:unknown;
  managerCorrectionReason?:unknown; managerCorrectionOldCash?:unknown; managerCorrectionNewCash?:unknown;
  closingReconciliation?:unknown;
};
export type ClosingExpense={data:Record<string,unknown>};
export type ClosingData={viewerUid:string;control:unknown;shifts:ClosingShift[];expenses:ClosingExpense[];loadedAt:number};
const obj=(value:unknown):Record<string,unknown>|null=>value && typeof value==='object'&&!Array.isArray(value) ? value as Record<string,unknown>:null;
const int=(v:unknown,signed=false):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&(signed||v>=0);
export function clockMillis(v:unknown):number|null{
  let n:unknown;
  try{
    if(v instanceof Date)n=v.getTime();
    else if(typeof v==='string')n=Date.parse(v);
    else if(v&&typeof v==='object'&&'toMillis' in v&&typeof v.toMillis==='function')n=v.toMillis();
    else if(v&&typeof v==='object'&&'toDate' in v&&typeof v.toDate==='function')n=v.toDate().getTime();
  }catch{return null;}
  return typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=8.64e15?n:null;
}
export function indiaDate(ms:number){const parts=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(ms);const part=(name:string)=>parts.find(p=>p.type===name)?.value??'';return part('year')+'-'+part('month')+'-'+part('day');}
export function timestampLabel(ms:number|null){
 return ms===null?'Time unavailable':new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(ms)+' IST';
}
export const rupeePaise=(value:unknown):number|null=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&Number.isSafeInteger(Math.round(value*100))&&Math.abs(value*100-Math.round(value*100))<0.00001?Math.round(value*100):null;
export const paiseLabel=(value:unknown)=>int(value,true)?'₹'+(value/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}):'Unavailable';
export const openedAt=(shift:ClosingShift)=>clockMillis(shift.openedAt??shift.openedAtClient);
export const closedAt=(shift:ClosingShift)=>clockMillis(shift.closedAt??shift.closedAtClient);
const tender=(v:unknown)=>{const x=obj(v);return !!x&&['cash','upi','card','bank'].every(k=>int(x[k]));};
export function validSummary(v:unknown,shiftId:string):v is CounterClosingSummary{
 const x=obj(v);return !!x&&x.version===1&&x.shiftId===shiftId&&typeof x.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&
 int(x.shiftStartedAt)&&int(x.asOf)&&x.shiftStartedAt<=x.asOf&&x.asOf<=8.64e15&&x.date===indiaDate(x.asOf)&&
 ['openingCashPaise','pettyCashPaise','pettyCount','todayPettyCashPaise','otherCashMovements','unresolvedPayments'].every(key=>int(x[key]))&&
 int(x.expectedCashPaise,true)&&tender(x.shift)&&tender(x.today)&&typeof x.businessDayChanged==='boolean'&&typeof x.reviewDigest==='string'&&/^[a-f0-9]{64}$/.test(x.reviewDigest);
}
export function savedSummary(shift:ClosingShift):ClosingSnapshot|null{
 const x=shift.closingReconciliation;
 if(!validSummary(x,shift.id))return null;
 const y=obj(x),v=obj(y?.variances);
 if(!y||!v||!['observedCashPaise','observedUpiPaise','observedCardPaise'].every(k=>int(y[k]))||
 !['cashPaise','upiPaise','cardPaise'].every(k=>int(v[k],true)))return null;
 return x as ClosingSnapshot;
}
export function currentDrawer(data:ClosingData):{state:'open';shift:ClosingShift}|{state:'closed'|'unknown'}{
 const c=obj(data.control);
 const opens=data.shifts.filter(s=>s.status==='open');
 if(c?.status==='closed'&&c.activeShiftId===null&&opens.length===0)return {state:'closed'};
 if(c?.status==='open'&&typeof c.activeShiftId==='string'&&opens.length===1&&opens[0].id===c.activeShiftId)return {state:'open',shift:opens[0]};
 return {state:'unknown'};
}
export function closedRows(data:ClosingData,date:string){
 return data.shifts.filter(s=>s.status==='pending_review'||s.status==='reviewed'||s.status==='auto_closed').filter(s=>{
   const actual=closedAt(s);
   return actual!==null&&indiaDate(actual)===date;
 }).sort((a,b)=>(closedAt(b)??0)-(closedAt(a)??0));
}
export function expenseFlags(data:ClosingData,shiftId:string){
 const linked=data.expenses.filter(row=>row.data.cashierShiftId===shiftId);
 return {missing:linked.filter(row=>!row.data.reviewStatus||['awaiting_document','legacy_unreviewed'].includes(String(row.data.reviewStatus))).length,
 pending:linked.filter(row=>row.data.reviewStatus==='pending_review').length,
 rejected:linked.filter(row=>row.data.reviewStatus==='rejected').length};
}
