import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const managers=new Set(['super_admin','owner','manager','marketing']);
const roles=new Set([...managers,'telecaller']);
const stages=new Set(['new','contacted','follow_up','converted','lost']);
const fields:Record<string,number>={name:100,mobile:10,alternateMobile:10,email:120,address:500,city:100,state:100,pincode:6,postOffice:120,customerType:10,interest:120,notes:1500,lostReason:500,campaignId:150,customerId:150,utmSource:200,utmMedium:200,utmCampaign:200,utmContent:200,utmTerm:200};
const locked=['source','stage','priority','assignedTo','assignedToUid','followUpDate'];
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
function mobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m;}
function version(v:any){return v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;}
function parse(raw:any){
 if(!obj(raw)||Object.keys(raw).sort().join(',')!==[...Object.keys(fields),...locked,'estimatedValue'].sort().join(','))throw new HttpsError('invalid-argument','Invalid lead form.');
 const v=Object.fromEntries(Object.entries(fields).map(([k,n])=>{if(typeof raw[k]!=='string'||raw[k].length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,raw[k].trim()];}));
 for(const k of locked){if(typeof raw[k]!=='string'||raw[k].length>200)throw new HttpsError('invalid-argument','Invalid existing '+k+'.');v[k]=raw[k];}
 if(!v.name||!/^\d{10}$/.test(v.mobile)||(v.alternateMobile&&(!/^\d{10}$/.test(v.alternateMobile)||v.mobile===v.alternateMobile))||(v.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))||(v.pincode&&!/^\d{6}$/.test(v.pincode))||!['retail','b2b','online'].includes(v.customerType)||!stages.has(v.stage)||(v.stage==='lost'&&!v.lostReason)||(v.customerId&&!idOk(v.customerId))||(v.campaignId&&!idOk(v.campaignId))||typeof raw.estimatedValue!=='number'||!Number.isFinite(raw.estimatedValue)||raw.estimatedValue<0)throw new HttpsError('invalid-argument','Invalid lead details.');
 return {...v,estimatedValue:raw.estimatedValue} as Record<string,any>;
}
// Review-only ordinary lead edit. Protected ownership, stage/source/priority and follow-up remain dedicated workflows.
export const editCrmLead=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(), actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data;
 if(!obj(d)||Object.keys(d).sort().join(',')!=='expected,form,leadId,requestId'||!idOk(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(d.expected)||Object.keys(d.expected).sort().join(',')!=='leadNo,version'||typeof d.expected.leadNo!=='string'||!d.expected.leadNo||d.expected.leadNo.length>100||!version(d.expected.version)||d.expected.version.nanoseconds<0||d.expected.version.nanoseconds>=1e9)throw new HttpsError('invalid-argument','Invalid reviewed lead version. Refresh and review.');
 const form=parse(d.form),expected={leadNo:d.expected.leadNo,version:version(d.expected.version)},digest=hash(JSON.stringify({leadId:d.leadId,expected,form})),receipt=db.collection('crmEditLeadRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),leadRef=db.collection('leads').doc(d.leadId);
 return db.runTransaction(async tx=>{
  const [profile,prior,record]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(leadRef)]);
  const u=profile.data(),l=record.data();
  if(!allowed(u))throw new HttpsError('permission-denied','CRM access required.');
  if(!l||(!managers.has(u!.role)&&l.assignedToUid!==uid))throw new HttpsError('permission-denied','Lead access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Edit request already used.');return {saved:true,leadNo:p.leadNo,replayed:true};}
  if(l.leadNo!==expected.leadNo||JSON.stringify(version(l.updatedAt))!==JSON.stringify(expected.version)||!record.updateTime)throw new HttpsError('failed-precondition','Lead changed. Refresh and review the latest record.');
  if(locked.some(k=>String(l[k]??'')!==form[k]))throw new HttpsError('failed-precondition','Use the dedicated lead assignment, call activity or reviewed correction action for protected fields.');
  if(!stages.has(l.stage)||typeof l.estimatedValue!=='number'||!Number.isFinite(l.estimatedValue)||typeof l.createdBy!=='string'||!l.createdAt)throw new HttpsError('failed-precondition','Existing lead must be reviewed before editing.');
  if(l.stage==='converted'&&(mobile(l.mobile)!==form.mobile||l.estimatedValue!==form.estimatedValue))throw new HttpsError('failed-precondition','Converted lead purchase identity and invoice-linked value cannot change.');
  if(u!.role==='telecaller'&&String(l.campaignId??'')!==form.campaignId)throw new HttpsError('permission-denied','Campaign attribution requires CRM management.');
  const numbers=[form.mobile,form.alternateMobile].filter(Boolean);
  for(const n of numbers)for(const f of ['mobile','alternateMobile']){
    let q=db.collection('leads').where(f,'==',n);if(u!.role==='telecaller')q=q.where('assignedToUid','==',uid);
    if((await tx.get(q.limit(3))).docs.some(s=>s.id!==leadRef.id))throw new HttpsError('already-exists','A visible lead already uses this mobile. Review the existing lead.');
  }
  const [norm,raw]=await Promise.all([tx.get(db.collection('customers').where('mobileNormalized','==',form.mobile).limit(3)),tx.get(db.collection('customers').where('mobile','==',form.mobile).limit(3))]);
  const ids=new Set([...norm.docs,...raw.docs].map(s=>s.id));
  if(ids.size>1)throw new HttpsError('failed-precondition','Multiple Customer Master records match this mobile.');
  let customerId=[...ids][0]??'';
  if(form.customerId&&!customerId){
    const chosen=(await tx.get(db.collection('customers').doc(form.customerId))).data();
    if(!chosen||mobile(chosen.mobileNormalized??chosen.mobile)!==form.mobile)throw new HttpsError('failed-precondition','Selected customer does not match the lead mobile.');
    customerId=form.customerId;
  }
  if(l.stage==='converted'){
   if(l.customerId&&customerId&&l.customerId!==customerId)throw new HttpsError('failed-precondition','Converted customer identity cannot change.');
   customerId=l.customerId||customerId;
  }
  const campaign=form.campaignId?(await tx.get(db.collection('marketingCampaigns').doc(form.campaignId))).data():undefined;
  if(form.campaignId&&(!campaign||typeof campaign.campaignCode!=='string'||typeof campaign.name!=='string'))throw new HttpsError('failed-precondition','Selected campaign is not valid.');
  const patch=Object.fromEntries(Object.keys(fields).map(k=>[k,form[k]]));
  patch.customerId=customerId;patch.campaignCode=campaign?.campaignCode??'';patch.campaignName=campaign?.name??'';
  patch.estimatedValue=form.estimatedValue;patch.lostReason=l.stage==='lost'?form.lostReason:'';
  const stamp=FieldValue.serverTimestamp();tx.update(leadRef,{...patch,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,leadNo:l.leadNo,createdAt:stamp});
  return {saved:true,leadNo:l.leadNo,replayed:false};
 });
});
