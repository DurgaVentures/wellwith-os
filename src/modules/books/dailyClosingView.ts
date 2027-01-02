// Read-only projection of existing cashier closing snapshots. Money is displayed
// in paise exactly as recorded; never infer a reconciliation from the ledger.
import type { CounterClosingSummary } from '../../../functions/src/pos/closingPayments';

export type ClosingSnapshot=CounterClosingSummary & {
  observedCashPaise:number; observedUpiPaise:number; observedCardPaise:number;
  variances:{cashPaise:number;upiPaise:number;cardPaise:number};
};
export type ClosingShift={
  id:string; eventId?:unknown; cashierName?:string; cashierUid?:string; closedBy?:string; status:string; automaticCounterReview?:unknown; counterExpenseCorrectionVersion?:unknown; lastManagerEventId?:unknown; openingCash?:unknown; closingCash?:unknown;
  openedAt?:unknown; openedAtClient?:unknown; closedAt?:unknown; closedAtClient?:unknown;
  managerCorrectionReason?:unknown; managerCorrectionOldCash?:unknown; managerCorrectionNewCash?:unknown;
  closingReconciliation?:unknown;
};
export type ClosingExpense={data:Record<string,unknown>};
export type StoreScopeDiagnostics={unknownShifts:number;unknownExpenses:number};
export type ClosingData={viewerUid:string;control:unknown;shifts:ClosingShift[];expenses:ClosingExpense[];loadedAt:number;scopeDiagnostics?:StoreScopeDiagnostics};
const obj=(value:unknown):Record<string,unknown>|null=>value && typeof value==='object'&&!Array.isArray(value) ? value as Record<string,unknown>:null;
const int=(v:unknown,signed=false):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&(signed||v>=0);
// Mirror the backend's exact drawer scope: Store records have no own eventId
// property; a valid, explicitly tagged Exhibition belongs only to that event.
// Null, blank or malformed eventId is an exception, not legacy Store evidence.
export const isStoreDrawerRecord=(row:unknown)=>!!obj(row)&&!Object.hasOwn(row as object,'eventId');
export const validEventDrawerId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
export function drawerScopeRows<T extends ClosingShift>(rows:readonly T[],eventId=''):T[]{return rows.filter(row=>row.id!=='active-control'&&(eventId?validEventDrawerId(eventId)&&row.eventId===eventId:isStoreDrawerRecord(row)));}
const noEventExpense=(d:Record<string,unknown>)=>!Object.hasOwn(d,'eventId')&&(d.exhibitionId==null||d.exhibitionId==='');
const storeExpenseCompatible=(d:Record<string,unknown>)=>noEventExpense(d)&&(d.businessUnit==null||d.businessUnit===''||d.businessUnit==='store')&&(d.paymentSource==null||d.paymentSource===''||d.paymentSource==='store_counter');
const explicitStoreExpense=(d:Record<string,unknown>)=>storeExpenseCompatible(d)&&(d.businessUnit==='store'||d.paymentSource==='store_counter');
export function storeDrawerProjection<T extends ClosingShift,E extends ClosingExpense>(shifts:readonly T[],expenses:readonly E[]){
 const storeShifts=drawerScopeRows(shifts),byId=new Map(shifts.map(s=>[s.id,s]));
 const unknownShifts=shifts.filter(s=>s.id!=='active-control'&&!isStoreDrawerRecord(s)&&!validEventDrawerId(s.eventId)).length;
 const storeExpenses:E[]=[];let unknownExpenses=0;
 for(const expense of expenses){
  const d=expense.data,linked=typeof d.cashierShiftId==='string'?byId.get(d.cashierShiftId):undefined;
  if(linked&&isStoreDrawerRecord(linked)&&linked.id!=='active-control'){
   if(storeExpenseCompatible(d))storeExpenses.push(expense);else unknownExpenses++;
  }else if(linked&&validEventDrawerId(linked.eventId)){
   if(d.exhibitionId!==linked.eventId||d.businessUnit==='store'||d.paymentSource==='store_counter')unknownExpenses++;
  }else if(linked){unknownExpenses++;}
  else if(explicitStoreExpense(d)){storeExpenses.push(expense);}
  else if(!(validEventDrawerId(d.exhibitionId)&&d.businessUnit==='exhibition'&&d.paymentSource==='exhibition_counter'))unknownExpenses++;
 }
 return {storeShifts,storeExpenses,scopeDiagnostics:{unknownShifts,unknownExpenses}};
}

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
 const c=obj(data.control),storeShifts=drawerScopeRows(data.shifts);
 if(!c||!isStoreDrawerRecord(c))return {state:'unknown'};
 // A nonempty stored prior pointer must identify a loaded closed Store record;
 // never turn another booth's shift or a missing referenced record into Store.
 if(c.lastClosedShiftId!=null&&(typeof c.lastClosedShiftId!=='string'||!storeShifts.some(s=>s.id===c.lastClosedShiftId&&['pending_review','reviewed','auto_closed'].includes(s.status))))return {state:'unknown'};
 const opens=storeShifts.filter(s=>s.status==='open');
 if(c.status==='closed'&&c.activeShiftId===null&&opens.length===0)return {state:'closed'};
 if(c.status==='open'&&typeof c.activeShiftId==='string'&&opens.length===1&&opens[0].id===c.activeShiftId)return {state:'open',shift:opens[0]};
 return {state:'unknown'};
}
export function closedRows(data:ClosingData,date:string){
 return drawerScopeRows(data.shifts).filter(s=>s.status==='pending_review'||s.status==='reviewed'||s.status==='auto_closed').filter(s=>{
   const actual=closedAt(s);
   return actual!==null&&indiaDate(actual)===date;
 }).sort((a,b)=>(closedAt(b)??0)-(closedAt(a)??0));
}
export function expenseFlags(data:ClosingData,shiftId:string){
 const linked=data.shifts.some(s=>s.id===shiftId&&isStoreDrawerRecord(s))?data.expenses.filter(row=>row.data.cashierShiftId===shiftId&&storeExpenseCompatible(row.data)):[];
 return {missing:linked.filter(row=>!row.data.reviewStatus||['awaiting_document','legacy_unreviewed'].includes(String(row.data.reviewStatus))).length,
 pending:linked.filter(row=>row.data.reviewStatus==='pending_review').length,
 rejected:linked.filter(row=>row.data.reviewStatus==='rejected').length};
}
