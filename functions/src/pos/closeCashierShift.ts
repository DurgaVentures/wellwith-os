import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {buildCounterClosingSummary,indiaDayStart} from './cashierClosingSummary.js';
import {eventDrawerScope,scopedKeys,drawerControl,drawerScopeFields,sameDrawerScope,validateEventDrawer,requireNoPreparedDrawerAttempt} from './exhibitionDrawer.js';
import {automaticCounterReview,type AutomaticCounterReview} from './automaticCounterClose.js';
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v)&&v!=='active-control';
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000000&&Math.abs(v*100-Math.round(v*100))<0.00001&&Number.isSafeInteger(Math.round(v*100))?Math.round(v*100):null;
// Own cashier closure only; manager emergency event remains separate, not an access expansion.
export const closeCashierShift=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Active POS staff access required.');
 const d=request.data,eventId=eventDrawerScope(d),scope=drawerScopeFields(eventId);
 if(!d||typeof d!=='object'||Array.isArray(d)||!['closingCash,reason,requestId,shiftId','closingCash,reason,reconciliation,requestId,shiftId','autoBalanceVersion,closingCash,reason,reconciliation,requestId,shiftId'].some(keys=>scopedKeys(d,keys,eventId))||!validId(d.shiftId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||paise(d.closingCash)===null||typeof d.reason!=='string'||d.reason.trim().length>3000)throw new HttpsError('invalid-argument','Check physical closing cash and reason.');
 const reconciliation=d.reconciliation,versioned=Object.hasOwn(d,'autoBalanceVersion');
 if(eventId&&!reconciliation)throw new HttpsError('invalid-argument','Refresh and submit full exhibition counter checks.');
 if(versioned&&(d.autoBalanceVersion!==1||!reconciliation))throw new HttpsError('invalid-argument','Submit the current full counter checks for automatic balancing.');
 if(reconciliation!==undefined&&(!reconciliation||typeof reconciliation!=='object'||Array.isArray(reconciliation)
  ||Object.keys(reconciliation).sort().join(',')!=='observedCard,observedUpi,reviewDigest'
  ||paise(reconciliation.observedCard)===null||paise(reconciliation.observedUpi)===null
  ||typeof reconciliation.reviewDigest!=='string'||!(/^[a-f0-9]{64}$/.test(reconciliation.reviewDigest))))
   throw new HttpsError('invalid-argument','Enter the actual UPI/card collections and refresh the counter summary.');
 const value=paise(d.closingCash)!,reason=d.reason.trim(),requestHash=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()+(eventId?':exhibition:'+eventId:'')).digest('hex');
 const shifts=db.collection('cashierShifts'),shift=shifts.doc(d.shiftId),control=drawerControl(db,eventId),receipt=db.collection('cashierClosureRequests').doc(requestHash);
 const digest=createHash('sha256').update(JSON.stringify({shiftId:d.shiftId,value,reason,...(reconciliation?{reconciliation}: {}),...(versioned?{autoBalanceVersion:1}:{})})).digest('hex');
 return db.runTransaction(async tx=>{
  const [profile,snap,ctl,prior,event]=await Promise.all([tx.get(profileRef),tx.get(shift),tx.get(control),tx.get(receipt),eventId?tx.get(db.doc('exhibitionEvents/'+eventId)):Promise.resolve(null)]);
  const actor=profile.data(),record=snap.data(),state=ctl.data();
  if(!allowed(actor)||!record||!sameDrawerScope(record,eventId))throw new HttpsError('permission-denied','Cashier shift not available.');
  if(record.cashierUid!==uid)throw new HttpsError('permission-denied','Only the opening cashier can close this shift through this endpoint.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Closure request already used with different details.');return {closed:true,replayed:true,status:record.status};}
  validateEventDrawer(event,actor,uid,eventId,'close');
  if(!sameDrawerScope(state,eventId)||record.status!=='open'||state?.status!=='open'||state?.activeShiftId!==d.shiftId)throw new HttpsError('failed-precondition','The shift is not the current open drawer. Refresh and review.');
  await requireNoPreparedDrawerAttempt(db,tx,eventId,d.shiftId);
  if(record.counterExpenseCorrectionVersion!=null&&!reconciliation)throw new HttpsError('failed-precondition','Refresh the counter and submit all current cash/payment checks after the duplicate-expense correction.');
  let closingReconciliation:Record<string,any>|undefined,automaticReview:AutomaticCounterReview|undefined;
  if(reconciliation){
   const preview=await buildCounterClosingSummary(db,tx,d.shiftId,record,Date.now(),versioned);
   if(versioned&&indiaDayStart(Date.now())!==indiaDayStart(preview.asOf))throw new HttpsError('failed-precondition','India business date changed. Refresh the counter checks.');
   if(preview.reviewDigest!==reconciliation.reviewDigest)throw new HttpsError('failed-precondition','Counter activity changed. Refresh the closing summary, check the figures and submit again.');
   const actualUpi=paise(reconciliation.observedUpi)!,actualCard=paise(reconciliation.observedCard)!;
   const variances={cashPaise:value-preview.expectedCashPaise,upiPaise:actualUpi-preview.shift.upi,cardPaise:actualCard-preview.shift.card};
   if((Object.values(variances).some(value=>value!==0)||preview.unresolvedPayments>0||preview.otherCashMovements>0||preview.businessDayChanged)&&reason.length<5)
    throw new HttpsError('invalid-argument','Add a short note for mismatches, uncertain cash sources or a cross-day shift.');
   if(versioned)automaticReview=automaticCounterReview(preview,variances,record);
   const {expenseEvidence,automaticCloseEvidence,...snapshot}=preview;
   closingReconciliation={...snapshot,observedCashPaise:value,observedUpiPaise:actualUpi,observedCardPaise:actualCard,variances};
  }
  const name=String(actor?.displayName??actor?.name??actor?.employeeName??'POS cashier'),stamp=FieldValue.serverTimestamp();
  const status=automaticReview?.outcome==='balanced'?'auto_closed':'pending_review';
  tx.update(shift,{status,closingCash:value/100,closedAt:stamp,closedAtClient:new Date().toISOString(),closingNote:reason,closedBy:uid,closedByName:name,...(closingReconciliation?{closingReconciliation}:{}),...(automaticReview?{automaticCounterReview:automaticReview}:{})});
  tx.set(control,{...scope,status:'closed',activeShiftId:null,lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{...scope,uid,digest,shiftId:d.shiftId,createdAt:stamp});
  return {closed:true,replayed:false,status};
 });
 });
