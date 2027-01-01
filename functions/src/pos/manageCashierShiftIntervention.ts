import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {eventDrawerScope,scopedKeys,drawerControl,drawerScopeFields,sameDrawerScope,reviewEventDrawerSettlement,requireNoPreparedDrawerAttempt} from './exhibitionDrawer.js';
import {validShiftId} from './cashierClosingSummary.js';
const leaders=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&leaders.has(p.role);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000000&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):null;
const version=(d:DocumentSnapshot)=>d.updateTime?[d.updateTime.seconds,d.updateTime.nanoseconds]:null;
// Review-only candidate: preserves existing cash-only emergency semantics;
// never declares electronic collections reviewed or creates monetary movements.
export const manageCashierShiftIntervention=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore(),profileRef=db.doc('users/'+uid),eventScope=eventDrawerScope(d),scope=drawerScopeFields(eventScope);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership required.');
 if(eventScope&&['preview_event_settlement','review_event_settlement'].includes(d.action))return reviewEventDrawerSettlement(db,uid,d,eventScope);
 if(!d||typeof d!=='object'||Array.isArray(d)||!['preview','commit'].includes(d.action)||!['emergency_close','cash_count_correction'].includes(d.kind)||
  !scopedKeys(d,d.action==='preview'?'action,closingCash,kind,reason,shiftId':'action,closingCash,kind,reason,requestId,reviewDigest,shiftId',eventScope)||
  !validShiftId(d.shiftId)||paise(d.closingCash)===null||typeof d.reason!=='string'||d.reason.trim().length<12||d.reason.trim().length>3000||
  (d.action==='commit'&&(typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(d.reviewDigest))))
  throw new HttpsError('invalid-argument','Enter a valid physical cash count and detailed intervention reason.');
 const value=paise(d.closingCash)!,reason=d.reason.trim(),shiftRef=db.doc('cashierShifts/'+d.shiftId),controlRef=drawerControl(db,eventScope);
 const key=d.action==='commit'?hash([uid,d.requestId.toLowerCase(),...(eventScope?[eventScope]:[])]):null;
 const receipt=key?db.doc('cashierInterventionRequests/'+key):null;
 const eventRef=key?shiftRef.collection('managerEvents').doc(key):null;
 const digest=hash([d.kind,d.shiftId,value,reason,d.reviewDigest??null]);
 return db.runTransaction(async tx=>{
  const [profile,shift,control,prior,event]=await Promise.all([tx.get(profileRef),tx.get(shiftRef),tx.get(controlRef),receipt?tx.get(receipt):Promise.resolve(null),eventRef?tx.get(eventRef):Promise.resolve(null)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership required.');
  if(prior?.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Intervention request already used with different details.');if(!event?.exists||event.get('requestDigest')!==digest)throw new HttpsError('failed-precondition','Intervention audit evidence is incomplete. Accounts review required.');return{saved:true,replayed:true,eventId:key,shiftId:d.shiftId,status:'pending_review',financeReviewOutstanding:true,electronicReviewRequired:true};}
  if(event?.exists)throw new HttpsError('failed-precondition','Intervention audit collision. Accounts review required.');
  const s=shift.data(),c=control.data();
  if(!s||!c||!sameDrawerScope(s,eventScope)||!sameDrawerScope(c,eventScope)||!version(shift)||!version(control)||typeof s.cashierUid!=='string'||!s.cashierUid)throw new HttpsError('failed-precondition','Drawer records unavailable; investigate first.',{notApplied:true});
  if(paise(s.openingCash)===null)throw new HttpsError('failed-precondition','Original opening count invalid; investigate first.',{notApplied:true});
  const isClose=d.kind==='emergency_close',old=paise(s.closingCash);
  if(isClose){
   await requireNoPreparedDrawerAttempt(db,tx,eventScope,d.shiftId);
   // An opening cashier must use the ordinary reconciled close path, even if finance leadership.
   if(s.cashierUid===uid)throw new HttpsError('failed-precondition','Use the normal cash, UPI and card closing check for your own drawer.',{notApplied:true});
   if(s.status!=='open'||c.status!=='open'||c.activeShiftId!==d.shiftId||s.closingCash!=null||s.closingReconciliation!=null)throw new HttpsError('failed-precondition','The shift is not the current untouched open drawer. Refresh and review.',{notApplied:true});
  }else{
   // Correct only the unresolved latest closed drawer, never an old reviewed
   // shift or one that has already been carried into a subsequent opening.
   if(s.status!=='pending_review'||c.status!=='closed'||c.activeShiftId!==null||c.lastClosedShiftId!==d.shiftId||old===null)throw new HttpsError('failed-precondition','Only the current pending closed drawer may be corrected. Investigate other histories separately.',{notApplied:true});
   if(old===value)throw new HttpsError('invalid-argument','The physical count is unchanged.',{notApplied:true});
  }
  // The actual saved reconciliation is immutable. This preview only attests a
  // physical count and exact record versions, not any cash/UPI/card settlement.
  const snapshot=s.closingReconciliation??null;
  const reviewDigest=hash([uid,d.kind,d.shiftId,value,reason,version(shift),version(control)]);
  if(d.action==='preview')return {ready:true,reviewDigest,shiftId:d.shiftId,kind:d.kind,previousClosingCash:old===null?null:old/100,openingCash:s.openingCash,closingCash:value/100,status:s.status,originalCounterSnapshot:snapshot,cashOnlyIntervention:true,financeReviewOutstanding:true,electronicReviewRequired:true};
  if(reviewDigest!==d.reviewDigest)throw new HttpsError('failed-precondition','Drawer changed after review. Refresh and confirm the exact count again.',{notApplied:true});
  const actor=profile.data()!,name=String(actor.displayName??actor.name??actor.employeeName??'Finance leadership'),stamp=FieldValue.serverTimestamp();
  const audit={eventType:d.kind,reason,actorUid:uid,actorName:name,createdAt:stamp,requestDigest:digest,reviewDigest,shiftVersion:version(shift),controlVersion:version(control),cashierUid:s.cashierUid,openingCash:s.openingCash,previousStatus:s.status,newStatus:'pending_review',originalCounterSnapshot:snapshot,previousClosingCash:old===null?null:old/100,correctedClosingCash:value/100,cashOnlyIntervention:true,financeReviewOutstanding:true,electronicReviewRequired:true};
  if(isClose){
   tx.update(shiftRef,{status:'pending_review',closingCash:value/100,closedAt:stamp,closedAtClient:new Date().toISOString(),closingNote:'MANAGER EMERGENCY CLOSE: '+reason,closedBy:uid,closedByName:name,lastManagerEventId:key});
   tx.set(controlRef,{...scope,status:'closed',activeShiftId:null,lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
  }else{
   const note=(String(s.closingNote??'')+'\nMANAGER COUNT CORRECTION: '+reason).trim();
   if(note.length>12000)throw new HttpsError('failed-precondition','Correction note history is too large. Accounts review required.',{notApplied:true});
   tx.update(shiftRef,{closingCash:value/100,closingNote:note,managerCorrectionReason:reason,managerCorrectionOldCash:old!/100,managerCorrectionNewCash:value/100,managerCorrectionBy:uid,lastManagerEventId:key});
  }
  tx.create(eventRef!,audit);
  tx.create(receipt!,{...scope,uid,digest,shiftId:d.shiftId,eventId:key,createdAt:stamp});
  return{saved:true,replayed:false,eventId:key,shiftId:d.shiftId,status:'pending_review',financeReviewOutstanding:true,electronicReviewRequired:true};
 });
});
