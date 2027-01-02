// Read-only actuals projection: no pricing estimates, allocation guesses or financial writes.
import {eventDays,isDate,reconcileEvidence,type Raw,type EventPeriod} from '../../../functions/src/exhibition/exhibitionPredictorMath';
import {counterExpenseDuplicateVoid} from '../../../functions/src/expenses/counterExpenseDuplicateVoid';
export type PnlSources={sales:Raw[];credits:Raw[];expenses:Raw[];movements:Raw[];batches:Raw[];rangeSales:Raw[];rangeExpenses:Raw[]};
const money=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-4?Math.round(v*100):null;
const add=(a:number|null,b:number|null)=>a===null||b===null||!Number.isSafeInteger(a+b)?null:a+b;
const sum=(values:(number|null)[])=>values.reduce<number|null>(add,0);
const minus=(a:number|null,b:number|null)=>a===null||b===null||!Number.isSafeInteger(a-b)?null:a-b;
const margin=(profit:number|null,revenue:number|null)=>profit===null||revenue===null||revenue<=0?null:profit/revenue*100;
const qty=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const unique=(r:Raw[])=>new Set(r.map(x=>x.id)).size===r.length;
const text=(v:unknown)=>typeof v==='string'?v:'';
const inc=(m:Map<string,number>,id:string,q:number)=>m.set(id,(m.get(id)??0)+q);
const expenseIncluded=(v:Record<string,any>)=>!counterExpenseDuplicateVoid(v)&&!['void','cancelled','rejected'].includes(v.status)&&v.reviewStatus!=='rejected';
function expenseCost(v:Record<string,any>):number|null{
 if(v.expenseNature==='capital')return 0;
 const gross=money(v.totalAmount);
 if(v.itcEligible!==true)return gross;
 const inputGst=money(v.gstAmount),itc=money(v.itcAmount);
 return gross===null||inputGst===null||itc===null||itc>inputGst||inputGst>gross?null:gross-itc;
}
function soldCost(row:Raw,movements:Raw[],batches:Map<string,Raw>,hasCredits:boolean,eventId:string):number|null{
 const s=row.data;
 if(hasCredits||s.creditNoteAmount>0||s.lastCreditNoteId||s.lastSalesReturnId||s.adjustedStock||s.saleDateCorrectionId||s.stockDeficitId||s.stockShortageLines?.length||s.procurementShortfalls?.length||s.stockFulfilmentStatus==='shortage_pending'||!Array.isArray(s.items)||!s.items.length)return null;
 const expected=new Map<string,number>(),actual=new Map<string,number>();
 for(const item of s.items){
  const id=text(item?.productId),q=item?.stockQuantity;
  if(!id||!qty(q)||item?.stockFulfilment?.status==='shortage_pending')return null;
  inc(expected,id,q);
 }
 let total:number|null=0;
 for(const {data:m} of movements){
  if(m.type!=='sales_out'||m.sourceType!=='pos_sale'||m.sourceId!==row.id||m.referenceNo!==s.invoiceNo||m.movementDate!==s.saleDate||m.channel!=='exhibition'||(m.exhibitionId&&m.exhibitionId!==eventId)||m.warehouseId&&m.warehouseId!=='exhibition')return null;
  const b=batches.get(text(m.batchId))?.data,q=m.quantity,id=text(m.productId);
  if(!b||b.productId!==id||b.warehouseId!=='exhibition'||(b.exhibitionId&&b.exhibitionId!==eventId)||!expected.has(id)||!qty(q)||text(m.batchNo)!==text(b.batchNo))return null;
  // Existing operational journal: use recorded movement cost, otherwise the
  // matching recorded inventory lot. Never fall back to current Product Master.
  const cost=m.unitCost===undefined||m.unitCost===null?b.unitCost:m.unitCost;
  if(typeof cost!=='number'||!Number.isFinite(cost)||cost<=0)return null;
  const value=Math.round(q*cost*100);
  if(!Number.isSafeInteger(value)||value<0)return null;
  total=add(total,value);inc(actual,id,q);
 }
 return [...expected].every(([id,q])=>Math.abs((actual.get(id)??0)-q)<=1e-7)&&!([...actual.keys()].some(id=>!expected.has(id)))?total:null;
}
export type PnlDay={date:string;bills:number|null;gross:number|null;credits:number|null;revenue:number|null;cogs:number|null;grossProfit:number|null;expenses:number|null;netProfit:number|null;margin:number|null;outside:boolean};
export function exhibitionPnl(event:EventPeriod,asOf:string,source:PnlSources,canonicalIds:ReadonlySet<string>){
 // A bad historical invoice must not erase verified operating expenses or
 // unrelated in-period invoice rows. Report each conflicting exact link
 // separately and withhold full net profit, without editing its source.
 const eventDates=eventDays(event.startDate,event.endDate).filter(d=>d<=asOf);
 const allCompleted=source.sales.filter(s=>s.data.exhibitionId===event.id&&s.data.status==='completed');
 const references=new Map<string,number>();
 for(const r of allCompleted){const ref=text(r.data.invoiceNo).trim();if(ref)inc(references,ref,1);}
 const exceptionRows=allCompleted.flatMap(r=>{
  const v=r.data,ref=text(v.invoiceNo).trim(),date=text(v.saleDate);
  const reason=v.channel!=='exhibition'?'Linked invoice has a non-exhibition channel':
   !isDate(v.saleDate)?'Invalid or missing sale date':
   date<event.startDate||date>event.endDate?'Sale date is outside the exhibition dates':
   date>asOf?'Completed invoice is dated after the report date':
   !ref?'Missing invoice number':(references.get(ref)??0)>1?'Duplicate linked invoice number':'';
  return reason?[{id:r.id,invoiceNo:ref||'Missing invoice number',date:date||'Missing sale date',gross:money(v.total),reason}]:[];
 });
 const excludedIds=new Set(exceptionRows.map(r=>r.id));
 const sales=source.sales.filter(r=>!excludedIds.has(r.id)),credits=source.credits.filter(r=>!excludedIds.has(text(r.data.saleId)));
 // Existing GST and credit evidence math, applied only to the exact in-date
 // cohort. Expense projection is independent and never lost on sales failure.
 const evidence=reconcileEvidence(event,asOf,sales,credits,[]);
 const byId=(rows:Raw[])=>new Map(rows.map(r=>[r.id,r.data]));
 function stable(v:any):string{if(v===null||typeof v!=='object')return JSON.stringify(v)??'undefined';if(Array.isArray(v))return '['+v.map(stable).join(',')+']';return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';}
 const overlaps=(all:Raw[],range:Raw[],field:string)=>{
  const a=byId(all),b=byId(range),match=(v:Record<string,any>)=>v.exhibitionId===event.id&&isDate(v[field])&&v[field]>=event.startDate&&v[field]<=event.endDate&&v[field]<=asOf;
  return all.filter(r=>match(r.data)).every(r=>b.has(r.id)&&stable(b.get(r.id))===stable(r.data))&&range.filter(r=>match(r.data)).every(r=>a.has(r.id)&&stable(a.get(r.id))===stable(r.data));
 };
 const valid=[source.sales,source.credits,source.movements,source.batches,source.rangeSales].every(unique)&&evidence.complete&&overlaps(source.sales,source.rangeSales,'saleDate');
 const scopedSales=sales.filter(s=>s.data.exhibitionId===event.id&&s.data.channel==='exhibition'&&s.data.status==='completed'&&eventDates.includes(s.data.saleDate));
 const unknownSales=source.rangeSales.filter(r=>r.data.channel==='exhibition'&&r.data.status==='completed'&&!canonicalIds.has(text(r.data.exhibitionId))&&eventDates.includes(r.data.saleDate));
 const unknownExpenses=source.rangeExpenses.filter(r=>r.data.businessUnit==='exhibition'&&!canonicalIds.has(text(r.data.exhibitionId))&&expenseIncluded(r.data)&&eventDates.includes(r.data.expenseDate));
 const linked=source.expenses.filter(r=>r.data.exhibitionId===event.id&&r.data.businessUnit==='exhibition'&&expenseIncluded(r.data)&&(!isDate(r.data.expenseDate)||r.data.expenseDate<=asOf));
 const rejected=source.expenses.filter(r=>r.data.exhibitionId===event.id&&r.data.businessUnit==='exhibition'&&r.data.reviewStatus==='rejected'&&r.data.expenseDate<=asOf);
 const invalidExpense=linked.some(r=>!isDate(r.data.expenseDate)||expenseCost(r.data)===null);
 const expNos=linked.map(r=>text(r.data.expenseNo).trim()).filter(Boolean);
 const expenseConflicts=source.expenses.filter(r=>r.data.exhibitionId===event.id&&r.data.businessUnit!=='exhibition'&&expenseIncluded(r.data)&&(!isDate(r.data.expenseDate)||r.data.expenseDate<=asOf)).length;
 const expenseComplete=unique(source.expenses)&&unique(source.rangeExpenses)&&overlaps(source.expenses,source.rangeExpenses,'expenseDate')&&!invalidExpense&&new Set(expNos).size===expNos.length&&!expenseConflicts;
 const pendingRows=linked.filter(r=>r.data.reviewStatus!=='approved');
 const billsByDate=new Map<string,Raw[]>(),movementsBySale=new Map<string,Raw[]>(),notes=new Set(credits.map(r=>r.data.saleId)),batches=new Map(source.batches.map(r=>[r.id,r]));
 for(const m of source.movements){const id=text(m.data.sourceId),arr=movementsBySale.get(id)??[];arr.push(m);movementsBySale.set(id,arr);}
 for(const s of scopedSales){const arr=billsByDate.get(s.data.saleDate)??[];arr.push(s);billsByDate.set(s.data.saleDate,arr);}
 const dates=[...new Set([...eventDates,...linked.map(r=>r.data.expenseDate).filter(isDate)])].sort();
 const days:PnlDay[]=dates.map(date=>{
  const e=evidence.days.find(d=>d.date===date),outside=!eventDates.includes(date),bills=billsByDate.get(date)??[];
  const revenue=valid?(outside?0:e?.netSalesPaise??null):null;
  const cogs=valid?sum(bills.map(r=>soldCost(r,movementsBySale.get(r.id)??[],batches,notes.has(r.id),event.id))):null;
  const expenses=expenseComplete?sum(linked.filter(r=>r.data.expenseDate===date).map(r=>expenseCost(r.data))):null;
  const grossProfit=minus(revenue,cogs);
  // If unassigned candidates exist, even a correctly linked subset does not
  // represent the full day's/event's profit. Keep the affected net withheld.
  const held=exceptionRows.length>0||unknownSales.some(s=>s.data.saleDate===date)||unknownExpenses.some(s=>s.data.expenseDate===date)||rejected.some(s=>s.data.expenseDate===date);
  const netProfit=held?null:minus(grossProfit,expenses);
  return {date,bills:valid?(outside?0:e?.billCount??null):null,gross:valid?(outside?0:e?.grossPaise??null):null,credits:valid?(outside?0:e?.creditGrossPaise??null):null,revenue,cogs,grossProfit,expenses,netProfit,margin:margin(netProfit,revenue),outside};
 });
 const total=(key:keyof Omit<PnlDay,'date'|'outside'|'margin'>)=>valid?sum(days.map(r=>r[key])):null;
 const revenue=total('revenue'),cogs=total('cogs'),expenses=expenseComplete?sum(linked.map(r=>expenseCost(r.data))):null,grossProfit=minus(revenue,cogs);
 const netProfit=exceptionRows.length||unknownSales.length||unknownExpenses.length||rejected.length||!valid||!expenseComplete||!eventDates.length?null:minus(grossProfit,expenses);
 return {valid,reason:valid?'':evidence.reason||'Incomplete, repeated or changed invoice evidence. Refresh before using these totals.',expenseComplete,expenseConflicts,expenseReason:expenseComplete?'':'Expense date, amount, identity or source evidence needs review.',exceptionRows,exceptionGross:sum(exceptionRows.map(r=>r.gross)),days,bills:total('bills'),gross:total('gross'),credits:total('credits'),revenue,cogs,grossProfit,expenses,netProfit,margin:margin(netProfit,revenue),unknownSales:unknownSales.length,unknownExpenses:unknownExpenses.length,heldCostDays:valid?days.filter(r=>!!r.bills&&r.cogs===null).length:0,pendingExpenses:pendingRows.length,pendingExpenseTotal:expenseComplete?sum(pendingRows.map(r=>expenseCost(r.data))):null,rejectedExpenses:rejected.length,expenseCount:linked.length,capitalExpenses:linked.filter(r=>r.data.expenseNature==='capital').length,expenseRows:linked.map(r=>({id:r.id,date:text(r.data.expenseDate),category:text(r.data.category),description:text(r.data.description),recorded:money(r.data.totalAmount),cost:expenseCost(r.data),review:text(r.data.reviewStatus)||'legacy_unreviewed',capital:r.data.expenseNature==='capital'})),postEventCredits:evidence.postEventNotes};

}
export type ExhibitionPnl=ReturnType<typeof exhibitionPnl>;
