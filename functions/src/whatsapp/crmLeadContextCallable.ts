import {getFirestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {readCrmLeadStatusesCore,crmStatusReadRoles} from '../crm/crmStatusEvidence.js';
import {readLinkedLeadFieldsForOrderReview} from './whatsappLeadFieldsReadOnly.js';
import {readWhatsAppCrmLeadContext} from './salesDeskIdentity.js';

const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const getWhatsAppCrmLeadContext=onCall({
 cors:callableCors,region:'asia-south1',
 serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
 secrets:[phone]
},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const data=request.data;
 if(!data||typeof data!=='object'||Array.isArray(data)||!(Object.keys(data).join(',')==='conversationId'||Object.keys(data).sort().join(',')==='action,conversationId'&&data.action==='leadFieldsReadOnly')||typeof data.conversationId!=='string'||! /^[a-f0-9]{64}$/.test(data.conversationId))
  throw new HttpsError('invalid-argument','Invalid WhatsApp conversation.');
 try{
  const db=getFirestore(),uid=request.auth.uid,role=String(request.auth.token.role??''),line=phone.value().trim();
  const actor=(await db.doc('users/'+uid).get()).data();if(actor?.status!=='active'||actor.role!==role)throw new HttpsError('permission-denied','Refresh WhatsApp access.');
  if(data.action==='leadFieldsReadOnly')return {profile:['owner','super_admin','manager','telecaller','cashier'].includes(role)?await readLinkedLeadFieldsForOrderReview(db,uid,data.conversationId,line):null};
  const linked=await readWhatsAppCrmLeadContext(db,uid,data.conversationId,line);
  if(!linked||!crmStatusReadRoles.has(role))return {lead:linked};
  let status;try{const result=await readCrmLeadStatusesCore(db,uid,role,{action:'leadStatuses',leadIds:[linked.leadId]});status=result.rows[0];}catch(e){if(e instanceof HttpsError&&e.code==='permission-denied')return {lead:null};}
  // Revalidate strict chat identity after status proof; do not reveal a stale
  // assignment/link after an asynchronous read. Existing shared resolver untouched.
  const current=await readWhatsAppCrmLeadContext(db,uid,data.conversationId,line);
  if(!current||current.leadId!==linked.leadId)return {lead:null};
  if(!status||status.stage!==current.stage||status.lastCallOutcome!==current.lastCallOutcome)return {lead:current};
  return {lead:{...current,verifiedStatus:status.status}};
 }catch(e){
  if(e instanceof HttpsError&&e.code==='permission-denied')throw e;
  throw new HttpsError('unavailable','CRM link unavailable. Retry.');
 }
});
