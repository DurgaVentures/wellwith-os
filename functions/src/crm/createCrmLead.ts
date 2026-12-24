import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const managers=new Set(['super_admin','owner','manager','marketing']);
const roles=new Set([...managers,'telecaller']);
const sources=new Set(['WhatsApp','Instagram','Facebook','Website','Phone call','Walk-in','Referral','Exhibition','POS Store','POS Online','POS B2B','POS Exhibition','Other']);
const posSources=new Set(['POS Store','POS Online','POS B2B','POS Exhibition']);
const strLimits:Record<string,number>={name:200,mobile:10,alternateMobile:10,email:254,address:1000,city:200,state:100,pincode:6,postOffice:200,customerType:10,interest:500,source:30,stage:20,priority:10,assignedToUid:128,followUpDate:10,notes:1500,lostReason:500,campaignId:150,customerId:150,utmSource:200,utmMedium:200,utmCampaign:200,utmContent:200,utmTerm:200};
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const nameOf=(u:any)=>String(u.displayName||u.name||u.email||'Team member');
const indiaToday=()=>new Date(Date.now()+330*60*1000).toISOString().slice(0,10);
function validDate(s:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function parse(raw:any){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).sort().join(',')!==[...Object.keys(strLimits),'estimatedValue'].sort().join(','))throw new HttpsError('invalid-argument','Invalid lead form.');
 const v=Object.fromEntries(Object.entries(strLimits).map(([k,n])=>{if(typeof raw[k]!=='string'||raw[k].length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,raw[k].trim()];}));
 if(!v.name||!/^\d{10}$/.test(v.mobile)||(v.alternateMobile&&(!/^\d{10}$/.test(v.alternateMobile)||v.mobile===v.alternateMobile))||(v.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))||(v.pincode&&!/^\d{6}$/.test(v.pincode))||!['retail','b2b','online'].includes(v.customerType)||!sources.has(v.source)||!['new','contacted','follow_up','lost'].includes(v.stage)||!['low','normal','high'].includes(v.priority)||!idOk(v.assignedToUid)||(v.campaignId&&!idOk(v.campaignId))||(v.customerId&&!idOk(v.customerId))||(v.stage==='lost'&&!v.lostReason)||(v.followUpDate&&!validDate(v.followUpDate))||typeof raw.estimatedValue!=='number'||!Number.isFinite(raw.estimatedValue)||raw.estimatedValue<0)throw new HttpsError('invalid-argument','Invalid lead details; Converted requires a completed invoice.');
 return {...v,lostReason:v.stage==='lost'?v.lostReason:'',estimatedValue:raw.estimatedValue} as Record<string,any>;
}
// Review-only candidate. Form-created leads only; no POS conversion, renumbering, or historical sync.
export const createCrmLead=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actorRef=db.collection('users').doc(uid);
 if(!allowed((await actorRef.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='form,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid lead request.');
 const form=parse(d.form),digest=hash(JSON.stringify(form)),receipt=db.collection('crmCreateLeadRequests').doc(hash(uid+':'+d.requestId.toLowerCase())), sequence=db.collection('invoiceSequences').doc('crm_leads_permanent'), assignment=db.collection('businessSettings').doc('crmAssignment');
 const leadRef=db.collection('leads').doc();
 return db.runTransaction(async tx=>{
  const [actor,prior,seq,config]=await Promise.all([tx.get(actorRef),tx.get(receipt),tx.get(sequence),tx.get(assignment)]);
  const profile=actor.data();
  if(!allowed(profile))throw new HttpsError('permission-denied','CRM access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Lead request already used.');return {id:p.leadId,leadNo:p.leadNo,replayed:true};}
  if(form.followUpDate&&form.stage!=='lost'&&form.followUpDate<indiaToday())throw new HttpsError('invalid-argument','Follow-up date cannot be in the past.');
  const routing=config.data(),defaultUid=routing?.enabled===true?String(routing.defaultAssigneeUid??''):'';
  const applyDefault=Boolean(defaultUid)&&(managers.has(profile!.role)||(posSources.has(form.source)&&form.assignedToUid!==uid));
  if(applyDefault&&(!idOk(defaultUid)||form.assignedToUid!==defaultUid))throw new HttpsError('failed-precondition','Default CRM assignment changed. Refresh and review.');
  if(profile!.role==='telecaller'&&form.assignedToUid!==uid&&!(posSources.has(form.source)&&defaultUid&&form.assignedToUid===defaultUid))throw new HttpsError('permission-denied','Telecallers can create leads for their own assignment only.');
  const assignee=(await tx.get(db.collection('users').doc(form.assignedToUid))).data();
  if(!assignee||assignee.status!=='active'||(applyDefault&&assignee.role!=='telecaller')||(form.assignedToUid!==uid&&!managers.has(profile!.role)&&assignee.role!=='telecaller'))throw new HttpsError('failed-precondition','Selected assignment is not active.');
  const campaign=form.campaignId?(await tx.get(db.collection('marketingCampaigns').doc(form.campaignId))).data():undefined;
  if(form.campaignId&&(!campaign||typeof campaign.campaignCode!=='string'||typeof campaign.name!=='string'))throw new HttpsError('failed-precondition','Selected campaign no longer exists.');
  const numbers=[form.mobile,form.alternateMobile].filter(Boolean);
  for(const number of numbers)for(const field of ['mobile','alternateMobile']){
    let q=db.collection('leads').where(field,'==',number);
    if(profile!.role==='telecaller')q=q.where('assignedToUid','==',uid);
    if(!(await tx.get(q.limit(1))).empty)throw new HttpsError('already-exists','A visible lead already uses the primary or alternate mobile. Review the existing lead.');
  }
  const [normalized,legacy]=await Promise.all([tx.get(db.collection('customers').where('mobileNormalized','==',form.mobile).limit(3)),tx.get(db.collection('customers').where('mobile','==',form.mobile).limit(3))]);
  const customers=new Set([...normalized.docs,...legacy.docs].map(s=>s.id));
  if(customers.size>1)throw new HttpsError('failed-precondition','Multiple Customer Master records match this mobile. Resolve identity before creating the lead.');
  let customerId=[...customers][0]??'';
  if(form.customerId&&!customerId){
    const chosen=(await tx.get(db.collection('customers').doc(form.customerId))).data();
    let mobile=String(chosen?.mobileNormalized??chosen?.mobile??'').replace(/\D/g,'');
    if(mobile.length===12&&mobile.startsWith('91'))mobile=mobile.slice(2);
    if(mobile.length===11&&mobile.startsWith('0'))mobile=mobile.slice(1);
    if(!chosen||mobile!==form.mobile)throw new HttpsError('failed-precondition','Selected customer does not match the lead mobile.');
    customerId=form.customerId;
  }
  const s=seq.data();
  if(seq.exists&&(s?.series!=='crm_leads'||s?.financialYear!=='PERMANENT'||s?.renumbering===true))throw new HttpsError('failed-precondition','Lead number sequence is invalid or locked.');
  if(!seq.exists&&!(await tx.get(db.collection('leads').where('leadNo','>=','LD-').where('leadNo','<','LD-\uf8ff').limit(1))).empty)throw new HttpsError('failed-precondition','Lead number sequence missing while numbered leads exist. Administrator review required.');
  const previous=seq.exists?s?.lastNumber:0;
  if(!Number.isSafeInteger(previous)||previous<0||previous>=999999999)throw new HttpsError('failed-precondition','Lead number sequence is invalid or exhausted.');
  const next=previous+1, leadNo='LD-'+String(next).padStart(6,'0');
  if(!(await tx.get(db.collection('leads').where('leadNo','==',leadNo).limit(1))).empty)throw new HttpsError('failed-precondition','Next lead number already exists. Administrator review required.');
  const stamp=FieldValue.serverTimestamp(),assignedTo=nameOf(assignee);
  if(seq.exists)tx.update(sequence,{lastNumber:next,updatedAt:stamp,updatedBy:uid});
  else tx.create(sequence,{series:'crm_leads',financialYear:'PERMANENT',lastNumber:next,lastLeadId:'',createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.create(leadRef,{...form,assignedTo,customerId,campaignCode:campaign?.campaignCode??'',campaignName:campaign?.name??'',leadNo,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid,...(form.stage==='lost'?{lostAt:stamp,lostBy:uid}:{})});
  tx.create(receipt,{uid,digest,leadId:leadRef.id,leadNo,createdAt:stamp});
  return {id:leadRef.id,leadNo,replayed:false};
 });
});
