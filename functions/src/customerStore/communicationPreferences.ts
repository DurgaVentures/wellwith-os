import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {revokeEnrollmentFence} from '../whatsapp/orderEnrollmentFence.js';
import {callableCors} from '../config/cors.js';
import {COMMUNICATION_WORDING,STORE_COMMUNICATION_COLLECTION,STORE_COMMUNICATION_SOURCE,STORE_COMMUNICATION_VERSION,noStoreCommunication,parseStoreChoices,preferenceMobile,preferenceMobileHash,validStorePreference,type StoreCommunicationChoices} from './communicationPreferenceModel.js';
const REGION='asia-south1',SERVICE_ACCOUNT='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const same=(a:StoreCommunicationChoices,b:StoreCommunicationChoices)=>a.appOrder===b.appOrder&&a.appOffers===b.appOffers&&a.whatsappService===b.whatsappService&&a.whatsappOffers===b.whatsappOffers;
export async function customerCommunicationPreferences(db:Firestore,request:{auth?:{uid?:unknown;token?:Record<string,unknown>};data?:unknown}){
 const uid=request.auth?.uid,id=request.auth?.token?.customerId;
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(id)||request.auth?.token?.wellwithCustomer!==true||uid!=='customer_'+id)
  throw new HttpsError('permission-denied','Sign in to your WELLWITH Store account.');
 const data=request.data;
 if(!data||typeof data!=='object'||Array.isArray(data))throw new HttpsError('invalid-argument','Choose a valid communication action.');
 const payload=data as Record<string,unknown>,action=payload.action;
 if(action!=='read'&&action!=='save')throw new HttpsError('invalid-argument','Choose a valid communication action.');
 const allowed=action==='read'?['action']:['action','version','expectedRevision','choices'];
 if(Object.keys(payload).some(key=>!allowed.includes(key)))throw new HttpsError('invalid-argument','Do not supply identity or additional consent fields.');
 const choices=action==='save'?parseStoreChoices(payload.choices):null;
 if(action==='save'&&(!choices||payload.version!==STORE_COMMUNICATION_VERSION||!Number.isSafeInteger(payload.expectedRevision)||Number(payload.expectedRevision)<0))
  throw new HttpsError('invalid-argument','Review the current communication choices and try again.');
 const ref=db.doc(STORE_COMMUNICATION_COLLECTION+'/'+id);
 return db.runTransaction(async tx=>{
  const [cred,customer,previous]=await Promise.all([tx.get(db.doc('customerStoreCredentials/'+id)),tx.get(db.doc('customers/'+id)),tx.get(ref)]);
  const c=cred.data(),profile=customer.data();
  if(c?.enabled!==true||c?.mustChangePin===true||profile?.status!=='active'||!customer.exists)
   throw new HttpsError('permission-denied','Customer store access is not active.');
  const mobile=preferenceMobile(c.mobile);
  if(!mobile)throw new HttpsError('failed-precondition','A valid registered mobile number is required to save choices.');
  const mobileHash=preferenceMobileHash(mobile),prior=previous.data();
  const revision=previous.exists?Number(prior?.revision):0;
  if(!Number.isSafeInteger(revision)||revision<0)throw new HttpsError('failed-precondition','Please contact WELLWITH to review your preferences.');
  const recorded=validStorePreference(prior,id)&&prior?.mobileHash===mobileHash;
  const before=recorded?parseStoreChoices(prior?.choices)!:noStoreCommunication();
  const response=(revision:number,recorded:boolean,choices:StoreCommunicationChoices)=>({
   version:STORE_COMMUNICATION_VERSION,revision,recorded,choices,whatsappVerification:'separate_verification_required'
  });
  if(action==='read')return response(revision,recorded,before);
  if(recorded&&same(before,choices!))return response(revision,true,before);
  if(payload.expectedRevision!==revision)throw new HttpsError('aborted','Preferences changed. Refresh and confirm your choices.');
  const withdrawing=recorded&&before.whatsappService&&!choices!.whatsappService;
  const fenceSnap=withdrawing?await tx.get(db.doc('whatsappOrderIdentityEpochs/'+id)):null;
  const f=fenceSnap?.data(),fence=fenceSnap?.exists&&f?.schema===1&&f.customerId===id&&Number.isSafeInteger(f.epoch)&&f.epoch>=1&&f.epoch<Number.MAX_SAFE_INTEGER&&['active','revoked'].includes(f.status)?{ref:fenceSnap.ref,epoch:Number(f.epoch)}:null;
  const next=revision+1;
  const entry={customerId:id,actorUid:uid,source:STORE_COMMUNICATION_SOURCE,version:STORE_COMMUNICATION_VERSION,revision:next,mobileHash,
    choices:choices!,wording:COMMUNICATION_WORDING,whatsappVerification:'separate_verification_required',
    recordedAt:FieldValue.serverTimestamp()};
  if(fence)revokeEnrollmentFence(tx,fence,'service_preference_withdrawal',String(uid));
  else if(fenceSnap?.exists)tx.update(fenceSnap.ref,{status:'revoked',revokedAt:FieldValue.serverTimestamp(),revokedBy:String(uid),revocationReason:'service_preference_withdrawal'}); // Malformed proof cannot block an explicit withdrawal.
  tx.set(ref,entry);
  tx.create(ref.collection('history').doc(String(next)),{...entry,priorRevision:revision,previousChoices:recorded?before:null});
  return response(next,true,choices!);
 });
}
export const manageCustomerStoreCommunicationPreferences=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT},request=>customerCommunicationPreferences(getFirestore(),request));
