import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {evaluateFeatures,featureCeiling,isFeatureKey,isOverrides,isStaffRole,type StaffRole,type FeatureKey,type FeatureOverrides} from './featureAccessModel.js';
const options={cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'};
const safeUid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!/^__.*__$/.test(v);
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
const deny=()=>new HttpsError('permission-denied','This feature is not available for your active staff profile.');
const policyError=()=>new HttpsError('failed-precondition','Feature access configuration is incomplete. Ask Super Admin to review it.');
const read=(tx:Transaction|undefined,ref:FirebaseFirestore.DocumentReference)=>tx?tx.get(ref):ref.get();
function activeRole(data:FirebaseFirestore.DocumentData|undefined,uid:string):StaffRole{
 if(!data||data.status!=='active'||!isStaffRole(data.role)||(data.uid!==undefined&&data.uid!==uid))throw deny();
 return data.role;
}
const signal=(db:Firestore)=>db.collection('staffFeaturePolicySignals').doc('current');
const policy=(db:Firestore,kind:'role'|'user',id:string)=>db.collection('staffFeaturePolicies').doc(kind+'_'+id);
function revisionOf(snapshot:FirebaseFirestore.DocumentSnapshot){
 if(!snapshot.exists)return 0;
 const rev=snapshot.data()?.revision;
 if(!Number.isSafeInteger(rev)||rev<1)throw policyError();
 return rev as number;
}
function valuesOf(snapshot:FirebaseFirestore.DocumentSnapshot,kind:'role'|'user',target:string,role:StaffRole):FeatureOverrides{
 if(!snapshot.exists)return {};
 const d=snapshot.data();
 if(d?.schemaVersion!==1||d.kind!==kind||d.target!==target||!isStaffRole(d.role)||!isOverrides(d.values))throw policyError();
 // Individual overrides are bound to the reviewed role, never inherited after role reassignment.
 if(kind==='user'&&d.role!==role)return {};
 if(kind==='role'&&d.role!==role)throw policyError();
 if(Object.keys(d.values).some(key=>!featureCeiling(role,key as FeatureKey)))throw policyError();
 return d.values;
}
export async function readEffectiveStaffFeatures(db:Firestore,uid:unknown,tx?:Transaction){
 if(!safeUid(uid))throw deny();
 // Read profile FIRST to obtain the current authoritative role, then its own role/user policy.
 const profile=await read(tx,db.collection('users').doc(uid));
 const role=activeRole(profile.data(),uid);
 const [r,u,s]=await Promise.all([read(tx,policy(db,'role',role)),read(tx,policy(db,'user',uid)),read(tx,signal(db))]);
 const roleValues=valuesOf(r,'role',role,role),userValues=valuesOf(u,'user',uid,role);
 return {uid,role,revision:revisionOf(s),features:evaluateFeatures(role,true,roleValues,userValues)};
}
export async function requireStaffFeature(uid:unknown,key:FeatureKey,tx?:Transaction){
 if(!isFeatureKey(key))throw deny();
 const db=getFirestore();
 const current=tx?await readEffectiveStaffFeatures(db,uid,tx):await db.runTransaction(t=>readEffectiveStaffFeatures(db,uid,t),{readOnly:true});
 if(!current.features[key])throw deny();
 return current;
}
export const readStaffFeatureAccess=onCall(options,async request=>{
 if(!exact(request.data,[]))throw new HttpsError('invalid-argument','No target is needed for your own feature access.');
 const db=getFirestore();
 return db.runTransaction(t=>readEffectiveStaffFeatures(db,request.auth?.uid,t),{readOnly:true});
});
function targetInput(d:any){
 if(!['role','user'].includes(d.kind)||!safeUid(d.target)||(d.kind==='role'&&!isStaffRole(d.target)))throw new HttpsError('invalid-argument','Choose a staff role or active staff member.');
}
async function readTarget(db:Firestore,tx:Transaction,kind:'role'|'user',target:string){
 const profile=kind==='user'?await tx.get(db.collection('users').doc(target)):null;
 const role:StaffRole=kind==='role'?target as StaffRole:activeRole(profile?.data(),target);
 const [r,u,s]=await Promise.all([tx.get(policy(db,'role',role)),kind==='user'?tx.get(policy(db,'user',target)):Promise.resolve(null),tx.get(signal(db))]);
 const roleValues=valuesOf(r,'role',role,role),userValues=u?valuesOf(u,'user',target,role):{};
 return {kind,target,role,revision:revisionOf(s),values:kind==='role'?roleValues:userValues,roleValues,features:evaluateFeatures(role,true,roleValues,userValues)};
}
export async function manageStaffFeaturePolicyTransaction(db:Firestore,actorUid:unknown,d:any){
 if(!safeUid(actorUid))throw deny();
 if(d?.operation==='read'&&exact(d,['operation','kind','target'])){
  targetInput(d);
  return db.runTransaction(async tx=>{
   if(activeRole((await tx.get(db.collection('users').doc(actorUid))).data(),actorUid)!=='super_admin')throw deny();
   return readTarget(db,tx,d.kind,d.target);
  },{readOnly:true});
 }
 if(!exact(d,['operation','kind','target','role','key','value','expectedRevision','requestId'])||d.operation!=='save'||!isStaffRole(d.role)||!isFeatureKey(d.key)||(d.value!==null&&typeof d.value!=='boolean')||!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<0||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review the feature, value and revision before saving.');
 targetInput(d);
 const id=createHash('sha256').update('staff-feature-policy:'+actorUid+':'+d.requestId.toLowerCase()).digest('hex');
 const requestHash=createHash('sha256').update(JSON.stringify([d.kind,d.target,d.role,d.key,d.value,d.expectedRevision])).digest('hex');
 const auditRef=db.collection('auditLogs').doc(id);
 return db.runTransaction(async tx=>{
  if(activeRole((await tx.get(db.collection('users').doc(actorUid))).data(),actorUid)!=='super_admin')throw deny();
  const current=await readTarget(db,tx,d.kind,d.target);
  const audit=await tx.get(auditRef);
  if(audit.exists){if(audit.data()?.requestHash!==requestHash||audit.data()?.actorUid!==actorUid)throw new HttpsError('already-exists','Request was used for another change.');return {...current,replayed:true};}
  if(current.role!==d.role||current.revision!==d.expectedRevision)throw new HttpsError('aborted','Access changed since this screen was loaded. Refresh and review.');
  if(!featureCeiling(current.role,d.key))throw deny();
  const values={...current.values};
  const key=d.key as FeatureKey;
  const before=values[key]??null;
  if(before===d.value)return {...current,replayed:false};
  if(d.value===null)delete values[key];else values[key]=d.value;
  const next=current.revision+1;
  if(!Number.isSafeInteger(next))throw policyError();
  const stamp=FieldValue.serverTimestamp();
  tx.set(policy(db,d.kind,d.target),{schemaVersion:1,kind:d.kind,target:d.target,role:current.role,values,revision:next,updatedAt:stamp,updatedBy:actorUid});
  // Non-sensitive singleton marker only; all policy contents remain callable-only.
  tx.set(signal(db),{revision:next});
  tx.create(auditRef,{action:'feature_access_changed',entityType:'staffFeaturePolicy',entityId:d.target,entityLabel:d.kind+' '+d.target,summary:key+': '+String(before)+' → '+String(d.value),actorUid,createdBy:actorUid,createdAt:stamp,requestHash,feature:key,before,after:d.value,revision:next});
  return {...current,revision:next,values,roleValues:d.kind==='role'?values:current.roleValues,features:evaluateFeatures(current.role,true,d.kind==='role'?values:current.roleValues,d.kind==='user'?values:{}),replayed:false};
 });
}
export const manageStaffFeaturePolicies=onCall(options,request=>manageStaffFeaturePolicyTransaction(getFirestore(),request.auth?.uid,request.data));
