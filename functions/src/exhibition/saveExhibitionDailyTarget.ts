import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager']);
const allowed=(profile:any)=>profile?.status==='active'&&ROLES.has(profile.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Operational performance goal only; never edits stock reconciliation, sale revenue, status or accounting.
export const saveExhibitionDailyTarget=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='eventId,target'||!validId(d.eventId)||typeof d.target!=='number'||!Number.isFinite(d.target)||d.target<0||d.target>100000000)throw new HttpsError('invalid-argument','Enter a valid daily target amount.');
 const target=db.collection('exhibitionEvents').doc(d.eventId);
 await db.runTransaction(async tx=>{
  const [profile,event]=await Promise.all([tx.get(profileRef),tx.get(target)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Management access required.');
  if(!event.exists)throw new HttpsError('not-found','Exhibition event not found.');
  // Existing Firestore policy does not permit target-only updates of closed events.
  if(typeof event.data()?.status!=='string'||event.data()?.status==='closed')throw new HttpsError('failed-precondition','Closed exhibition targets cannot be changed.');
  tx.update(target,{dailySalesTarget:d.target,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
 });
 return {saved:true};
 });
