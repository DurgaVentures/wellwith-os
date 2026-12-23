import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager','marketing']);
const TARGET_KEYS=['calls','positive','followUps','onlineOrders'] as const;
const DOC_KEYS=new Set<string>([...TARGET_KEYS,'updatedAt','updatedBy']);
function allowed(profile:any){return profile?.status==='active'&&ROLES.has(profile.role);}
function validUid(value:unknown):value is string{return typeof value==='string'&&value.length>=1&&value.length<=128&&!value.includes('/')&&value!=='.'&&value!=='..'&&!/^__.*__$/.test(value);}
// Preserve existing management role and document shape; no client-supplied audit fields.
export const saveCrmDailyTarget=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profile=db.collection('users').doc(uid);
 if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Only CRM management can edit daily targets.');
 const data=request.data;
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='calls,followUps,onlineOrders,positive,staffUid'||!validUid(data.staffUid)||TARGET_KEYS.some(k=>typeof data[k]!=='number'||!Number.isInteger(data[k])||data[k]<1||data[k]>10000))throw new HttpsError('invalid-argument','Each target must be a whole number between 1 and 10,000.');
 const target=db.collection('crmDailyTargets').doc(data.staffUid);
 await db.runTransaction(async tx=>{
  const [caller,existing]=await Promise.all([tx.get(profile),tx.get(target)]);
  if(!allowed(caller.data()))throw new HttpsError('permission-denied','Only CRM management can edit daily targets.');
  if(existing.exists&&Object.keys(existing.data()!).some(k=>!DOC_KEYS.has(k)))throw new HttpsError('failed-precondition','Existing target has unexpected fields. No changes made.');
  tx.set(target,{calls:data.calls,positive:data.positive,followUps:data.followUps,onlineOrders:data.onlineOrders,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()},{merge:true});
 });
 return {saved:true};
 });
