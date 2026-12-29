import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {getMessaging,type BatchResponse,type Message} from 'firebase-admin/messaging';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onDocumentUpdated} from 'firebase-functions/v2/firestore';
import {callableCors} from '../config/cors.js';
const REGION='asia-south1',SERVICE_ACCOUNT='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const roles=new Set(['super_admin','owner','manager','dispatch']);
const allowed=(p:DocumentData|undefined)=>p?.status==='active'&&roles.has(p.role);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const tokenOk=(v:unknown):v is string=>typeof v==='string'&&v.length>=40&&v.length<=8192;
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const TOKENS='staffOrderPushTokens',RECEIPTS='staffOrderPushReceipts';
type Notice={orderId:string;customerId:string;paymentId:string;gatewayOrderId:string};
export function staffPaidOrderNotice(orderId:string,before:DocumentData,after:DocumentData,linkReceipt?:DocumentData):Notice|null{
 const verifiedLink=before.source==='whatsapp_razorpay_link'&&after.source===before.source&&typeof before.whatsappPaymentLink?.reference==='string'&&before.whatsappPaymentLink.reference===after.whatsappPaymentLink?.reference&&typeof before.whatsappPaymentLink?.linkId==='string'&&before.whatsappPaymentLink.linkId===after.whatsappPaymentLink?.linkId&&linkReceipt?.source==='verified_razorpay_payment_link'&&linkReceipt.outcome==='capture_applied'&&linkReceipt.orderId===orderId&&linkReceipt.reference===before.whatsappPaymentLink.reference&&linkReceipt.linkId===before.whatsappPaymentLink.linkId&&linkReceipt.paymentId===after.payment?.paymentId&&linkReceipt.gatewayOrderId===after.payment?.orderId&&linkReceipt.verifiedTotalPaise===Math.round(Number(after.total)*100);
 if(after.source==='whatsapp_razorpay_link'&&!verifiedLink)return null;
 if(!id(orderId)||!id(after.customerId)||before.customerId!==after.customerId||before.status!=='payment_pending'||after.status!=='paid_pending_stock_check'||before.payment?.provider!=='razorpay'||after.payment?.provider!=='razorpay'||before.payment?.status==='captured'||after.payment?.status!=='captured'||!id(after.payment?.paymentId)||!id(after.payment?.orderId)||(!verifiedLink&&before.payment?.orderId!==after.payment?.orderId))return null;
 return {orderId,customerId:after.customerId,paymentId:after.payment.paymentId,gatewayOrderId:after.payment.orderId};
}
function currentOrder(row:DocumentData|undefined,n:Notice){
 return row?.customerId===n.customerId&&row.payment?.provider==='razorpay'&&row.payment?.status==='captured'&&row.payment?.paymentId===n.paymentId&&row.payment?.orderId===n.gatewayOrderId&&!['rejected','cancelled','returned'].includes(String(row.status));
}
export async function manageStaffOrderPushRegistration(db:Firestore,uid:string,data:any){
 if(!id(uid))throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!data||typeof data!=='object'||Array.isArray(data)||!['register','status','unregister'].includes(data.action)||!uuid(data.bindingId)||!tokenOk(data.token)||Object.keys(data).sort().join(',')!=='action,bindingId,token')throw new HttpsError('invalid-argument','Invalid device alert request.');
 const profile=db.doc('users/'+uid),ref=db.doc(TOKENS+'/'+hash(data.token)),waRef=db.doc('whatsappPushTokens/'+hash(data.token));
 return db.runTransaction(async tx=>{
  const [actor,old,wa]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(waRef)]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','App Orders access required.');
  const record=old.data(),mine=record?.uid===uid&&record?.bindingId===data.bindingId&&record?.token===data.token;
  if(data.action==='status')return {enabled:mine&&record?.enabled===true};
  if(data.action==='unregister'){if(mine&&record?.enabled===true)tx.update(ref,{enabled:false,updatedAt:FieldValue.serverTimestamp()});return {enabled:false};}
  if(wa.exists&&wa.data()?.uid!==uid)throw new HttpsError('failed-precondition','This browser push token belongs to another signed-in account. Review notification settings first.');
  tx.set(ref,{uid,token:data.token,bindingId:data.bindingId,enabled:true,updatedAt:FieldValue.serverTimestamp()});
  return {enabled:true};
 });
}
type Send=(messages:Message[])=>Promise<BatchResponse>;
export async function dispatchStaffPaidOrder(db:Firestore,n:Notice,send:Send){
 const receipt=db.doc(RECEIPTS+'/'+hash('captured:'+n.orderId)),order=db.doc('customerStoreOrders/'+n.orderId),q=db.collection(TOKENS).where('enabled','==',true).limit(501);
 const selected=await db.runTransaction(async tx=>{
  const [prior,latest,tokens]=await Promise.all([tx.get(receipt),tx.get(order),tx.get(q)]);
  if(prior.exists)return [];
  if(!currentOrder(latest.data(),n)||tokens.size>500){tx.create(receipt,{orderId:n.orderId,state:'skipped',reason:tokens.size>500?'device_limit':'stale_order',createdAt:FieldValue.serverTimestamp()});return [];}
  const available=tokens.docs.filter(d=>{const t=d.data();return id(t.uid)&&uuid(t.bindingId)&&tokenOk(t.token)&&d.id===hash(t.token);});
  const verified=await Promise.all(available.map(async d=>{const t=d.data();const [p,wa]=await Promise.all([tx.get(db.doc('users/'+t.uid)),tx.get(db.doc('whatsappPushTokens/'+d.id))]);return allowed(p.data())&&(!wa.exists||wa.data()?.uid===t.uid)?{ref:d.ref,uid:String(t.uid),token:String(t.token),bindingId:String(t.bindingId)}:null;}));
  const candidates=verified.filter((x):x is NonNullable<typeof x>=>x!==null);
  tx.create(receipt,{orderId:n.orderId,state:candidates.length?'claimed':'skipped',candidateCount:candidates.length,createdAt:FieldValue.serverTimestamp()});
  return candidates;
 });
 if(!selected.length)return {sent:0};
 try{
  const latest=await order.get();
  const verified=await Promise.all(selected.map(async t=>{const [r,p,wa]=await Promise.all([t.ref.get(),db.doc('users/'+t.uid).get(),db.doc('whatsappPushTokens/'+t.ref.id).get()]);const d=r.data();return currentOrder(latest.data(),n)&&allowed(p.data())&&d?.enabled===true&&d.uid===t.uid&&d.bindingId===t.bindingId&&d.token===t.token&&(!wa.exists||wa.data()?.uid===t.uid)?t:null;}));
  const current=verified.filter((x):x is NonNullable<typeof x>=>x!==null);
  if(!current.length){await receipt.update({state:'skipped',completedAt:FieldValue.serverTimestamp()});return {sent:0};}
  const messages=current.map(t=>({token:t.token,data:{type:'staff_online_order_paid',alertId:hash('captured:'+n.orderId),bindingId:t.bindingId,title:'WELLWITH OS',body:'New paid online order. Open App Orders to review.'},webpush:{headers:{TTL:'3600',Urgency:'normal'}}}));
  const result=await send(messages);
  await receipt.update({state:'completed',sentCount:result.successCount,failedCount:result.failureCount,completedAt:FieldValue.serverTimestamp()});
  for(let i=0;i<result.responses.length;i++)if(!result.responses[i].success&&['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(String(result.responses[i].error?.code))){const t=current[i];await db.runTransaction(async tx=>{const fresh=(await tx.get(t.ref)).data();if(fresh?.uid===t.uid&&fresh.bindingId===t.bindingId&&fresh.token===t.token)tx.update(t.ref,{enabled:false,updatedAt:FieldValue.serverTimestamp()});});}
  return {sent:result.successCount};
 }catch{await receipt.update({state:'uncertain',completedAt:FieldValue.serverTimestamp()});return {sent:0};}
}
export const manageStaffOrderPush=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT},req=>manageStaffOrderPushRegistration(getFirestore(),req.auth?.uid??'',req.data));
export const notifyStaffPaidOnlineOrder=onDocumentUpdated({document:'customerStoreOrders/{orderId}',region:REGION,serviceAccount:SERVICE_ACCOUNT,retry:true},async e=>{
 const before=e.data?.before.data(),after=e.data?.after.data();if(!before||!after)return;
 const receiptId=after.whatsappPaymentLink?.captureReceiptId;const receipt=before.status==='payment_pending'&&after.status==='paid_pending_stock_check'&&after.source==='whatsapp_razorpay_link'&&typeof receiptId==='string'&&/^[a-f0-9]{64}$/.test(receiptId)?(await getFirestore().doc('whatsappPaymentLinkCaptureReceipts/'+receiptId).get()).data():undefined;
 const notice=staffPaidOrderNotice(e.params.orderId,before,after,receipt);if(notice)await dispatchStaffPaidOrder(getFirestore(),notice,m=>getMessaging().sendEach(m));
});
