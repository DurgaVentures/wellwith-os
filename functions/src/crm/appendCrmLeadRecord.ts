import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const managers=new Set(['super_admin','owner','manager','marketing']);
const types=new Set(['prepared','sent_manual','customer_replied']);
const allowed=(p:any)=>p?.status==='active'&&(managers.has(p.role)||p.role==='telecaller'||p.role==='cashier');
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Append a private staff note or operator-entered WhatsApp history only; never send a message or assert API delivery.
export const appendCrmLeadRecord=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['note','communication'].includes(d.kind)||Object.keys(d).sort().join(',')!==(d.kind==='note'?'kind,leadId,requestId,text':'eventType,kind,leadId,requestId,text')||!validId(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.text!=='string'||d.text.trim().length<2||d.text.trim().length>(d.kind==='note'?1500:2000)||(d.kind==='communication'&&!types.has(d.eventType)))throw new HttpsError('invalid-argument','Invalid note or communication record.');
 const text=d.text.trim(),leadRef=db.collection('leads').doc(d.leadId);
 const id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const recordRef=leadRef.collection(d.kind==='note'?'internalNotes':'communications').doc(id);
 return db.runTransaction(async tx=>{
  const [prof,lead,prior]=await Promise.all([tx.get(profileRef),tx.get(leadRef),tx.get(recordRef)]);
  const profile=prof.data(),data=lead.data();
  if(!allowed(profile)||!data||(!managers.has(profile!.role)&&profile!.role!=='cashier'&&data.assignedToUid!==uid))throw new HttpsError('permission-denied','Lead not available to your assigned queue.');
  const actorName=String(profile?.displayName??request.auth?.token?.email??(profile?.role==='telecaller'?'Team member':uid));
  if(prior.exists){
   const record=prior.data()!;
   if(record.createdBy!==uid||(d.kind==='note'?record.text!==text:record.message!==text||record.channel!=='whatsapp'||record.eventType!==d.eventType))throw new HttpsError('already-exists','This request was already recorded with different details.');
   return {id,createdByName:record.createdByName,replayed:true};
  }
  const audit={createdBy:uid,createdByName:actorName,createdAt:FieldValue.serverTimestamp()};
  tx.create(recordRef,d.kind==='note'?{text,...audit}:{channel:'whatsapp',eventType:d.eventType,message:text,...audit});
  return {id,createdByName:actorName,replayed:false};
 });
 });
