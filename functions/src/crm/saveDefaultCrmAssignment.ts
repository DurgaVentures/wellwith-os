import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const allowed=(p:any)=>p?.status==='active'&&['super_admin','owner','manager'].includes(p.role);
const validUid=(v:unknown):v is string=>typeof v==='string'&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function version(s:any):string {
 if(!s.exists)return 'missing';
 const v=s.data()?.updatedAt;
 if(v===undefined)return 'legacy';
 if(!(v instanceof Timestamp))throw new HttpsError('failed-precondition','The existing assignment version is invalid; review the settings.');
 return v.seconds+':'+v.nanoseconds;
}
const validVersion=(v:unknown)=>typeof v==='string'&&(/^(missing|legacy)$/.test(v)||/^-?\d{1,15}:\d{1,9}$/.test(v));
// Existing single default telecaller configuration only; no reassignment of existing leads.
export const saveDefaultCrmAssignment=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='assigneeUid,expectedVersion,requestId'||!validUid(d.assigneeUid)||!validVersion(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Choose an active telecaller or disable default assignment.');
 const db=getFirestore(),profile=db.collection('users').doc(uid),setting=db.doc('businessSettings/crmAssignment');
 if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Active CRM management access required.');
 const hash=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex'),receipt=db.collection('crmAssignmentRequests').doc(hash);
 const digest=createHash('sha256').update(JSON.stringify({assigneeUid:d.assigneeUid,expectedVersion:d.expectedVersion})).digest('hex');
 return db.runTransaction(async tx=>{
  const [actor,snap,prior]=await Promise.all([tx.get(profile),tx.get(setting),tx.get(receipt)]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Active CRM management access required.');
  if(prior.exists){const r=prior.data()!;if(r.uid!==uid||r.digest!==digest)throw new HttpsError('already-exists','Assignment request already used with different details.');return {saved:true,replayed:true,enabled:r.enabled,assigneeUid:r.assigneeUid,assigneeName:r.assigneeName};}
  if(version(snap)!==d.expectedVersion)throw new HttpsError('failed-precondition','The default assignment changed. Refresh before saving.');
  let name='';
  if(d.assigneeUid){
   const target=(await tx.get(db.collection('users').doc(d.assigneeUid))).data();
   if(target?.status!=='active'||target.role!=='telecaller')throw new HttpsError('failed-precondition','Select an active telecaller.');
   name=String(target.displayName||target.name||target.email||'Telecaller');
  }
  const stamp=FieldValue.serverTimestamp(),enabled=Boolean(d.assigneeUid);
  tx.set(setting,{enabled,defaultAssigneeUid:d.assigneeUid,defaultAssigneeName:name,updatedAt:stamp,updatedBy:uid},{merge:true});
  tx.create(receipt,{uid,digest,enabled,assigneeUid:d.assigneeUid,assigneeName:name,createdAt:stamp});
  return {saved:true,replayed:false,enabled,assigneeUid:d.assigneeUid,assigneeName:name};
 });
 });
