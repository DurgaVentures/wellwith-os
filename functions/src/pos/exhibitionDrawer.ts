import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {directPaidParts,canonicalTender,moneyPaise,type CounterClosingSummary,type CounterTenderTotals,type PaidPart,type CounterExpenseEvidence,type CounterExpenseRow} from './closingPayments.js';
import {counterExpenseCategories} from '../expenses/counterExpenseCategories.js';
import {counterExpenseDuplicateVoid} from '../expenses/counterExpenseDuplicateVoid.js';

export const eventDrawerId=(v:unknown): v is string => typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
export function eventDrawerScope(d: any):string{
 if(!d||!Object.hasOwn(d,'eventId'))return '';
 if(!eventDrawerId(d.eventId))throw new HttpsError('invalid-argument','Select a valid exhibition.');
 return d.eventId;
}
export const scopedKeys=(d:any,keys:string,eventId:string)=>Object.keys(d??{}).sort().join(',')===(eventId?[...keys.split(','),'eventId'].sort().join(','):keys);
export const drawerControl=(db:Firestore,eventId:string)=>eventId?db.doc('exhibitionCashierControls/'+eventId):db.doc('cashierShifts/active-control');
export const drawerScopeFields=(eventId:string)=>eventId?{eventId}:{};
export function isReviewedExhibitionDrawer(shiftId:string,row:any,eventId:string){
 const a=row?.exhibitionSettlementReview;
 return row?.eventId===eventId&&row.status==='reviewed'&&a?.version===1&&a.bankSettlementVerified===false&&a.reviewedBy===row.reviewedBy&&typeof a.reviewedBy==='string'&&Boolean(a.reviewedAt)&&typeof a.reviewDigest==='string'&&/^[a-f0-9]{64}$/.test(a.reviewDigest)&&a.summary?.shiftId===shiftId&&a.observedCashPaise===moneyPaise(row.closingCash)&&Number.isSafeInteger(a.observedCashPaise)&&Number.isSafeInteger(a.observedUpiPaise)&&Number.isSafeInteger(a.observedCardPaise);
}
export const sameDrawerScope=(row:any,eventId:string)=>eventId?row?.eventId===eventId:!Object.hasOwn(row??{},'eventId');
const managers=new Set(['super_admin','owner','manager']);
const businessDate=(now:number)=>new Date(now+19800000).toISOString().slice(0,10);
export function validateEventDrawer(event:DocumentSnapshot|null,actor:any,uid:string,eventId:string,mode:'open'|'activity'|'close'){
 if(!eventId)return;
 const e=event?.data();
 if(!e||e.stockScopeVersion!==1||!['active','closing'].includes(e.status)||e.closedAt!==undefined||e.closedBy!==undefined||e.stockReconciliation!==undefined)throw new HttpsError('failed-precondition','Exhibition is unavailable for drawer operations.');
 if(mode==='open'&&(e.status!=='active'||e.startDate>businessDate(Date.now())||e.endDate<businessDate(Date.now())))throw new HttpsError('failed-precondition','Open an active exhibition drawer within its event dates.');
 if(mode!=='close'&&!managers.has(actor?.role)&&!(Array.isArray(e.staffUids)&&e.staffUids.includes(uid)))throw new HttpsError('permission-denied','You are not assigned to this exhibition.');
}
const epoch=(v:any)=>typeof v?.toMillis==='function'?v.toMillis():NaN;
const blank=():CounterTenderTotals=>({cash:0,upi:0,card:0,bank:0});
const add=(totals:CounterTenderTotals,parts:PaidPart[])=>{for(const p of parts)totals[p.method==='Cash'?'cash':p.method==='UPI'?'upi':p.method==='Card'?'card':'bank']+=p.paise;};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const revision=(d:QueryDocumentSnapshot)=>[d.ref.path,d.updateTime.seconds,d.updateTime.nanoseconds];

// The event control identifies one drawer per booth and every counted record carries
// that exact event/shift. Never infer an exhibition till from a date, cashier, or
// another event. Reuse the canonical existing POS paid tender parser.
export async function buildExhibitionClosingSummary(db:Firestore,tx:Transaction,shiftId:string,shift:Record<string,any>,now:number):Promise<CounterClosingSummary>{
 const eventId=shift.eventId,started=epoch(shift.openedAt),opening=moneyPaise(shift.openingCash);
 if(!eventDrawerId(eventId)||!Number.isFinite(started)||started>now||opening===null)throw new HttpsError('failed-precondition','Exhibition drawer opening data is incomplete.');
 const day=Date.parse(businessDate(now)+'T00:00:00+05:30'),max=1200;
 const reads=await Promise.all([
  tx.get(db.collection('sales').where('exhibitionId','==',eventId).limit(max+1)),
  tx.get(db.collection('expenses').where('exhibitionId','==',eventId).limit(max+1)),
  tx.get(db.collection('sales').where('cashierShiftId','==',shiftId).limit(max+1)),
  tx.get(db.collection('expenses').where('cashierShiftId','==',shiftId).limit(max+1)),
  tx.get(db.collection('customerReceipts').where('cashierShiftId','==',shiftId).limit(max+1))
 ]);
 if(reads.some(r=>r.size>max))throw new HttpsError('failed-precondition','Exhibition records exceed safe preview size. Accounts must review.');
 const [sales,expenses,linkedSales,linkedExpenses,receipts]=reads,totals=blank(),today=blank(),revisions:any[]=[];
 const salesById=new Map(sales.docs.map(d=>[d.id,d.data()]));let unresolved=0,other=0,petty=0,pettyCount=0,todayPetty=0;
 const seen=new Set<string>(),itemized:CounterExpenseRow[]=[];let uncertainCount=0,uncertainPaidPaise=0;
 const mark=(d:QueryDocumentSnapshot)=>{if(!seen.has(d.ref.path)){seen.add(d.ref.path);revisions.push(revision(d));}};
 const linkIds=new Set(linkedSales.docs.map(d=>d.id));
 for(const d of linkedSales.docs)if(d.get('exhibitionId')!==eventId||d.get('channel')!=='exhibition'){unresolved++;mark(d);}
 for(const d of sales.docs){const s=d.data(),at=epoch(s.createdAt),linked=linkIds.has(d.id);if(!linked&&(!Number.isFinite(at)||at<Math.min(day,started)||at>now))continue;
  if(s.channel!=='exhibition'||!Number.isFinite(at)||at>now||(linked&&at<started)){unresolved++;mark(d);continue;}
  const parts=directPaidParts(s);mark(d);
  if(parts.issue||(s.status!=='completed'&&(moneyPaise(s.paidAmount)??0)>0)){if(linked||at>=started)unresolved++;continue;}
  if(linked)add(totals,parts.parts);else if(at>=started&&parts.parts.some(p=>p.method==='Cash'))other++;
  if(at>=day)add(today,parts.parts);
 }
 const expenseIds=new Set(linkedExpenses.docs.map(d=>d.id));
 for(const d of linkedExpenses.docs)if(d.get('exhibitionId')!==eventId||d.get('businessUnit')!=='exhibition'){unresolved++;mark(d);}
 for(const d of expenses.docs){const s=d.data(),at=epoch(s.createdAt),linked=expenseIds.has(d.id);if(counterExpenseDuplicateVoid(s))continue;if(!linked&&(!Number.isFinite(at)||at<Math.min(day,started)||at>now))continue;
  const paid=moneyPaise(s.paidAmount);if(linked&&(s.businessUnit!=='exhibition'||s.paymentSource!=='exhibition_counter'||canonicalTender(s.paymentMode)!=='Cash'||paid===null||s.status!=='paid'||!Number.isFinite(at)||at<started||at>now)){unresolved++;mark(d);continue;}
  if(canonicalTender(s.paymentMode)==='Cash'&&paid!==null){mark(d);if(linked){petty+=paid;pettyCount++;const confirmed=s.paymentStatus==='paid'&&s.recordedFrom==='cashier_shift'&&paid>0&&s.createdBy===shift.cashierUid&&typeof s.expenseNo==='string'&&/^PC-\d{8}-[A-F0-9]{6,10}$/.test(s.expenseNo);if(!confirmed){uncertainCount++;uncertainPaidPaise+=paid;}itemized.push({receiptNo:typeof s.expenseNo==='string'&&/^PC-\d{8}-[A-F0-9]{6,10}$/.test(s.expenseNo)?s.expenseNo:null,category:counterExpenseCategories.find(c=>c===s.category)??'Unclassified',paidPaise:paid,paidAt:at,source:'direct',paymentEvidence:confirmed?'recorded_paid':'status_unclear'});}else if(at>=started&&paid>0)other++;if(at>=day&&typeof s.cashierShiftId==='string'&&s.paymentSource==='exhibition_counter')todayPetty+=paid;}
 }
 for(const d of receipts.docs){const r=d.data(),s=salesById.get(String(r.saleId??'')),at=epoch(r.createdAt),amount=moneyPaise(r.amount),method=canonicalTender(r.paymentMode);mark(d);
  if(!s||r.exhibitionId!==eventId||!['credit','cod'].includes(String(s.paymentMode??'').toLowerCase())||!s.customerId||r.customerId!==s.customerId||s.status!=='completed'||!Number.isFinite(at)||at<started||at>now||amount===null||!method||(r.invoiceNo&&r.invoiceNo!==s.invoiceNo)){unresolved++;continue;}
  add(totals,[{method,paise:amount}]);if(at>=day)add(today,[{method,paise:amount}]);
 }
 const summary={version:1 as const,shiftId,date:businessDate(now),shiftStartedAt:started,openingCashPaise:opening,shift:totals,today,pettyCashPaise:petty,pettyCount,todayPettyCashPaise:todayPetty,expectedCashPaise:opening+totals.cash-petty,otherCashMovements:other,unresolvedPayments:unresolved,businessDayChanged:started<day};
 revisions.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const rows=itemized.sort((a,b)=>b.paidAt-a.paidAt).slice(0,30);const expenseEvidence:CounterExpenseEvidence={rows,totalCount:pettyCount,totalPaidPaise:petty,omittedCount:pettyCount-rows.length,omittedPaidPaise:petty-rows.reduce((n,r)=>n+r.paidPaise,0),uncertainCount,uncertainPaidPaise,bySource:{direct:{count:pettyCount,paidPaise:petty},staff_request:{count:0,paidPaise:0},legacy_unknown:{count:0,paidPaise:0}}};
 return {...summary,reviewDigest:hash({eventId,summary,revisions}),asOf:now,expenseEvidence,automaticCloseEvidence:{version:1,unclearSourceCount:unresolved+uncertainCount}};
}

// Finance review records observed collections, not bank settlement. The original
// physical count, original closing reconciliation and event stock remain unchanged.
// Exact preview digest and request receipt make retries safe.
export async function reviewEventDrawerSettlement(db:Firestore,uid:string,d:any,eventId:string){
 const preview=d.action==='preview_event_settlement',keys=preview?'action,eventId,shiftId':'action,eventId,observedCard,observedUpi,reason,requestId,reviewDigest,shiftId';
 if(!eventDrawerId(d.shiftId)||Object.keys(d).sort().join(',')!==keys||(!preview&&(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId??'')||!/^[a-f0-9]{64}$/.test(d.reviewDigest??'')||typeof d.reason!=='string'||d.reason.trim().length<5||d.reason.length>3000||moneyPaise(d.observedUpi)===null||moneyPaise(d.observedCard)===null)))throw new HttpsError('invalid-argument','Check the latest exhibition drawer and review details.');
 const shiftRef=db.doc('cashierShifts/'+d.shiftId),controlRef=drawerControl(db,eventId),actorRef=db.doc('users/'+uid);
 const requestKey=preview?'':hash([eventId,uid,d.requestId.toLowerCase()]),receipt=requestKey?db.doc('cashierInterventionRequests/'+requestKey):null;
 const digest=preview?'':hash([d.reviewDigest,d.shiftId,eventId,d.observedUpi,d.observedCard,d.reason.trim()]);
 return db.runTransaction(async tx=>{
  const [actor,shift,control,prior]=await Promise.all([tx.get(actorRef),tx.get(shiftRef),tx.get(controlRef),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(actor.get('status')!=='active'||!['owner','super_admin','manager','accounts'].includes(actor.get('role')))throw new HttpsError('permission-denied','Finance leadership required.');
  if(prior?.exists){if(prior.get('uid')!==uid||prior.get('digest')!==digest)throw new HttpsError('already-exists','Settlement request used with different details.');return {reviewed:true,replayed:true,shiftId:d.shiftId};}
  const row=shift.data(),c=control.data(),at=epoch(row?.closedAt),actualCash=moneyPaise(row?.closingCash);
  if(!row||!sameDrawerScope(row,eventId)||!sameDrawerScope(c,eventId)||row.status!=='pending_review'||c?.status!=='closed'||c.activeShiftId!==null||c.lastClosedShiftId!==d.shiftId||!Number.isFinite(at)||actualCash===null)throw new HttpsError('failed-precondition','Only the latest pending closed exhibition drawer may be reviewed.');
  const summary=await buildExhibitionClosingSummary(db,tx,d.shiftId,row,at);
  const reviewDigest=hash([summary.reviewDigest,actualCash,shift.updateTime?.seconds,shift.updateTime?.nanoseconds,control.updateTime?.seconds,control.updateTime?.nanoseconds]);
  if(preview)return {ready:true,shiftId:d.shiftId,eventId,reviewDigest,summary,observedCashPaise:actualCash,existingUpiPaise:row.closingReconciliation?.observedUpiPaise??null,existingCardPaise:row.closingReconciliation?.observedCardPaise??null};
  if(reviewDigest!==d.reviewDigest)throw new HttpsError('failed-precondition','Settlement activity changed; refresh the review.');
  const observedUpiPaise=moneyPaise(d.observedUpi)!,observedCardPaise=moneyPaise(d.observedCard)!;
  const settlement={version:1,reviewDigest,summary,observedCashPaise:actualCash,observedUpiPaise,observedCardPaise,variances:{cashPaise:actualCash-summary.expectedCashPaise,upiPaise:observedUpiPaise-summary.shift.upi,cardPaise:observedCardPaise-summary.shift.card},reason:d.reason.trim(),reviewedBy:uid,reviewedAt:FieldValue.serverTimestamp(),bankSettlementVerified:false};
  tx.update(shiftRef,{status:'reviewed',exhibitionSettlementReview:settlement,reviewedBy:uid,reviewedAt:FieldValue.serverTimestamp()});
  tx.create(shiftRef.collection('managerEvents').doc(requestKey),{...settlement,kind:'exhibition_settlement_review',eventId,shiftId:d.shiftId,requestDigest:digest});
  tx.create(receipt!,{eventId,shiftId:d.shiftId,uid,digest,createdAt:FieldValue.serverTimestamp()});
  return {reviewed:true,replayed:false,shiftId:d.shiftId};
 });
}

// No event drawer can close while its original offline/receipt recovery intent
// remains unresolved. Read in the same transaction as closing the control.
export async function requireNoPreparedDrawerAttempt(db:Firestore,tx:Transaction,eventId:string,drawerId:string){
 if(!eventId)return;
 const rows=await tx.get(db.collection('exhibitionPosAttempts').where('drawerId','==',drawerId).limit(1001));
 if(rows.size>1000||rows.docs.some(row=>row.get('eventId')!==eventId||!['committed','cancelled'].includes(row.get('status'))||row.get('status')==='cancelled'&&row.get('paymentResolutionConfirmed')!==true))throw new HttpsError('failed-precondition','Recover or explicitly resolve all saved payment attempts for this exhibition drawer before closing.');
 const committed=rows.docs.filter(row=>row.get('status')==='committed');
 for(const row of committed)if(!eventDrawerId(row.get('saleId')))throw new HttpsError('failed-precondition','A committed exhibition payment receipt has no matching sale.');
 const sales=await Promise.all(committed.map(row=>tx.get(db.doc('sales/'+row.get('saleId')))));
 for(let i=0;i<committed.length;i++)if(!matchesCommittedExhibitionAttempt(committed[i].id,committed[i].data(),sales[i].data(),sales[i].id))throw new HttpsError('failed-precondition','A committed exhibition payment receipt does not match its sale. Contact Accounts.');
}

export function matchesCommittedExhibitionAttempt(attemptId:string,attempt:any,sale:any,saleId:string){
 return attempt?.status==='committed'&&attempt.saleId===saleId&&typeof attempt.invoiceNo==='string'&&attempt.invoiceNo&&typeof attempt.fingerprint==='string'&&attempt.fingerprint&&sale?.channel==='exhibition'&&sale.exhibitionScopeVersion===1&&sale.exhibitionId===attempt.eventId&&sale.cashierShiftId===attempt.drawerId&&sale.exhibitionAttemptId===attemptId&&sale.exhibitionAttemptFingerprint===attempt.fingerprint&&sale.invoiceNo===attempt.invoiceNo&&sale.createdBy===attempt.uid;
}
