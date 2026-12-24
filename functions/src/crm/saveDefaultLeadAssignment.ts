import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager']);
const keys=new Set(['enabled','defaultAssigneeUid','defaultAssigneeName','updatedAt','updatedBy']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validUid=(v:unknown):v is string=>typeof v==='string'&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
function state(exists:boolean,d:any){
 return {exists,enabled:d?.enabled===true,staffUid:String(d?.defaultAssigneeUid??''),staffName:String(d?.defaultAssigneeName??''),version:version(d?.updatedAt)};
}
// Future customer-lead routing only; compare-and-set and exact replay. Requires approval before release.
export const saveDefaultLeadAssignment=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Only Owner, Super Admin or Manager can configure lead routing.');
 const d=request.data,e=d?.expected;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='expected,requestId,staffUid'||!validUid(d.staffUid)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).sort().join(',')!=='enabled,exists,staffName,staffUid,version'||typeof e.exists!=='boolean'||typeof e.enabled!=='boolean'||!validUid(e.staffUid)||typeof e.staffName!=='string'||e.staffName.length>500||(e.version!==null&&!version(e.version)))throw new HttpsError('invalid-argument','Review the current default assignment first.');
 const expected={exists:e.exists,enabled:e.enabled,staffUid:e.staffUid,staffName:e.staffName,version:version(e.version)},digest=hash(JSON.stringify({expected,staffUid:d.staffUid}));
 const settings=db.collection('businessSettings').doc('crmAssignment'),receipt=db.collection('crmRoutingRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,existing,prior]=await Promise.all([tx.get(profileRef),tx.get(settings),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Only Owner, Super Admin or Manager can configure lead routing.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Routing request already used.');return {saved:true,enabled:p.enabled,defaultAssigneeName:p.defaultAssigneeName,replayed:true};}
  if(existing.exists&&Object.keys(existing.data()!).some(k=>!keys.has(k)))throw new HttpsError('failed-precondition','Routing settings contain unexpected fields. No changes made.');
  if(JSON.stringify(state(existing.exists,existing.data()))!==JSON.stringify(expected))throw new HttpsError('failed-precondition','Routing changed since review. Refresh before saving.');
  let name='';
  if(d.staffUid){const target=(await tx.get(db.collection('users').doc(d.staffUid))).data();if(target?.status!=='active'||target.role!=='telecaller')throw new HttpsError('failed-precondition','Select an active telecaller.');name=String(target.displayName||target.name||target.email||'Telecaller');}
  const enabled=Boolean(d.staffUid),stamp=FieldValue.serverTimestamp();
  tx.set(settings,{enabled,defaultAssigneeUid:d.staffUid,defaultAssigneeName:name,updatedAt:stamp,updatedBy:uid},{merge:true});
  tx.create(receipt,{uid,digest,enabled,defaultAssigneeName:name,createdAt:stamp});
  return {saved:true,enabled,defaultAssigneeName:name,replayed:false};
 });
});
