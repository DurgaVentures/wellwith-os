import {counterExpenseDuplicateVoid} from '../../../functions/src/expenses/counterExpenseDuplicateVoid';
export type ManagerEvent = {id:string;eventName:string;venue?:string;city?:string;status:string;startDate:string;endDate:string;dailySalesTarget?:number;staffUids?:string[];isPosConfig?:boolean;stockScopeVersion?:number};
export type ManagerSale = {id:string;channel?:string;status?:string;saleDate?:string;exhibitionId?:string;invoiceNo?:string;total?:number;paidAmount?:number;paymentStatus?:string};
export type ManagerExpense = {id:string;businessUnit?:string;exhibitionId?:string;expenseDate?:string;totalAmount?:number;description?:string};
export type ManagerStock = {id:string;warehouseId?:string;warehouseType?:string;exhibitionId?:string;productId?:string;productName?:string;batchNo?:string;remainingQty?:number;status?:string;expiryDate?:string;openingStockClosed?:boolean;openingStockClosedId?:string};
export type ManagerShift = {id:string;eventId?:string;status?:string;closingCash?:number;expectedCash?:number;variance?:number;reviewedBy?:string;exhibitionSettlementReview?:{version?:number;bankSettlementVerified?:boolean;reviewedBy?:string;reviewedAt?:unknown;reviewDigest?:string;summary?:{shiftId?:string};observedCashPaise?:number;observedUpiPaise?:number;observedCardPaise?:number}};
const validMoney=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const total=(rows:unknown[],read:(v:any)=>unknown)=>rows.every(x=>validMoney(read(x)))?Math.round(rows.reduce<number>((n,x)=>n+Number(read(x)),0)*100)/100:null;
export function reviewedManagerShift(shift:ManagerShift){
 const a=shift.exhibitionSettlementReview;
 return shift.status==='reviewed'&&a?.version===1&&a.bankSettlementVerified===false&&typeof shift.reviewedBy==='string'&&a.reviewedBy===shift.reviewedBy&&Boolean(a.reviewedAt)&&/^[a-f0-9]{64}$/.test(a.reviewDigest??'')&&a.summary?.shiftId===shift.id&&validMoney(shift.closingCash)&&a.observedCashPaise===Math.round(shift.closingCash*100)&&Number.isSafeInteger(a.observedCashPaise)&&Number.isSafeInteger(a.observedUpiPaise)&&Number.isSafeInteger(a.observedCardPaise);
}
export function eventPhase(event:ManagerEvent,today:string){
 if(event.status==='closing')return 'Closing';
 if(event.status==='closed'||event.endDate<today)return 'Completed';
 if(event.status==='active'&&event.startDate<=today&&event.endDate>=today)return 'Live';
 return 'Upcoming';
}
export function exhibitionManagerSummary(events:ManagerEvent[],sales:ManagerSale[],expenses:ManagerExpense[],stocks:ManagerStock[],today:string,start:string,end:string,complete:{sales:boolean;expenses:boolean;stocks:boolean},expenseEventId=''){
 const canonical=events.filter(e=>!e.isPosConfig), ids=new Set(canonical.map(e=>e.id));
 const inRange=(v?:string)=>!!v&&v>=start&&v<=end;
 const bills=sales.filter(s=>s.channel==='exhibition'&&s.status==='completed'&&inRange(s.saleDate));
 const costs=expenses.filter(e=>!counterExpenseDuplicateVoid(e)&&e.businessUnit==='exhibition'&&(expenseEventId?e.exhibitionId===expenseEventId&&!!e.expenseDate&&e.expenseDate<=today:inRange(e.expenseDate)));
 const lots=stocks.filter(s=>s.warehouseId==='exhibition'&&s.warehouseType==='exhibition'&&s.status==='active'&&!s.openingStockClosed&&!Object.hasOwn(s,'openingStockClosedId')&&typeof s.remainingQty==='number'&&s.remainingQty>0&&(!s.expiryDate||s.expiryDate>=today));
 function summary(key:string|null,event?:ManagerEvent){
  const match=(id?:string)=>key===null?!id||!ids.has(id):id===key;
  const saleRows=bills.filter(s=>match(s.exhibitionId)),todayRows=saleRows.filter(s=>s.saleDate===today),expenseRows=costs.filter(e=>match(e.exhibitionId)),stockRows=lots.filter(s=>match(s.exhibitionId));
  const todaySales=complete.sales?total(todayRows,s=>s.total):null,periodSales=complete.sales?total(saleRows,s=>s.total):null,recordedExpenses=complete.expenses?total(expenseRows,e=>e.totalAmount):null;
  const target=event&&validMoney(event.dailySalesTarget)&&event.dailySalesTarget>0?event.dailySalesTarget:null;
  return {event, saleRows,expenseRows,stockRows,todaySales,todayBills:complete.sales?todayRows.length:null,periodSales,periodBills:complete.sales?saleRows.length:null,recordedExpenses,paid:complete.sales?total(saleRows,s=>s.paidAmount):null,stockUnits:complete.stocks?total(stockRows,s=>s.remainingQty):null,staffCount:event?.staffUids?new Set(event.staffUids.filter(Boolean)).size:null,target,targetPct:target&&todaySales!==null?Math.round(todaySales/target*100):null};
 }
 const rows=canonical.map(e=>summary(e.id,e)),historical=summary(null as string|null);
 const exact=rows.flatMap(r=>r.saleRows),exactToday=exact.filter(s=>s.saleDate===today);
 return {rows,historical,combined:{todaySales:complete.sales?total(exactToday,s=>s.total):null,todayBills:complete.sales?exactToday.length:null,periodSales:complete.sales?total(exact,s=>s.total):null,periodBills:complete.sales?exact.length:null}};
}
