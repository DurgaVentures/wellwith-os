import {createHash} from 'node:crypto';
import {getFirestore,Timestamp,type Firestore,type Transaction,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {canonicalTender,directPaidParts,moneyPaise,type PaidPart,type TenderMethod,type CounterClosingSummary,type CounterTenderTotals,type CounterExpenseEvidence,type CounterExpenseRow,type CounterExpenseSource} from './closingPayments.js';
import {eventDrawerScope,scopedKeys,drawerControl,sameDrawerScope,buildExhibitionClosingSummary} from './exhibitionDrawer.js';
import {counterExpenseDuplicateVoid} from '../expenses/counterExpenseDuplicateVoid.js';
import {counterExpenseCategories} from '../expenses/counterExpenseCategories.js';
const config={cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'} as const;
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
export const activeStaff=(p:any)=>p?.status==='active'&&roles.has(p.role);
export const validShiftId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v)&&v!=='active-control';
const leadership=new Set(['super_admin','owner','manager','accounts']);
const maxRecords=1200,expenseDisplayLimit=30;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function dateInIndia(ms:number){return new Date(ms+19800000).toISOString().slice(0,10);}
export const indiaDayStart=(ms:number)=>Date.parse(dateInIndia(ms)+'T00:00:00+05:30');
function millis(value:any){return typeof value?.toMillis==='function'?value.toMillis():typeof value==='string'?Date.parse(value):NaN;}
type Totals=CounterTenderTotals;
const blank=():Totals=>({cash:0,upi:0,card:0,bank:0});
function add(target:Totals,parts:PaidPart[]){
 for(const part of parts){const key=part.method==='Cash'?'cash':part.method==='UPI'?'upi':part.method==='Card'?'card':'bank';target[key]+=part.paise;}
}
function cashParts(parts:PaidPart[]){return parts.filter(p=>p.method==='Cash').reduce((n,p)=>n+p.paise,0);}
function cashPaid(d:any){const total=moneyPaise(d.totalAmount??d.amountEntered);const paid=d.paidAmount===undefined?total:moneyPaise(d.paidAmount);return total===null||paid===null||paid>total?null:paid;}
function onlyCashJournal(d:any){
 return Array.isArray(d.lines)&&d.lines.some((v:any)=>String(v?.accountCode)==='1000'&&(Number(v.debit)>0||Number(v.credit)>0));
}
function unclearCashJournal(d:any){
 return !Array.isArray(d.lines)||d.lines.some((v:any)=>String(v?.accountCode)==='1000'&&(moneyPaise(v.debit??0)===null||moneyPaise(v.credit??0)===null));
}
function uncertainVoidedCollection(s:any){
 const mode=String(s?.paymentMode??'').trim().toLowerCase();
 return s?.status!==undefined&&s.status!=='completed'&&!['credit','cod'].includes(mode)&&(s.paymentStatus==='paid'||(moneyPaise(s.paidAmount)??0)>0);
}
function storeSale(s:any){return String(s?.channel??s?.transactionChannel??'').trim().toLowerCase()==='store';}
function relevant(d:QueryDocumentSnapshot){return [d.ref.path,d.updateTime.seconds,d.updateTime.nanoseconds];}
// Snapshot of the currently open shared Store counter. All tender figures are in paise.
// Bank/UPI/Card receipts are not cash revenue or bank settlement; petty is counted once.
export async function buildCounterClosingSummary(db:Firestore,tx:Transaction,shiftId:string,shift:Record<string,any>,now:number,includeExpenseEvidence=false):Promise<CounterClosingSummary>{
 if(shift.eventId)return buildExhibitionClosingSummary(db,tx,shiftId,shift,now);
 const started=millis(shift.openedAt??shift.openedAtClient),opening=moneyPaise(shift.openingCash);
 if(!Number.isFinite(started)||started>now||opening===null)throw new HttpsError('failed-precondition','Drawer opening data is incomplete. Contact Accounts.');
 const day=indiaDayStart(now),since=Timestamp.fromMillis(Math.min(started,day)),to=Timestamp.fromMillis(now);
 const readRange=(name:string)=>tx.get(db.collection(name).where('createdAt','>=',since).where('createdAt','<=',to).limit(maxRecords+1));
 const dateFloor=dateInIndia(Math.min(started,day)),dateCeiling=dateInIndia(now);
 const readBusinessDates=(name:string,field:string)=>tx.get(db.collection(name).where(field,'>=',dateFloor).where(field,'<=',dateCeiling).limit(maxRecords+1));
 const [sales,receipts,expenses,supplierPayments,journals,linkedPetty,datedSales,datedReceipts,datedExpenses,datedSuppliers,datedJournals]=await Promise.all([
  readRange('sales'),readRange('customerReceipts'),readRange('expenses'),readRange('supplierPayments'),readRange('journalEntries'),
  tx.get(db.collection('expenses').where('cashierShiftId','==',shiftId).limit(maxRecords+1)),
  readBusinessDates('sales','saleDate'),readBusinessDates('customerReceipts','receiptDate'),
  readBusinessDates('expenses','expenseDate'),readBusinessDates('supplierPayments','paymentDate'),readBusinessDates('journalEntries','entryDate')
 ]);
 if([sales,receipts,expenses,supplierPayments,journals,linkedPetty,datedSales,datedReceipts,datedExpenses,datedSuppliers,datedJournals].some(q=>q.size>maxRecords))
  throw new HttpsError('failed-precondition','Counter records exceed the safe preview limit. Accounts must review.');
 const storeBySale=new Map(sales.docs.map(s=>[s.id,s.data()]));
 // A credit receipt can settle an older invoice; load only the additional matching sale IDs.
 const receiptIds=[...new Set(receipts.docs.map(r=>r.data().saleId).filter((id):id is string=>validShiftId(id)&&!storeBySale.has(id)))];
 const extra=await Promise.all(receiptIds.map(id=>tx.get(db.collection('sales').doc(id))));
 for(const snap of extra)if(snap.exists)storeBySale.set(snap.id,snap.data()!);
 const shiftTotals=blank(),todayTotals=blank(),revisions:any[]=[];
 let otherCash=0,unresolved=0,pettyCash=0,pettyCount=0,todayPettyCash=0;
 const automaticUnclear=new Set<string>();
 const flagAutomatic=(d:QueryDocumentSnapshot)=>{if(includeExpenseEvidence)automaticUnclear.add(d.ref.path);};
 const itemized:Array<{id:string;row:CounterExpenseRow}>=[];let uncertainCount=0,uncertainPaidPaise=0;
 const bySource:CounterExpenseEvidence['bySource']={direct:{count:0,paidPaise:0},staff_request:{count:0,paidPaise:0},legacy_unknown:{count:0,paidPaise:0}};
 // Legacy records with business dates but without payment timestamps cannot
 // safely become real counter cash. Surface them for manual review.
 const missing=new Set<string>();
 const flagMissing=(doc:QueryDocumentSnapshot)=>{
  if((typeof doc.data().createdAt?.toMillis!=='function'||!Number.isFinite(millis(doc.data().createdAt)))&&!missing.has(doc.ref.path)){
   missing.add(doc.ref.path);unresolved++;revisions.push(relevant(doc));
  }
 };
 for(const doc of datedSales.docs){
  const d=doc.data();if(storeSale(d)&&String(d.status??'completed')==='completed')flagMissing(doc);
  if(storeSale(d)&&uncertainVoidedCollection(d)&&typeof d.createdAt?.toMillis!=='function')flagAutomatic(doc);
 }
 for(const doc of datedReceipts.docs)flagMissing(doc);
 for(const doc of datedExpenses.docs)if(!counterExpenseDuplicateVoid(doc.data())){
  const d=doc.data(),method=canonicalTender(d.paymentMode);
  if(method==='Cash')flagMissing(doc);
  if(!method&&typeof d.createdAt?.toMillis!=='function'&&cashPaid(d)!==0)flagAutomatic(doc);
 }
 for(const doc of datedSuppliers.docs){
  const d=doc.data(),method=canonicalTender(d.paymentMode);
  if(method==='Cash')flagMissing(doc);
  if(!method&&typeof d.createdAt?.toMillis!=='function'&&moneyPaise(d.amount)!==0)flagAutomatic(doc);
 }
 for(const doc of datedJournals.docs){const d=doc.data();if(onlyCashJournal(d))flagMissing(doc);if(unclearCashJournal(d)&&typeof d.createdAt?.toMillis!=='function')flagAutomatic(doc);}
 const countParts=(d:QueryDocumentSnapshot,parts:PaidPart[],store:boolean)=>{
  const at=millis(d.data().createdAt),inShift=at>=started,inToday=at>=day;
  if(!store){if(inShift&&cashParts(parts)>0){otherCash++;revisions.push(relevant(d));}return;}
  if(inShift)add(shiftTotals,parts);
  if(inToday)add(todayTotals,parts);
  revisions.push(relevant(d));
 };
 for(const doc of sales.docs){
  const s=doc.data(),parts=directPaidParts(s);
  if(storeSale(s)&&millis(s.createdAt)>=started&&uncertainVoidedCollection(s))flagAutomatic(doc);
  if(parts.issue&&(storeSale(s)||millis(s.createdAt)>=started)){unresolved++;revisions.push(relevant(doc));}
  if(parts.parts.length){
   if(storeSale(s)&&millis(s.createdAt)>=started&&(s.status!=='completed'||s.paymentStatus!=='paid'||moneyPaise(s.paidAmount)!==moneyPaise(s.total??s.subtotal)||(s.balanceDue!==undefined&&moneyPaise(s.balanceDue)!==0)))flagAutomatic(doc);
   countParts(doc,parts.parts,storeSale(s));
  }
 }
 for(const doc of receipts.docs){
  const r=doc.data(),sale=storeBySale.get(String(r.saleId??'')),amount=moneyPaise(r.amount),method=canonicalTender(r.paymentMode);
  const valid=sale&&String(sale.status??'completed')==='completed'&&['credit','cod'].includes(String(sale.paymentMode??'').toLowerCase())
   &&typeof sale.customerId==='string'&&sale.customerId!==''&&r.customerId===sale.customerId&&(!r.invoiceNo||r.invoiceNo===sale.invoiceNo);
  if(!valid||amount===null||!method){unresolved++;revisions.push(relevant(doc));continue;}
  if(amount<=0)continue;
  if(storeSale(sale)&&millis(r.createdAt)>=started&&(typeof r.receiptNo!=='string'||!r.receiptNo.trim()||typeof r.createdBy!=='string'||!r.createdBy.trim()||(r.status!==undefined&&!['paid','completed','received','recorded'].includes(String(r.status)))))flagAutomatic(doc);
  countParts(doc,[{method,paise:amount}],storeSale(sale));
 }
 for(const doc of linkedPetty.docs){
  const d=doc.data(),amt=cashPaid(d),at=millis(d.createdAt);
  revisions.push(relevant(doc));
  if(counterExpenseDuplicateVoid(d))continue;
  if(canonicalTender(d.paymentMode)!=='Cash'||amt===null||typeof d.createdAt?.toMillis!=='function'||!Number.isFinite(at)||at<started||at>now){if(!missing.has(doc.ref.path))unresolved++;continue;}
  pettyCash+=amt;pettyCount++;
  if(includeExpenseEvidence){
   // Exactly the same valid linked rows used by the existing aggregate. No new query,
   // pending request, private description, staff identity, proof, or document ID returned.
   const known=d.recordedFrom==='cashier_shift'&&d.paymentSource==='store_counter';
   const source:CounterExpenseSource=known&&typeof d.staffExpenseRequestId==='string'&&validShiftId(d.staffExpenseRequestId)?'staff_request':known&&d.staffExpenseRequestId==null?'direct':'legacy_unknown';
   const category=counterExpenseCategories.find(v=>v===d.category)??'Unclassified';
   const receiptNo=typeof d.expenseNo==='string'&&/^PC-\d{8}-[A-F0-9]{6,10}$/.test(d.expenseNo)?d.expenseNo:null;
   const paymentEvidence:CounterExpenseRow['paymentEvidence']=d.status==='paid'&&d.paymentStatus==='paid'&&moneyPaise(d.paidAmount)===amt&&amt>0?'recorded_paid':'status_unclear';
   if(paymentEvidence==='status_unclear'){uncertainCount++;uncertainPaidPaise+=amt;}
   if(paymentEvidence==='status_unclear'||source==='legacy_unknown'||d.businessUnit!=='store'||d.createdBy!==shift.cashierUid||d.reviewStatus==='rejected'||!receiptNo)flagAutomatic(doc);
   itemized.push({id:doc.id,row:{receiptNo,category,paidPaise:amt,paidAt:at,source,paymentEvidence}});
   bySource[source].count++;bySource[source].paidPaise+=amt;
  }
 }
 const linkedIds=new Set(linkedPetty.docs.map(d=>d.id));
 for(const doc of expenses.docs){
  const d=doc.data();
  if(counterExpenseDuplicateVoid(d))continue;
  if(d.cashierShiftId&&millis(d.createdAt)>=day&&canonicalTender(d.paymentMode)==='Cash'){const paid=cashPaid(d);if(paid!==null){todayPettyCash+=paid;revisions.push(relevant(doc));}}
  if(!linkedIds.has(doc.id)&&millis(d.createdAt)>=started&&!canonicalTender(d.paymentMode)&&cashPaid(d)!==0)flagAutomatic(doc);
  if(!linkedIds.has(doc.id)&&millis(d.createdAt)>=started&&canonicalTender(d.paymentMode)==='Cash'){
   // Never subtract an expense twice or assume a general cash expense came from this drawer.
   const amt=cashPaid(d);if(amt===null){unresolved++;revisions.push(relevant(doc));}
   else if(amt>0){otherCash++;revisions.push(relevant(doc));}
  }
 }
 for(const doc of supplierPayments.docs){const d=doc.data();if(millis(d.createdAt)>=started){if(canonicalTender(d.paymentMode)==='Cash'&&Number(d.amount)>0){otherCash++;revisions.push(relevant(doc));}else if((!canonicalTender(d.paymentMode)&&moneyPaise(d.amount)!==0)||(canonicalTender(d.paymentMode)==='Cash'&&moneyPaise(d.amount)===null))flagAutomatic(doc);}}
 for(const doc of journals.docs){const d=doc.data();if(millis(d.createdAt)>=started){if(onlyCashJournal(d)){otherCash++;revisions.push(relevant(doc));}if(unclearCashJournal(d))flagAutomatic(doc);}}
 for(const doc of extra)if(doc.exists&&doc.updateTime)revisions.push([doc.ref.path,doc.updateTime.seconds,doc.updateTime.nanoseconds]);
 const summary={version:1 as const,shiftId,date:dateInIndia(now),shiftStartedAt:started,openingCashPaise:opening,shift:shiftTotals,today:todayTotals,pettyCashPaise:pettyCash,pettyCount,todayPettyCashPaise:todayPettyCash,
  expectedCashPaise:opening+shiftTotals.cash-pettyCash,otherCashMovements:otherCash,unresolvedPayments:unresolved,businessDayChanged:started<day};
 revisions.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 // Keep reconciliation hash and stored closing snapshot byte-for-byte compatible.
 // The close callable does not request this transient view.
 const original={...summary,reviewDigest:hash({summary,revisions}),asOf:now};
 if(!includeExpenseEvidence)return original;
 const rows=itemized.sort((a,b)=>b.row.paidAt-a.row.paidAt||a.id.localeCompare(b.id)).slice(0,expenseDisplayLimit).map(v=>v.row);
 const expenseEvidence:CounterExpenseEvidence={rows,totalCount:pettyCount,totalPaidPaise:pettyCash,omittedCount:pettyCount-rows.length,omittedPaidPaise:pettyCash-rows.reduce((sum,r)=>sum+r.paidPaise,0),uncertainCount,uncertainPaidPaise,bySource};
 return {...original,expenseEvidence,automaticCloseEvidence:{version:1,unclearSourceCount:automaticUnclear.size}};
}
export const getCashierClosingSummary=onCall(config,async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const data=request.data,db=getFirestore(),eventId=eventDrawerScope(data);
 if(!data||typeof data!=='object'||!scopedKeys(data,'shiftId',eventId)||!validShiftId(data.shiftId))throw new HttpsError('invalid-argument','Select the open Store drawer.');
 return db.runTransaction(async tx=>{
  const [profile,control,snap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(drawerControl(db,eventId)),tx.get(db.doc('cashierShifts/'+data.shiftId))]);
  const actor=profile.data(),shift=snap.data(),state=control.data();
  if(!activeStaff(actor)||!shift||!sameDrawerScope(shift,eventId)||!sameDrawerScope(state,eventId)||!(shift.cashierUid===uid||leadership.has(actor?.role)))throw new HttpsError('permission-denied','Current cashier or finance leadership required.');
  if(shift.status!=='open'||state?.status!=='open'||state?.activeShiftId!==data.shiftId)throw new HttpsError('failed-precondition','Refresh the current Store drawer.');
  return buildCounterClosingSummary(db,tx,data.shiftId,shift,Date.now(),true);
 });
});
