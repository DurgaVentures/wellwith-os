import {createHash,randomUUID} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {getMessaging,type Message,type BatchResponse} from 'firebase-admin/messaging';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {onDocumentUpdated} from 'firebase-functions/v2/firestore';
import {callableCors} from '../config/cors.js';
import {STORE_COMMUNICATION_COLLECTION,appOrderDeclined,appOffersDeclined,validStorePreference,parseStoreChoices} from './communicationPreferenceModel.js';
const REGION='asia-south1',SERVICE_ACCOUNT='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const DEVICE=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function requireSession(req:any){const uid=req.auth?.uid,claims=req.auth?.token;if(!uid||claims?.wellwithCustomer!==true||!validId(claims.customerId))throw new HttpsError('permission-denied','Sign in to your WELLWITH Store account.');return {uid:String(uid),customerId:claims.customerId as string};}
export const manageCustomerStorePush=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT},async req=>{
 const {uid,customerId}=requireSession(req);
 const {action,deviceId,token,marketing}=req.data??{};
 if(typeof deviceId!=='string'||!DEVICE.test(deviceId)||!['status','register','unregister','test'].includes(action))throw new HttpsError('invalid-argument','Invalid notification device or action.');
 if(action==='register'&&(typeof token!=='string'||token.length<40||token.length>4096||/\s/.test(token)||typeof marketing!=='boolean'))throw new HttpsError('invalid-argument','Invalid notification registration.');
 const db=getFirestore(),device=db.doc('customerStorePushDevices/'+hash(deviceId));
 if(action==='test')return sendCustomerDeviceTest(db,uid,customerId,deviceId,m=>getMessaging().send(m));
 return db.runTransaction(async tx=>{
  const [credential,customer,d,pref]=await Promise.all([tx.get(db.doc('customerStoreCredentials/'+customerId)),tx.get(db.doc('customers/'+customerId)),tx.get(device),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+customerId))]);
  if(credential.data()?.enabled!==true||credential.data()?.mustChangePin===true||!customer.exists||customer.data()?.status==='inactive')throw new HttpsError('permission-denied','Customer store access is disabled.');
  const prior=d.data(),owned=prior?.customerId===customerId&&prior?.uid===uid;
  const oldRef=typeof prior?.tokenHash==='string'&&/^[a-f0-9]{64}$/.test(prior.tokenHash)?db.doc('customerStorePushTokens/'+prior.tokenHash):null;
  const old=oldRef?await tx.get(oldRef):null;
  const oldBinding=old?.data();
  const active=owned&&prior?.enabled===true&&oldBinding?.enabled===true&&oldBinding?.customerId===customerId&&oldBinding?.uid===uid&&oldBinding?.bindingId===prior.bindingId;
  const declined=appOrderDeclined(pref.data(),customerId),offersDeclined=appOffersDeclined(pref.data(),customerId);
  if(action==='status')return {enabled:!!active&&!declined,marketing:!!active&&!declined&&!offersDeclined&&oldBinding?.marketing===true,bindingId:active&&!declined?prior.bindingId:''};
  if(action==='unregister'){
   if(owned){tx.set(device,{enabled:false,updatedAt:FieldValue.serverTimestamp()},{merge:true});if(active&&oldRef)tx.set(oldRef,{enabled:false,updatedAt:FieldValue.serverTimestamp()},{merge:true});}
   return {enabled:false,marketing:false,bindingId:''};
  }
  if(declined)throw new HttpsError('failed-precondition','Enable app notifications in your communication preferences first.');
  const actualMarketing=marketing===true&&!offersDeclined;
  const tokenHash=hash(token),tokenRef=db.doc('customerStorePushTokens/'+tokenHash);
  const nextBinding=active&&oldRef?.id===tokenHash?String(prior.bindingId):randomUUID();
  // A physical device switching store accounts must never keep the previous account's token.
  if(oldRef&&oldRef.id!==tokenHash&&oldBinding?.bindingId===prior?.bindingId)tx.set(oldRef,{enabled:false,updatedAt:FieldValue.serverTimestamp()},{merge:true});
  tx.set(tokenRef,{token,customerId,uid,deviceHash:device.id,bindingId:nextBinding,enabled:true,marketing:actualMarketing,updatedAt:FieldValue.serverTimestamp()});
  tx.set(device,{tokenHash,customerId,uid,bindingId:nextBinding,enabled:true,updatedAt:FieldValue.serverTimestamp()});
  return {enabled:true,marketing:actualMarketing,bindingId:nextBinding};
 });
});
// A diagnostic can target only the authenticated user's current, explicitly opted-in device.
export async function sendCustomerDeviceTest(db:Firestore,uid:string,customerId:string,deviceId:string,send:(message:Message)=>Promise<string>){
 if(!validId(customerId)||uid!=='customer_'+customerId||!DEVICE.test(deviceId))throw new HttpsError('permission-denied','Sign in to your own store account.');
 const device=db.doc('customerStorePushDevices/'+hash(deviceId)),cred=db.doc('customerStoreCredentials/'+customerId),customer=db.doc('customers/'+customerId),pref=db.doc(STORE_COMMUNICATION_COLLECTION+'/'+customerId);
 const receipt=db.doc('customerStorePushReceipts/'+hash('self-test:'+customerId));
 const eligible=(c:DocumentData|undefined,k:DocumentData|undefined,p:DocumentData|undefined)=>c?.enabled===true&&c.mustChangePin!==true&&!!k&&k.status!=='inactive'&&validStorePreference(p,customerId)&&parseStoreChoices(p?.choices)?.appOrder===true;
 const owns=(d:DocumentData|undefined,t:DocumentData|undefined)=>d?.enabled===true&&d.uid===uid&&d.customerId===customerId&&t?.enabled===true&&t.uid===uid&&t.customerId===customerId&&t.deviceHash===device.id&&t.bindingId===d.bindingId&&typeof t.bindingId==='string'&&DEVICE.test(t.bindingId)&&typeof t.token==='string'&&t.token.length>=40&&hash(t.token)===d.tokenHash;
 const selected=await db.runTransaction(async tx=>{
  const [c,k,p,d,previous]=await Promise.all([tx.get(cred),tx.get(customer),tx.get(pref),tx.get(device),tx.get(receipt)]);
  const dv=d.data();
  if(!eligible(c.data(),k.data(),p.data())||!dv||typeof dv.tokenHash!=='string'||! /^[a-f0-9]{64}$/.test(dv.tokenHash))throw new HttpsError('failed-precondition','Enable notifications on this device first.');
  const tokenRef=db.doc('customerStorePushTokens/'+dv.tokenHash),token=(await tx.get(tokenRef)).data();
  if(!owns(dv,token))throw new HttpsError('permission-denied','This device is not registered to your account.');
  const now=Date.now(),day=new Date(now).toISOString().slice(0,10),last=previous.data(),count=last?.day===day?Number(last.count??0):0;
  if(now-Number(last?.lastAttemptMs??0)<60000||count>=5)throw new HttpsError('resource-exhausted','Please wait before sending another device test.');
  tx.set(receipt,{type:'store_push_test_limit',customerId,day,count:count+1,lastAttemptMs:now,updatedAt:FieldValue.serverTimestamp()});
  return {tokenRef,token: String(token!.token),bindingId:String(token!.bindingId)};
 });
 const [c,k,p,d,t]=await Promise.all([cred.get(),customer.get(),pref.get(),device.get(),selected.tokenRef.get()]);
 if(!eligible(c.data(),k.data(),p.data())||!owns(d.data(),t.data())||t.data()?.token!==selected.token||t.data()?.bindingId!==selected.bindingId)throw new HttpsError('failed-precondition','Device permission changed. No test sent.');
 try{
  await send({token:selected.token,data:{type:'store_push_test',title:'WELLWITH Store',body:'Test notification from WELLWITH. Your device is connected.',bindingId:selected.bindingId},webpush:{headers:{TTL:'60',Urgency:'normal'}}});
  return {accepted:true};
 }catch{throw new HttpsError('unavailable','Test delivery was not confirmed. Check your device before retrying.');}
}
const statuses:Record<string,string>={paid_pending_stock_check:'Your payment is received. Open the store for order progress.',accepted:'Your WELLWITH order is accepted.',packed:'Your WELLWITH order is packed.',dispatched:'Your WELLWITH order is on its way.',delivered:'Your WELLWITH order has been delivered.'};
type Notice={type:'store_order_update'|'store_support_reply';recordId:string;customerId:string;key:string;body:string;expectedStatus?:string;expectedCount?:number};
export function orderNotice(id:string,before:DocumentData,after:DocumentData):Notice|null{
 const status=String(after.status??'');
 if(!validId(id)||!validId(after.customerId)||before.customerId!==after.customerId||before.status===status||after.payment?.status!=='captured'||!Object.hasOwn(statuses,status))return null;
 return {type:'store_order_update',recordId:id,customerId:after.customerId,key:hash('order:'+id+':'+status),body:statuses[status],expectedStatus:status};
}
export function supportNotice(id:string,before:DocumentData,after:DocumentData):Notice|null{
 const count=Number(after.messageCount);
 if(!validId(id)||!validId(after.customerId)||before.customerId!==after.customerId||after.lastMessageBy!=='staff'||!Number.isSafeInteger(count)||count<=Number(before.messageCount??0))return null;
 return {type:'store_support_reply',recordId:id,customerId:after.customerId,key:hash('support:'+id+':'+count),body:'WELLWITH Support has replied. Open the store to read it.',expectedCount:count};
}
function sameNotice(n:Notice,row:DocumentData|undefined){
 return !!row&&row.customerId===n.customerId&&(n.type==='store_order_update'?row.status===n.expectedStatus&&row.payment?.status==='captured':row.lastMessageBy==='staff'&&Number(row.messageCount)===n.expectedCount);
}
type Send=(messages:Message[])=>Promise<BatchResponse>;
export async function dispatchCustomerNotice(db:Firestore,n:Notice,send:Send){
 const outbox=db.doc('customerStorePushReceipts/'+n.key);
 const record=db.doc((n.type==='store_order_update'?'customerStoreOrders/':'customerSupportTickets/')+n.recordId);
 const tokensQuery=db.collection('customerStorePushTokens').where('customerId','==',n.customerId).where('enabled','==',true).limit(20);
 const selected=await db.runTransaction(async tx=>{
  const [prior,latest,cred,customer,tokens,pref]=await Promise.all([tx.get(outbox),tx.get(record),tx.get(db.doc('customerStoreCredentials/'+n.customerId)),tx.get(db.doc('customers/'+n.customerId)),tx.get(tokensQuery),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+n.customerId))]);
  if(prior.exists||appOrderDeclined(pref.data(),n.customerId)||!sameNotice(n,latest.data())||cred.data()?.enabled!==true||cred.data()?.mustChangePin===true||!customer.exists||customer.data()?.status==='inactive')return [];
  const candidates=tokens.docs.filter(d=>{const t=d.data();return typeof t.token==='string'&&t.token.length>=40&&typeof t.bindingId==='string'&&DEVICE.test(t.bindingId);}).map(d=>({id:d.id,token:String(d.data().token),bindingId:String(d.data().bindingId)}));
  if(!candidates.length)return [];
  // Claim before the external send. A provider timeout is ambiguous; do not retry blindly.
  tx.create(outbox,{type:n.type,recordId:n.recordId,customerId:n.customerId,state:'claimed',createdAt:FieldValue.serverTimestamp(),candidateCount:candidates.length});
  return candidates;
 });
 if(!selected.length)return {sent:0};
 try{
  const [latest,cred,customer,pref,...fresh]=await Promise.all([record.get(),db.doc('customerStoreCredentials/'+n.customerId).get(),db.doc('customers/'+n.customerId).get(),db.doc(STORE_COMMUNICATION_COLLECTION+'/'+n.customerId).get(),...selected.map(t=>db.doc('customerStorePushTokens/'+t.id).get())]);
  const current=selected.filter((t,i)=>{const v=fresh[i].data();return v?.enabled===true&&v.customerId===n.customerId&&v.bindingId===t.bindingId&&v.token===t.token;});
  if(appOrderDeclined(pref.data(),n.customerId)||!sameNotice(n,latest.data())||cred.data()?.enabled!==true||cred.data()?.mustChangePin===true||!customer.exists||customer.data()?.status==='inactive'||!current.length){await outbox.update({state:'skipped',completedAt:FieldValue.serverTimestamp()});return {sent:0};}
  const messages=current.map(t=>({token:t.token,data:{type:n.type,title:'WELLWITH Store',body:n.body,recordId:n.recordId,bindingId:t.bindingId},webpush:{headers:{TTL:'3600',Urgency:'normal'}}}));
  const result=await send(messages);
  await outbox.update({state:'completed',sentCount:result.successCount,failedCount:result.failureCount,completedAt:FieldValue.serverTimestamp()});
  for(let i=0;i<result.responses.length;i++){
   const code=result.responses[i].error?.code;
   if(!result.responses[i].success&&['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(String(code))){
    const t=current[i],ref=db.doc('customerStorePushTokens/'+t.id);
    await db.runTransaction(async tx=>{const latest=await tx.get(ref);if(latest.data()?.bindingId===t.bindingId)tx.update(ref,{enabled:false,updatedAt:FieldValue.serverTimestamp()});});
   }
  }
  return {sent:result.successCount};
 }catch{
  // Record without sensitive message contents or token data; ambiguous transport must not be replayed.
  await outbox.update({state:'uncertain',completedAt:FieldValue.serverTimestamp()});
  return {sent:0};
 }
}
export const notifyCustomerStoreOrder=onDocumentUpdated({document:'customerStoreOrders/{orderId}',region:REGION,serviceAccount:SERVICE_ACCOUNT},async event=>{
 const before=event.data?.before.data(),after=event.data?.after.data();if(!before||!after)return;
 const notice=orderNotice(event.params.orderId,before,after);if(notice)await dispatchCustomerNotice(getFirestore(),notice,m=>getMessaging().sendEach(m));
});
export const notifyCustomerStoreSupport=onDocumentUpdated({document:'customerSupportTickets/{ticketId}',region:REGION,serviceAccount:SERVICE_ACCOUNT},async event=>{
 const before=event.data?.before.data(),after=event.data?.after.data();if(!before||!after)return;
 const notice=supportNotice(event.params.ticketId,before,after);if(notice)await dispatchCustomerNotice(getFirestore(),notice,m=>getMessaging().sendEach(m));
});
