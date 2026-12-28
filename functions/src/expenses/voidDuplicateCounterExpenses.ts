import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {buildCounterClosingSummary,validShiftId} from '../pos/cashierClosingSummary.js';
import {moneyPaise} from '../pos/closingPayments.js';
import {isEligibleDirectCounterExpense,validCounterExpenseNo,validCounterCorrectionVersion,type CounterExpenseDuplicateVoid} from './counterExpenseDuplicateVoid.js';

const owners=new Set(['owner','super_admin']);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const version=(s:{updateTime?:{seconds:number;nanoseconds:number}})=>s.updateTime?String(s.updateTime.seconds)+':'+String(s.updateTime.nanoseconds):null;
const actualTimestamp=(v:any)=>typeof v?.toMillis==='function'&&Number.isFinite(v.toMillis())?v.toMillis():null;
function check(message:string):never{throw new HttpsError('failed-precondition',message);}
const recordId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const isUnreviewed=(v:any)=>['awaiting_document','pending_review'].includes(String(v.reviewStatus))&&![v.supplierInvoiceNo,v.paymentReference,v.attachmentUrl].some(x=>typeof x==='string'&&x.trim())&&Array.isArray(v.attachments)&&v.attachments.length===0;

// A narrowly scoped administrative correction of duplicate *records*, not a refund.
// Original paid amounts, expense numbers, request receipts, and review history remain
// unchanged. Reader/guard releases must be verified live before exporting this action.
export const voidDuplicateCounterExpenses=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['preview','commit'].includes(d.action)||Object.keys(d).sort().join(',')!==(d.action==='preview'?'action,duplicateExpenseNos,reason,retainedExpenseNo,shiftId':'action,duplicateExpenseNos,reason,requestId,retainedExpenseNo,reviewDigest,shiftId')||!validShiftId(d.shiftId)||!validCounterExpenseNo(d.retainedExpenseNo)||!Array.isArray(d.duplicateExpenseNos)||d.duplicateExpenseNos.length<1||d.duplicateExpenseNos.length>2||!d.duplicateExpenseNos.every(validCounterExpenseNo)||new Set(d.duplicateExpenseNos).size!==d.duplicateExpenseNos.length||d.duplicateExpenseNos.includes(d.retainedExpenseNo)||typeof d.reason!=='string'||d.reason.trim().length<15||d.reason.trim().length>300||(d.action==='commit'&&(!uuid(d.requestId)||!validCounterCorrectionVersion(d.reviewDigest))))throw new HttpsError('invalid-argument','Select the exact retained staff payout and one or two duplicate direct receipt numbers, and enter the correction reason.');
 const shiftId:string=d.shiftId,retainedNo:string=d.retainedExpenseNo,duplicateNos:string[]=[...d.duplicateExpenseNos].sort(),reason:string=d.reason.trim();
 const payload={shiftId,retainedExpenseNo:retainedNo,duplicateExpenseNos:duplicateNos,reason};
 const db=getFirestore(),profileRef=db.doc('users/'+uid),shiftRef=db.doc('cashierShifts/'+shiftId),controlRef=db.doc('cashierShifts/active-control');
 const eventId=d.action==='commit'?hash([uid,d.requestId.toLowerCase()]):null,event=eventId?db.doc('counterExpenseDuplicateVoidEvents/'+eventId):null;
 const requestDigest=d.action==='commit'?hash([payload,d.reviewDigest]):null;
 return db.runTransaction(async tx=>{
  const [profileSnap,shiftSnap,controlSnap]=await tx.getAll(profileRef,shiftRef,controlRef);
  const actor=profileSnap.data(),shift=shiftSnap.data(),control=controlSnap.data();
  if(actor?.status!=='active'||!owners.has(actor.role))throw new HttpsError('permission-denied','Owner or Super Admin must authorize the duplicate expense correction.');
  if(event){
   const saved=await tx.get(event);
   if(saved.exists){
    const old=saved.data()!;
    if(old.actorUid!==uid||old.requestDigest!==requestDigest)throw new HttpsError('already-exists','Correction request already used for different details.');
    return {...old.result,saved:true,replayed:true};
   }
  }
  if(!shift||shift.status!=='open'||control?.status!=='open'||control.activeShiftId!==shiftId)check('This is not the current open Store drawer. Closed shifts cannot be corrected here.');
  if(shift.counterExpenseCorrectionVersion!=null)check('This drawer already has an audited duplicate-expense correction. Do not repeat it; contact Accounts.');
  if(!version(shiftSnap)||!version(controlSnap))check('Current drawer evidence is incomplete.');
  const started=actualTimestamp(shift.openedAt??shift.openedAtClient),now=Date.now();
  if(started===null||started>now)check('Current drawer actual opening timestamp cannot be verified.');
  const numbers=[retainedNo,...duplicateNos];
  const found=await Promise.all(numbers.map(no=>tx.get(db.collection('expenses').where('expenseNo','==',no).limit(2))));
  if(found.some(v=>v.size!==1))check('A selected receipt is missing or not unique.');
  const docs=found.map(v=>v.docs[0]),retained=docs[0],original=retained.data(),duplicates=docs.slice(1);
  const amount=moneyPaise(original.paidAmount);
  const sameDrawer=(s:QueryDocumentSnapshot)=>{
   const v=s.data(),at=actualTimestamp(v.createdAt);
   return v.cashierShiftId===shiftId&&v.createdBy===shift.cashierUid&&at!==null&&at>=started&&at<=now&&!!version(s)&&v.counterExpenseDuplicateVoid==null;
  };
  if(!sameDrawer(retained)||!recordId(original.staffExpenseRequestId)||!isEligibleDirectCounterExpense({...original,staffExpenseRequestId:null})||amount===null)check('The retained receipt is not a proven paid staff request for this open drawer.');
  for(const doc of duplicates){
   const v=doc.data();
   if(!sameDrawer(doc)||!isEligibleDirectCounterExpense(v)||!recordId(doc.id)||!isUnreviewed(v)||moneyPaise(v.paidAmount)!==amount||v.category!==original.category||v.expenseDate!==original.expenseDate)check('Each duplicate must be a distinct unreviewed direct cash expense for this drawer, same category/date and amount as the retained payout. Existing proof or financial review requires Accounts.');
  }
  const [staffRequest,...directReceipts]=await tx.getAll(db.doc('staffCounterExpenseRequests/'+original.staffExpenseRequestId),...duplicates.map(s=>db.doc('cashierPettyCashRequests/'+s.id)));
  const staff=staffRequest.data();
  if(!staff||retained.id!==hash(['counter-expense',original.staffExpenseRequestId])||staff.status!=='paid'||staff.expenseId!==retained.id||staff.expenseNo!==retainedNo||staff.cashierShiftId!==shiftId||staff.amountPaise!==amount||staff.category!==original.category||staff.paidBy!==original.createdBy||staff.requesterUid!==original.requesterUid||staff.description!==original.description||!version(staffRequest))check('The retained staff payout no longer matches its immutable request receipt.');
  for(let i=0;i<duplicates.length;i++){
   const doc=duplicates[i],v=doc.data(),proof=directReceipts[i].data();
   const expected= createHash('sha256').update(JSON.stringify({shiftId,value:v.paidAmount,category:v.category,description:v.description})).digest('hex');
   if(!proof||v.expenseNo!=='PC-'+String(v.expenseDate).replace(/-/g,'')+'-'+doc.id.slice(0,6).toUpperCase()||proof.expenseId!==doc.id||proof.expenseNo!==doc.data().expenseNo||proof.uid!==v.createdBy||proof.digest!==expected||!version(directReceipts[i]))check('A duplicate direct receipt has no verified original request record.');
  }
  const summary=await buildCounterClosingSummary(db,tx,shiftId,shift,now);
  const correctionPaise=amount*duplicates.length;
  if(summary.pettyCashPaise<correctionPaise+amount)check('The selected receipt amounts do not match the current linked drawer expense evidence.');
  const inputs=docs.map(s=>({id:s.id,expenseNo:s.data().expenseNo,category:s.data().category,paidPaise:moneyPaise(s.data().paidAmount)!,version:version(s)}));
  const reviewDigest=hash([uid,payload,version(shiftSnap),version(controlSnap),inputs,version(staffRequest),directReceipts.map(version),summary.reviewDigest]);
  const result={shiftId,retainedExpenseNo:retainedNo,duplicateExpenseNos:duplicateNos,paidPaise:amount,correctionPaise,recordedBeforePaise:summary.expectedCashPaise,recordedAfterPaise:summary.expectedCashPaise+correctionPaise,pettyBeforePaise:summary.pettyCashPaise,pettyAfterPaise:summary.pettyCashPaise-correctionPaise,otherCashMovements:summary.otherCashMovements,unresolvedPayments:summary.unresolvedPayments,businessDayChanged:summary.businessDayChanged,reviewDigest};
  if(d.action==='preview')return {...result,ready:true,saved:false};
  if(reviewDigest!==d.reviewDigest||!event||!eventId)check('Drawer or receipt evidence changed since preview. Refresh and verify the exact correction again.');
  const stamp=FieldValue.serverTimestamp();
  for(const s of duplicates){
   const marker:CounterExpenseDuplicateVoid={version:1,eventId,shiftId,expenseNo:s.data().expenseNo,retainedExpenseNo:retainedNo,paidPaise:amount};
   tx.update(s.ref,{counterExpenseDuplicateVoid:marker});
  }
  tx.update(shiftRef,{counterExpenseCorrectionVersion:eventId,counterExpenseCorrectionIds:duplicates.map(s=>s.id),counterExpenseCorrectionPaidPaise:correctionPaise});
  const confirmed={...result,eventId};
  tx.create(event,{version:1,kind:'duplicate_counter_expense_records_voided',actorUid:uid,requestDigest,reason,shiftId,retainedExpenseId:retained.id,receipts:inputs,originalShiftVersion:version(shiftSnap),originalControlVersion:version(controlSnap),originalStaffRequestVersion:version(staffRequest),originalDirectRequestVersions:directReceipts.map(version),createdAt:stamp,result:confirmed});
  return {...confirmed,saved:true,replayed:false};
 });
});
