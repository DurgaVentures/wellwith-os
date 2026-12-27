import {getFirestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {readWhatsAppCrmLeadContext} from './salesDeskIdentity.js';

const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const getWhatsAppCrmLeadContext=onCall({
 cors:callableCors,region:'asia-south1',
 serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
 secrets:[phone]
},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const data=request.data;
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).join(',')!=='conversationId'||typeof data.conversationId!=='string'||! /^[a-f0-9]{64}$/.test(data.conversationId))
  throw new HttpsError('invalid-argument','Invalid WhatsApp conversation.');
 try{
  return {lead:await readWhatsAppCrmLeadContext(getFirestore(),request.auth.uid,data.conversationId,phone.value().trim())};
 }catch{
  throw new HttpsError('unavailable','CRM link unavailable. Retry.');
 }
});
