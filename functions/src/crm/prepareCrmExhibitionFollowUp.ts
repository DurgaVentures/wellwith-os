import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['manager','marketing','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);

// Mirrors the narrow existing Firestore rule validPosExhibitionFollowUpPreparation.
// Never a general stage writer: a POS Exhibition new lead may become follow_up only.
export const prepareCrmExhibitionFollowUp=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='leadId,requestId'||!validId(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review one POS Exhibition lead.');
 const leadRef=db.collection('leads').doc(d.leadId),receipt=db.collection('crmExhibitionPreparationRequests').doc(createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex'));
 return db.runTransaction(async tx=>{
  const [profile,lead,prior]=await Promise.all([tx.get(actor),tx.get(leadRef),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','CRM management access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.leadId!==d.leadId)throw new HttpsError('already-exists','This request was used for a different lead.');return {saved:true,replayed:true};}
  const l=lead.data();
  if(!l||l.source!=='POS Exhibition'||l.stage!=='new')throw new HttpsError('failed-precondition','Only a new POS Exhibition lead can use this quick follow-up action. Refresh the lead.');
  if(typeof l.name!=='string'||!l.name.length||typeof l.mobile!=='string'||!/^\d{10}$/.test(l.mobile)||typeof l.estimatedValue!=='number'||!Number.isFinite(l.estimatedValue)||l.estimatedValue<0||typeof l.createdBy!=='string'||!l.createdBy||!l.createdAt)throw new HttpsError('failed-precondition','Lead requires review before correction.');
  if(l.campaignId!==undefined&&l.campaignId!==''){
   if(!validId(l.campaignId))throw new HttpsError('failed-precondition','Invalid campaign reference.');
   const c=(await tx.get(db.collection('marketingCampaigns').doc(l.campaignId))).data();
   if(!c||l.campaignCode!==(c.campaignCode??'')||l.campaignName!==(c.name??''))throw new HttpsError('failed-precondition','Campaign metadata changed.');
  }
  const stamp=FieldValue.serverTimestamp();
  tx.update(leadRef,{stage:'follow_up',updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,leadId:d.leadId,createdAt:stamp});
  return {saved:true,replayed:false};
 });
});
