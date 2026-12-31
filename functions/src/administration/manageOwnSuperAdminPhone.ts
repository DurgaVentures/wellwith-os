/** Own-number profile route. Deliberately separate from role/status administration. */
import {createHash} from 'node:crypto';
import {FieldValue,type DocumentSnapshot,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {currentPrivateOwnerAuth,type PrivateOwnerAuthReader} from '../whatsapp/privateOwnerPilotProof.js';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const active=(p:any)=>p?.role==='super_admin'&&p.status==='active';
const absent=(v:unknown)=>v===undefined||v===null||typeof v==='string'&&!v.trim();
const exact=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
const revision=(s:DocumentSnapshot)=>s.updateTime?sha(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const uidOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!/^__.*__$/.test(v);
const mobile=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let p=x.replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(p.length===11&&p.startsWith('0'))p=p.slice(1);return /^[6-9]\d{9}$/.test(p)?'91'+p:'';};
const masked=(p:string)=>p?'••••'+p.slice(-4):'(not set)';
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
function profile(s:DocumentSnapshot){
 const p=s.data();if(!active(p))throw new HttpsError('permission-denied','Active Super Admin required.');
 const phone=mobile(p!.phone),alias=mobile(p!.mobile);
 if(!absent(p!.phone)&&!phone||!absent(p!.mobile)&&!alias||phone&&alias&&phone!==alias)return fail('Your existing profile phone fields conflict or use an invalid format. Review your saved profile before changing them.');
 return {p:p!,phone:phone||alias,hasAlias:!absent(p!.mobile),revision:revision(s)};
}
export async function manageOwnSuperAdminPhone(db:Firestore,auth:PrivateOwnerAuthReader,actorUid:string|undefined,d:any){
 if(!actorUid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!uidOk(actorUid))throw new HttpsError('permission-denied','Active Super Admin required.');
 const actorRef=db.doc('users/'+actorUid);
 if(!active((await actorRef.get()).data()))throw new HttpsError('permission-denied','Active Super Admin required.');
 let a;try{a=await auth.getUser(actorUid);}catch{throw new HttpsError('failed-precondition','Current Authentication account unavailable.');}
 if(a.uid!==actorUid||a.disabled)throw new HttpsError('permission-denied','Active Super Admin required.');
 if(d?.operation==='own_phone_read'){
  if(!exact(d,['operation']))throw new HttpsError('invalid-argument','Check your own profile request.');
  const r=profile(await actorRef.get());
  return {phone:r.phone?'+'+r.phone:'',revision:r.revision,hasAlias:r.hasAlias};
 }
 if(!exact(d,['operation','phone','expectedRevision','requestId'])||d.operation!=='own_phone_save'||typeof d.phone!=='string'||d.phone.length>30||!mobile(d.phone)||typeof d.expectedRevision!=='string'||!/^[a-f0-9]{64}$/.test(d.expectedRevision)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Enter your own valid Indian WhatsApp mobile number.');
 const phone=mobile(d.phone),requestId=d.requestId.toLowerCase(),auditId=sha('own-super-admin-phone:'+actorUid+':'+requestId),auditRef=db.doc('auditLogs/'+auditId);
 const requestHash=sha(JSON.stringify([actorUid,d.expectedRevision,phone,requestId]));
 return db.runTransaction(async tx=>{
  const [snap,audit,users]=await Promise.all([tx.get(actorRef),tx.get(auditRef),tx.get(db.collection('users').select('phone','mobile').limit(1001))]);
  const old=profile(snap);
  if(!await currentPrivateOwnerAuth(auth,actorUid,phone))return fail('Use your own WhatsApp number, matching any number already linked to your current Authentication account.');
  if(users.size>1000||users.docs.some(u=>u.id!==actorUid&&[mobile(u.data().phone),mobile(u.data().mobile)].includes(phone)))return fail('This WhatsApp number is already used by another profile, or uniqueness cannot be confirmed.');
  if(audit.exists){const v=audit.data();if(v?.actorUid!==actorUid||v.entityId!==actorUid||v.action!=='own_phone_updated'||v.requestHash!==requestHash)throw new HttpsError('already-exists','This request was already used with different details.');return {saved:true,replayed:true};}
  if(old.revision!==d.expectedRevision)return fail('Your profile changed. Refresh before saving.');
  if(old.phone===phone)return {saved:true,replayed:false,unchanged:true};
  const stamp=FieldValue.serverTimestamp();
  // The caller explicitly reviewed BOTH fields as a single contact if a consistent
  // legacy alias exists. Keep them aligned; never replace a conflicting alias.
  tx.update(actorRef,{phone:'+'+phone,...(old.hasAlias?{mobile:'+'+phone}:{}),updatedAt:stamp,updatedBy:actorUid,lastAdminAuditId:auditId});
  tx.create(auditRef,{action:'own_phone_updated',entityType:'user',entityId:actorUid,entityLabel:'My Super Admin profile',summary:'Own WhatsApp number changed: '+masked(old.phone)+' → '+masked(phone)+'.',actorUid,actorName:String(old.p.displayName??old.p.name??'Super Admin').slice(0,150),createdBy:actorUid,createdAt:stamp,requestHash});
  return {saved:true,replayed:false};
 });
}
