import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const managers=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v)&&v!=='active-control';
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))?Math.round(v*100):null;
// Financial-sensitive closure draft; manager emergency event is currently blocked by legacy rules.
// Explicit approval required before registering/releasing. No accounting review or payment writes here.
export const closeCashierShift=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Active POS staff access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='closingCash,reason,requestId,shiftId'||!validId(d.shiftId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||paise(d.closingCash)===null||typeof d.reason!=='string'||d.reason.trim().length>3000)throw new HttpsError('invalid-argument','Check physical closing cash and reason.');
 const value=paise(d.closingCash)!,reason=d.reason.trim(),requestHash=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const shifts=db.collection('cashierShifts'),shift=shifts.doc(d.shiftId),control=shifts.doc('active-control');
 return db.runTransaction(async tx=>{
  const [profile,snap,ctl]=await Promise.all([tx.get(profileRef),tx.get(shift),tx.get(control)]);
  const actor=profile.data(),record=snap.data(),state=ctl.data();
  if(!allowed(actor)||!record)throw new HttpsError('permission-denied','Cashier shift not available.');
  const override=record.cashierUid!==uid;
  if(override&&!managers.has(actor!.role))throw new HttpsError('permission-denied','Only the opening cashier or finance leadership can close this shift.');
  if(override&&reason.length<12)throw new HttpsError('invalid-argument','Manager emergency closure requires a detailed reason of at least 12 characters.');
  const note=override?'MANAGER EMERGENCY CLOSE: '+reason:reason;
  if(record.closeRequestId===requestHash){
   if(record.closedBy!==uid||paise(record.closingCash)!==value||record.closingNote!==note)throw new HttpsError('already-exists','Closure request already used with different details.');
   return {closed:true,replayed:true,status:record.status};
  }
  if(record.status!=='open'||state?.status!=='open'||state?.activeShiftId!==d.shiftId)throw new HttpsError('failed-precondition','The shift is not the current open drawer. Refresh and review.');
  const name=String(actor?.displayName??actor?.name??actor?.employeeName??'POS cashier'),stamp=FieldValue.serverTimestamp();
  const managerEvent=override?shift.collection('managerEvents').doc(requestHash):null;
  tx.update(shift,{status:'pending_review',closingCash:value/100,closedAt:stamp,closedAtClient:new Date().toISOString(),closingNote:note,closedBy:uid,closedByName:name,closeRequestId:requestHash,...(managerEvent?{lastManagerEventId:managerEvent.id}:{})});
  tx.set(control,{status:'closed',activeShiftId:null,lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
  if(managerEvent)tx.create(managerEvent,{eventType:'emergency_close',reason,physicalCash:value/100,previousStatus:'open',newStatus:'pending_review',actorUid:uid,createdAt:stamp});
  return {closed:true,replayed:false,status:'pending_review'};
 });
 });
