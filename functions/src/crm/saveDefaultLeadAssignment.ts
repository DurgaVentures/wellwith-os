import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager']);
const keys=new Set(['enabled','defaultAssigneeUid','defaultAssigneeName','updatedAt','updatedBy']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validUid=(v:unknown):v is string=>typeof v==='string'&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Future customer-lead routing config only. No existing lead reassignment or user role changes.
// Approval required before release because this controls access to new leads.
export const saveDefaultLeadAssignment=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Only Owner, Super Admin or Manager can configure lead routing.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).join(',')!=='staffUid'||!validUid(d.staffUid))throw new HttpsError('invalid-argument','Choose an active telecaller or disable the default.');
 const settings=db.collection('businessSettings').doc('crmAssignment');
 return db.runTransaction(async tx=>{
  const [profile,existing]=await Promise.all([tx.get(profileRef),tx.get(settings)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Only Owner, Super Admin or Manager can configure lead routing.');
  if(existing.exists&&Object.keys(existing.data()!).some(k=>!keys.has(k)))throw new HttpsError('failed-precondition','Routing settings contain unexpected fields. No changes made.');
  let name='';
  if(d.staffUid){
   const target=(await tx.get(db.collection('users').doc(d.staffUid))).data();
   if(target?.status!=='active'||target.role!=='telecaller')throw new HttpsError('failed-precondition','Select an active telecaller.');
   name=String(target.displayName||target.name||target.email||'Telecaller');
  }
  const enabled=Boolean(d.staffUid);
  tx.set(settings,{enabled,defaultAssigneeUid:d.staffUid,defaultAssigneeName:name,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid},{merge:true});
  return {saved:true,enabled,defaultAssigneeName:name};
 });
 });
