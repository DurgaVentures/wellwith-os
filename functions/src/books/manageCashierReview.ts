import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['accounts','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&v!=='active-control'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function cents(v:unknown,code:'invalid-argument'|'failed-precondition'){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000000||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError(code,'Enter a valid nonnegative physical cash count in whole paise.');return Math.round(v*100);}
const millis=(v:any,fallback:any)=>{const raw=typeof v?.toMillis==='function'?v.toMillis():Date.parse(typeof fallback==='string'?fallback:'');return Number.isFinite(raw)?raw:null;};
// Draft manager actions; legacy manager event writes are blocked by existing rules.
// Explicit approval required to enable these audited financial operations.
export const manageCashierReview=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['emergency_close','cash_count_correction','initialize_baseline'].includes(d.action)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!idOk(d.shiftId))throw new HttpsError('invalid-argument','Invalid cashier review request.');
 const baseline=d.action==='initialize_baseline';
 if(Object.keys(d).sort().join(',')!==(baseline?'action,requestId,shiftId':d.action==='emergency_close'?'action,amount,reason,requestId,shiftId':'action,amount,previousAmount,reason,requestId,shiftId'))throw new HttpsError('invalid-argument','Invalid cashier review fields.');
 let amount=0,previous=0,reason='';
 if(!baseline){amount=cents(d.amount,'invalid-argument');if(typeof d.reason!=='string'||d.reason.trim().length<12||d.reason.trim().length>1500)throw new HttpsError('invalid-argument','Enter a detailed correction reason of at least 12 characters.');reason=d.reason.trim();if(d.action==='cash_count_correction')previous=cents(d.previousAmount,'invalid-argument');}
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({action:d.action,shiftId:d.shiftId,amount,previous,reason}));
 const shifts=db.collection('cashierShifts'),shiftRef=shifts.doc(d.shiftId),controlRef=shifts.doc('active-control'),requestRef=db.collection('cashierManagerRequests').doc(id),eventRef=shiftRef.collection('managerEvents').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,shiftSnap,controlSnap]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(shiftRef),tx.get(controlRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Cashier review request already used.');return {saved:true,action:d.action,replayed:true};}
  const shift=shiftSnap.data(),control=controlSnap.data();if(!shift)throw new HttpsError('not-found','Cashier shift not found.');
  const stamp=FieldValue.serverTimestamp();
  if(baseline){
   if(!control||control.status!=='closed'||control.activeShiftId)throw new HttpsError('failed-precondition','Drawer must be closed before initialization.');
   if(control.lastClosedShiftId)throw new HttpsError('failed-precondition','Handover baseline already exists.');
   const all=await tx.get(shifts.limit(5001));if(all.size>5000)throw new HttpsError('resource-exhausted','Shift history requires a controlled baseline audit.');
   const candidates=all.docs.filter(s=>s.id!=='active-control').map(s=>({id:s.id,...s.data()} as any));
   if(candidates.some(s=>s.status==='open'||s.status==='pending_review'||!['reviewed'].includes(s.status)))throw new HttpsError('failed-precondition','Reconcile all closed shifts before initializing the baseline.');
   if(candidates.some(s=>millis(s.openedAt,s.openedAtClient)===null))throw new HttpsError('failed-precondition','Shift timestamps are incomplete. Review the history.');
   candidates.sort((a,b)=>millis(b.openedAt,b.openedAtClient)!-millis(a.openedAt,a.openedAtClient)!);
   if(candidates[0]?.id!==d.shiftId||shift.status!=='reviewed')throw new HttpsError('failed-precondition','Use the latest reconciled shift as the handover baseline.');
   cents(shift.closingCash,'failed-precondition');
   tx.update(controlRef,{lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
  }else if(d.action==='emergency_close'){
   if(shift.status!=='open'||!control||control.status!=='open'||control.activeShiftId!==d.shiftId)throw new HttpsError('failed-precondition','The shared drawer does not point to this open shift.');
   tx.update(shiftRef,{status:'pending_review',closingCash:amount/100,closedAt:stamp,closedAtClient:new Date().toISOString(),closingNote:'MANAGER EMERGENCY CLOSE: '+reason,closedBy:uid,closedByName:'Manager emergency closure',lastManagerEventId:id});
   tx.set(controlRef,{status:'closed',activeShiftId:null,lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
   tx.create(eventRef,{eventType:'emergency_close',reason,physicalCash:amount/100,previousStatus:'open',newStatus:'pending_review',actorUid:uid,createdAt:stamp});
  }else{
   if(shift.status!=='pending_review'||cents(shift.closingCash,'failed-precondition')!==previous)throw new HttpsError('failed-precondition','Pending physical count changed. Refresh and review.');
   tx.update(shiftRef,{closingCash:amount/100,closingNote:(String(shift.closingNote??'')+'\nMANAGER COUNT CORRECTION: '+reason).trim(),managerCorrectionReason:reason,managerCorrectionOldCash:previous/100,managerCorrectionNewCash:amount/100,managerCorrectionBy:uid,lastManagerEventId:id});
   tx.create(eventRef,{eventType:'cash_count_correction',reason,previousClosingCash:previous/100,correctedClosingCash:amount/100,actorUid:uid,createdAt:stamp});
  }
  tx.create(requestRef,{uid,digest,action:d.action,shiftId:d.shiftId,createdAt:stamp});
  return {saved:true,action:d.action,replayed:false};
 });
 });
