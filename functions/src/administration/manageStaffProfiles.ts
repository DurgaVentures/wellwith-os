import {createHash} from 'node:crypto';
import {getAuth} from 'firebase-admin/auth';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {manageOwnSuperAdminPhone} from './manageOwnSuperAdminPhone.js';

const roleLabels:Record<string,string>={owner:'Owner',manager:'Manager',cashier:'Cashier',inventory_manager:'Inventory Manager',accounts:'Accounts',dispatch:'Dispatch',hr:'HR',marketing:'Marketing',telecaller:'Telecaller'};
const roles=new Set(Object.keys(roleLabels));
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!/^__.*__$/.test(v);
const activeAdmin=(v:any)=>v?.role==='super_admin'&&v.status==='active';
const exact=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
const text=(v:unknown,max:number,required=false):v is string=>typeof v==='string'&&v===v.trim()&&v.length<=max&&(!required||v.length>0)&&!/[\u0000-\u001f\u007f]/.test(v);
const email=(v:unknown):v is string=>text(v,254,true)&&v===v.toLowerCase()&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const status=(v:unknown):v is 'active'|'inactive'=>v==='active'||v==='inactive';
function details(v:any){return exact(v,['displayName','email','phone','department','role','status'])&&text(v.displayName,150,true)&&email(v.email)&&text(v.phone,50)&&text(v.department,120)&&roles.has(v.role)&&status(v.status);}
function expected(v:any){return exact(v,['displayName','email','phone','department','role','status','lastAdminAuditId'])&&text(v.displayName,150,true)&&email(v.email)&&text(v.phone,50)&&text(v.department,120)&&roles.has(v.role)&&status(v.status)&&text(v.lastAdminAuditId,150);}
function current(v:any){return {displayName:v.displayName??v.name??'',email:v.email??'',phone:v.phone??v.mobile??'',department:v.department??'',role:v.role,status:v.status,lastAdminAuditId:v.lastAdminAuditId??''};}
function same(a:any,b:any){return Object.keys(a).every(k=>a[k]===b[k])&&Object.keys(a).length===Object.keys(b).length;}
type AuthIdentity={uid:string;email?:string;disabled:boolean};
type AuthLookup=(uid:string)=>Promise<AuthIdentity>;

// The existing users trigger remains the sole custom-claim synchronizer.
// Auth lookup and Firestore commit cannot be a distributed atomic transaction.
// Current active Firestore profile remains authoritative for staff authorization.
export async function manageStaffProfileTransaction(db:Firestore,lookup:AuthLookup,actorUid:string|undefined,d:any){
 if(!actorUid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!id(actorUid))throw new HttpsError('permission-denied','Active Super Admin required.');
 const actorRef=db.collection('users').doc(actorUid);
 if(!activeAdmin((await actorRef.get()).data()))throw new HttpsError('permission-denied','Active Super Admin required.');
 if(!exact(d,['operation','targetUid','details','expected','requestId'])||!['link','edit'].includes(d.operation)||!id(d.targetUid)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!details(d.details)||d.operation==='link'&&(d.expected!==null||d.details.status!=='active')||d.operation==='edit'&&!expected(d.expected))throw new HttpsError('invalid-argument','Check staff details and reviewed profile.');
 if(d.targetUid===actorUid)throw new HttpsError('permission-denied','The active Super Admin profile is protected.');
 const targetRef=db.collection('users').doc(d.targetUid);
 const auditId=createHash('sha256').update('staff-profile:'+actorUid+':'+d.requestId.toLowerCase()).digest('hex');
 const auditRef=db.collection('auditLogs').doc(auditId);
 const normalized={operation:d.operation,targetUid:d.targetUid,details:Object.fromEntries(Object.keys(d.details).sort().map(k=>[k,d.details[k]])),expected:d.expected===null?null:Object.fromEntries(Object.keys(d.expected).sort().map(k=>[k,d.expected[k]]))};
 const hash=createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
 const replay=(v:any)=>{if(v.actorUid!==actorUid||v.entityId!==d.targetUid||v.requestHash!==hash)throw new HttpsError('already-exists','This request was already used with different details.');return {saved:true,replayed:true,auditId};};
 // Avoid querying Auth at all for an already-recorded exact replay.
 const prior=await auditRef.get();
 if(prior.exists)return db.runTransaction(async tx=>{const [a,p]=await Promise.all([tx.get(actorRef),tx.get(auditRef)]);if(!activeAdmin(a.data())||!p.exists)throw new HttpsError('permission-denied','Active Super Admin required.');return replay(p.data());});
 let actorAuth:AuthIdentity,targetAuth:AuthIdentity;
 try{[actorAuth,targetAuth]=await Promise.all([lookup(actorUid),lookup(d.targetUid)]);}catch{throw new HttpsError('failed-precondition','Verify both Firebase Authentication accounts before continuing.');}
 if(actorAuth.uid!==actorUid||actorAuth.disabled)throw new HttpsError('permission-denied','Active Super Admin required.');
 if(targetAuth.uid!==d.targetUid||typeof targetAuth.email!=='string'||targetAuth.email.toLowerCase()!==d.details.email||targetAuth.disabled&&d.details.status==='active')throw new HttpsError('failed-precondition','Profile email must match the existing Authentication account; disabled accounts cannot be active.');
 return db.runTransaction(async tx=>{
  const [actor,target,audit]=await Promise.all([tx.get(actorRef),tx.get(targetRef),tx.get(auditRef)]);
  const a=actor.data(),old=target.data();
  if(!activeAdmin(a))throw new HttpsError('permission-denied','Active Super Admin required.');
  if(audit.exists)return replay(audit.data());
  if(old?.role==='super_admin')throw new HttpsError('permission-denied','A Super Admin profile is protected.');
  const stamp=FieldValue.serverTimestamp(),actorName=String(a?.displayName??a?.name??'Super Admin').slice(0,150);
  let action:string,summary:string;
  if(d.operation==='link'){
   if(target.exists)throw new HttpsError('already-exists','A profile already exists for this UID.');
   action='profile_created';summary='Created '+roleLabels[d.details.role]+' profile for '+d.details.displayName+'.';
   tx.create(targetRef,{uid:d.targetUid,...d.details,createdBy:actorUid,createdAt:stamp,lastAdminAuditId:auditId});
  }else{
   if(!old||old.uid!==d.targetUid||!expected(current(old))||!same(current(old),d.expected))throw new HttpsError('failed-precondition','Profile changed or has unsupported legacy fields. Refresh before editing.');
   const {lastAdminAuditId: _last, ...existingDetails}=current(old);
   if(same(existingDetails,d.details))return {saved:true,replayed:false,unchanged:true};
   const roleChanged=old.role!==d.details.role,statusChanged=old.status!==d.details.status;
   action=roleChanged?'role_changed':statusChanged?'status_changed':'profile_updated';
   const changes=[roleChanged?'role '+roleLabels[old.role]+' → '+roleLabels[d.details.role]:'',statusChanged?'status '+old.status+' → '+d.details.status:''].filter(Boolean);
   summary='Updated '+d.details.displayName+': '+(changes.length?changes.join('; '):'profile details changed')+'.';
   tx.update(targetRef,{...d.details,updatedAt:stamp,updatedBy:actorUid,lastAdminAuditId:auditId});
  }
  tx.create(auditRef,{action,entityType:'user',entityId:d.targetUid,entityLabel:d.details.displayName,summary,actorUid,actorName,createdBy:actorUid,createdAt:stamp,requestHash:hash});
  return {saved:true,replayed:false,auditId};
 });
}
export const manageStaffProfiles=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},request=>request.data?.operation==='own_phone_read'||request.data?.operation==='own_phone_save'
 ?manageOwnSuperAdminPhone(getFirestore(),getAuth(),request.auth?.uid,request.data)
 :manageStaffProfileTransaction(getFirestore(),uid=>getAuth().getUser(uid),request.auth?.uid,request.data));
