import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {prepareTelecallerPosCrm} from '../pos/telecallerPosCrm.js';
const createRoles=new Set(['super_admin','owner','manager','accounts','marketing']);
const editRoles=new Set(['super_admin','owner','manager']);
const allowed=(p:any,edit:boolean)=>p?.status==='active'&&(edit?editRoles:createRoles).has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function normalizeIndianMobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m;}
const fields=['name','mobile','type','email','gstin','billingAddress','shippingAddress','city','state','stateCode','pincode','notes'] as const;
type Form=Record<typeof fields[number],string>;
const max:Record<typeof fields[number],number>={name:200,mobile:30,type:20,email:254,gstin:15,billingAddress:1000,shippingAddress:1000,city:100,state:100,stateCode:2,pincode:20,notes:3000};
const keys=fields.slice().sort().join(',');
function form(v:any,strict:boolean):Form{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==keys||fields.some(k=>typeof v[k]!=='string'||v[k].length>(strict?max[k]:10000)))throw new HttpsError('invalid-argument','Invalid customer profile fields.');
 const f=Object.fromEntries(fields.map(k=>[k,v[k]])) as Form;
 if(strict){
  f.name=f.name.trim();f.mobile=f.mobile.trim();f.gstin=f.gstin.trim().toUpperCase();
  if(!f.name||normalizeIndianMobile(f.mobile).length!==10||!['retail','b2b','online'].includes(f.type)||(f.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()))||(f.gstin&&!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(f.gstin))||(f.gstin&&f.stateCode.trim()&&f.gstin.slice(0,2)!==f.stateCode.trim()))throw new HttpsError('invalid-argument','Check customer name, mobile, email, GSTIN and state code.');
 }
 return f;
}
const snapshot=(v:any):Form=>Object.fromEntries(fields.map(k=>[k,String(v[k]??(k==='type'?'retail':''))])) as Form;
// POS is available to all recognized, active internal staff roles. This action
// can only resolve/create a minimal customer identity; full-profile actions
// retain their existing narrower role checks below.
const posRoles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const posChannels=new Set(['store','exhibition','online','b2b']);
const canQuickSave=(staff:any,channel:string)=>staff?.status==='active'&&posRoles.has(staff.role)&&(staff.role!=='telecaller'||['online','store','exhibition'].includes(channel));
async function posQuickSave(uid:string,d:any){
 if(Object.keys(d).sort().join(',')!=='action,channel,mobile,name'||typeof d.channel!=='string'||!posChannels.has(d.channel)||typeof d.name!=='string'||!d.name.trim()||d.name.length>200||typeof d.mobile!=='string'||d.mobile.length>30||!/^\+?[0-9 ()-]+$/.test(d.mobile.trim()))throw new HttpsError('invalid-argument','Enter a customer name and valid mobile number.');
 const mobile=normalizeIndianMobile(d.mobile),name=d.name.trim(),channel=d.channel;
 if(!/^[6-9]\d{9}$/.test(mobile))throw new HttpsError('invalid-argument','Enter a valid 10-digit Indian mobile number.');
 const db=getFirestore(), staff=db.collection('users').doc(uid),customers=db.collection('customers'),canonical=customers.doc('mobile_'+mobile);
 return db.runTransaction(async tx=>{
  const profile=await tx.get(staff);
  if(!canQuickSave(profile.data(),channel))throw new HttpsError('permission-denied','Your role cannot save customers from this POS channel.');
  // Match the same canonical identity used by POS checkout and Customer Master.
  // The bounded projected scan protects legacy formatted mobiles too. Never
  // guess when the directory is too large or contains conflicting identities.
  const [canonicalSnap,all]=await Promise.all([tx.get(canonical),tx.get(customers.select('mobile','mobileNormalized').limit(5001))]);
  if(all.size>5000)throw new HttpsError('resource-exhausted','Customer directory requires an indexed identity review before quick save.');
  const matches=all.docs.filter(x=>[x.data().mobile,x.data().mobileNormalized].some(v=>normalizeIndianMobile(v)===mobile));
  if(matches.length>1)throw new HttpsError('failed-precondition','Multiple customer records match this mobile. Ask management to review the duplicate.');
  if(canonicalSnap.exists&&(!matches.length||matches[0].id!==canonical.id))throw new HttpsError('failed-precondition','Customer mobile identity requires review.');
  if(matches.length===1){
   const ref=matches[0].ref,old=(ref.id===canonical.id?canonicalSnap:await tx.get(ref)).data();
   if(!old||String(old.status??'active')!=='active'||normalizeIndianMobile(old.mobile)!==mobile||(old.mobileNormalized&&normalizeIndianMobile(old.mobileNormalized)!==mobile)||typeof old.name!=='string'||!old.name.trim())throw new HttpsError('failed-precondition','Existing customer identity is inactive or needs review.');
   return {saved:true,customerId:ref.id,created:false};
  }
  const stamp=FieldValue.serverTimestamp(),type=channel==='b2b'?'b2b':channel==='online'?'online':'retail';
  const data={name,mobile,mobileNormalized:mobile,type,email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'',stateCode:'',pincode:'',notes:'',alternateMobile:'',status:'active',acquisitionChannel:channel,acquisitionSource:'pos_quick_save',lastPurchaseChannel:'',totalOrders:0,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid};
  tx.create(canonical,data);
  tx.create(db.collection('customerMasterAudit').doc('pos_quick_'+mobile),{customerId:canonical.id,action:'posQuickSave',after:{name,mobile,type,acquisitionChannel:channel},createdAt:stamp,createdBy:uid});
  return {saved:true,customerId:canonical.id,created:true};
 });
}
// Customer profile management only. Never changes an existing normalized mobile,
// store access/PIN, status, acquisition, purchase history or historical records.
export const saveCustomerMaster=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(d&&typeof d==='object'&&!Array.isArray(d)&&d.action==='posQuickSave')return posQuickSave(uid,d);
 if(d&&typeof d==='object'&&!Array.isArray(d)&&d.action==='prepareTelecallerPosCrm')return prepareTelecallerPosCrm(getFirestore(),uid,d);
 if(!d||typeof d!=='object'||Array.isArray(d)||!['create','edit'].includes(d.action)||Object.keys(d).sort().join(',')!==(d.action==='create'?'action,profile,requestId':'action,before,customerId,profile,requestId')||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||(d.action==='edit'&&!idOk(d.customerId)))throw new HttpsError('invalid-argument','Invalid customer save request.');
 const edit=d.action==='edit',db=getFirestore(),staff=db.collection('users').doc(uid);
 if(!allowed((await staff.get()).data(),edit))throw new HttpsError('permission-denied','Your role cannot perform this customer master action.');
 const f=form(d.profile,true),before=edit?form(d.before,false):null,mobile=normalizeIndianMobile(f.mobile),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({action:d.action,customerId:d.customerId??null,before,f}));
 const customers=db.collection('customers'),ref=customers.doc(edit?d.customerId:'mobile_'+mobile),canonical=customers.doc('mobile_'+mobile),receipt=db.collection('customerMasterRequests').doc(id),audit=db.collection('customerMasterAudit').doc(id);
 return db.runTransaction(async tx=>{
 const [profile,prior,current,canonicalSnap]=await Promise.all([tx.get(staff),tx.get(receipt),tx.get(ref),tx.get(canonical)]);
 if(!allowed(profile.data(),edit))throw new HttpsError('permission-denied','Your role cannot perform this customer master action.');
 if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Customer save request already used.');return {saved:true,customerId:p.customerId,replayed:true};}
 const old=current.data();
 if(edit){if(!old)throw new HttpsError('not-found','Customer not found.');if(fields.some(k=>snapshot(old)[k]!==before![k]))throw new HttpsError('failed-precondition','Customer profile changed. Refresh and review.');if(String(old.status??'active')!=='active')throw new HttpsError('failed-precondition','Inactive customer profile requires separate review.');if(normalizeIndianMobile(old.mobileNormalized??old.mobile)!==mobile||normalizeIndianMobile(old.mobile)!==mobile)throw new HttpsError('failed-precondition','Mobile identity changes require the existing separate, reviewed correction workflow. This profile save cannot change login identity.');}
 else if(current.exists)throw new HttpsError('already-exists','Customer mobile already exists.');
 if(canonicalSnap.exists&&canonical.id!==ref.id)throw new HttpsError('already-exists','Customer mobile already exists.');
 // Canonical identity and normalized lookup serialize with current POS creation.
 const normalized=await tx.get(customers.where('mobileNormalized','==',mobile).select('mobileNormalized').limit(2));
 if(normalized.docs.some(x=>x.id!==ref.id))throw new HttpsError('already-exists','Customer mobile already exists.');
 if(!edit){
  // Only new identity creation scans projected legacy mobile fields. Existing same-identity edits do not scan the directory.
  const all=await tx.get(customers.select('mobile','mobileNormalized').limit(5001));
  if(all.size>5000)throw new HttpsError('resource-exhausted','Customer directory needs a reviewed normalized-mobile index before creating a new record.');
  if(all.docs.some(x=>x.id!==ref.id&&[x.data().mobile,x.data().mobileNormalized].some(v=>normalizeIndianMobile(v)===mobile)))throw new HttpsError('already-exists','Customer mobile already exists, including a legacy formatted mobile.');
 }
 const stamp=FieldValue.serverTimestamp(),data={...f,mobileNormalized:mobile,updatedAt:stamp,updatedBy:uid};
 if(edit){tx.update(ref,data);tx.create(audit,{customerId:ref.id,before,after:f,action:'edit',createdAt:stamp,createdBy:uid});}
 else tx.create(ref,{...data,status:'active',acquisitionChannel:f.type==='b2b'?'b2b':f.type==='online'?'online':'store',acquisitionSource:'manual_customer_master',lastPurchaseChannel:'',totalOrders:0,createdAt:stamp,createdBy:uid});
 tx.create(receipt,{uid,digest,customerId:ref.id,createdAt:stamp});
 return {saved:true,customerId:ref.id,replayed:false};
 });
});

