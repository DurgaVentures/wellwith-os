import {FieldValue,Timestamp,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const MANAGERS=new Set(['super_admin','owner','manager','marketing']);
const OUTCOMES=new Set(['answered','interested','not_interested','no_answer','busy','switched_off','callback']);
const MISSED=new Set(['no_answer','busy','switched_off']);
const allowed=(p:any)=>p?.status==='active'&&(MANAGERS.has(p.role)||p.role==='telecaller'||p.role==='cashier');
const safeId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Only log an operator-entered CRM activity; never change invoice amounts, stock, attribution or send messages.
export const recordPostSaleCall=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='callbackAtMs,notes,outcome,requestId,saleId'||!safeId(d.saleId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!OUTCOMES.has(d.outcome)||typeof d.notes!=='string'||d.notes.length>12000||(!MISSED.has(d.outcome)&&d.notes.trim().length<2)||(d.callbackAtMs!==null&&(!Number.isSafeInteger(d.callbackAtMs)||d.callbackAtMs<0||d.callbackAtMs>253402300799999))||(d.outcome==='callback'&&d.callbackAtMs===null))throw new HttpsError('invalid-argument','Check call outcome, notes and callback date.');
 const notes=d.notes.trim(),requestId=d.requestId.toLowerCase(),saleRef=db.collection('sales').doc(d.saleId);
 return db.runTransaction(async tx=>{
  const [prof,saleSnap]=await Promise.all([tx.get(profileRef),tx.get(saleRef)]);
  const profile=prof.data(),sale=saleSnap.data(),task=sale?.crmFollowUp;
  if(!allowed(profile)||!task||typeof task!=='object'||Array.isArray(task)||(!MANAGERS.has(profile!.role)&&task.assignedToUid!==uid))throw new HttpsError('permission-denied','Post-sale task not available to your assigned queue.');
  if(task.callHistory!==undefined&&!Array.isArray(task.callHistory))throw new HttpsError('failed-precondition','Existing call history is invalid; no changes made.');
  const history=task.callHistory??[];
  const prior=history.find((h:any)=>h?.requestId===requestId);
  const done=!MISSED.has(d.outcome)&&d.outcome!=='callback';
  if(prior){
   if(prior.actorUid!==uid||prior.outcome!==d.outcome||prior.notes!==notes||(prior.callbackAt?.toMillis?.()??null)!==d.callbackAtMs)throw new HttpsError('already-exists','This call request was already recorded with different details.');
   return {logged:true,completed:done,replayed:true};
  }
  if(d.callbackAtMs!==null&&d.callbackAtMs<=Date.now())throw new HttpsError('invalid-argument','Callback time must be in the future.');
  const callback=d.callbackAtMs===null?null:Timestamp.fromMillis(d.callbackAtMs);
  const entry={id:requestId,requestId,outcome:d.outcome,notes,...(callback?{callbackAt:callback}:{}),actorUid:uid,actorName:String(profile?.displayName??profile?.name??request.auth?.token?.email??'Telecaller'),createdAt:Timestamp.now()};
  tx.update(saleRef,{
   'crmFollowUp.status':done?'completed':'pending',
   'crmFollowUp.lastCallOutcome':d.outcome,'crmFollowUp.lastCallNotes':notes,
   'crmFollowUp.lastContactAt':FieldValue.serverTimestamp(),
   'crmFollowUp.callHistory':FieldValue.arrayUnion(entry),
   ...(callback?{'crmFollowUp.callbackAt':callback,'crmFollowUp.dueAt':callback}:{}),
   ...(done?{'crmFollowUp.completedAt':FieldValue.serverTimestamp(),'crmFollowUp.completedBy':uid}:{}),
   updatedAt:FieldValue.serverTimestamp(),updatedBy:uid
  });
  return {logged:true,completed:done,replayed:false};
 });
 });
