import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {readOrderContact,sameOrderContact,orderContactDigest,normalizeOrderContact} from '../customerStore/orderContactSnapshot.js';
import {orderStageTransition} from './orderStatusOutboxPlan.js';
import {getDeclaredOrderNoticeSpec,orderLifecycleComponentDigest,type DeclaredOrderNoticeReview} from './orderStageCatalogue.js';
import type {StageEvent,OrderServiceScope} from './orderStatusOutboxPrivate.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const ms=(x:unknown)=>x instanceof Timestamp?x.toMillis():null;
const stopped=(v:string)=>['stop','unsubscribe','stop all','stop messages','stop orders','stop order updates'].includes(v.trim().toLowerCase());
const no=(reason:string)=>({eligible:false as const,reason});
/** Order-only self-declaration is not ownership proof. This path can produce
 * only an exact static approved notice, never a private detail or grant. */
export async function reviewDeclaredOrderNotice(db:Firestore,tx:Transaction,event:StageEvent,scope:OrderServiceScope,fresh?:{row:DeclaredOrderNoticeReview;verifiedAtMs:number}){
 const n=orderStageTransition(event.orderId,event.before,event.after),declared=readOrderContact(event.after);
 if(!n||declared.kind!=='declared'||!declared.contact.whatsappMobile||String(event.after.source??'customer_store')!=='customer_store'||!Number.isSafeInteger(event.eventAtMs)||event.eventAtMs>scope.nowMs||scope.nowMs-event.eventAtMs>300000)return no('declared_contact_unverified');
 const d=declared.contact,conv=hash(scope.phoneNumberId+':'+n.recipient),customerId=n.customerId,orderRef=db.doc('customerStoreOrders/'+n.orderId);
 const [latest,customer,credential,grant,epoch,stop,invoiceStop,adStop,conversation,conflicts,config]=await Promise.all([
  tx.get(orderRef),tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('customerStoreCredentials/'+customerId)),tx.get(db.doc('whatsappOrderServiceEnrollments/'+customerId)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+customerId)),tx.get(db.doc('whatsappOrderServiceStops/'+conv)),tx.get(db.doc('whatsappInvoiceStops/'+conv)),tx.get(db.doc('whatsappAdStops/'+conv)),tx.get(db.doc('whatsappConversations/'+conv)),tx.get(db.collection('customerStoreCredentials').where('mobile','==',d.whatsappMobile).limit(2)),tx.get(db.doc('whatsappOrderServiceRuntime/config'))
 ]);
 const o=latest.data(),c=customer.data(),cred=credential.data(),g=grant.data(),ep=epoch.data(),paid=ms(o?.paidAt);
 if(config.get('enabled')!==true||config.get('stopIntakeReviewed')!==true||config.get('accountId')!==scope.accountId||config.get('phoneNumberId')!==scope.phoneNumberId||!Number.isSafeInteger(config.get('enabledAtMs'))||paid===null||config.get('enabledAtMs')>=paid)return no('declared_activation_unverified');
 if(!o||!sameOrderContact(event.after,o)||paid===null||d.declaredAtMs>=paid||paid>event.eventAtMs||ms(event.after.paidAt)!==paid||ms(o.payment?.verifiedAt)!==paid||ms(event.after.payment?.verifiedAt)!==paid||o.status!==n.expectedStatus||o.customerId!==customerId||o.customerMobile!==event.after.customerMobile||String(o.source??'customer_store')!=='customer_store'||o.payment?.provider!=='razorpay'||o.payment?.status!=='captured'||o.payment?.paymentId!==n.paymentId||o.payment?.orderId!==event.after.payment?.orderId||!/^order_[A-Za-z0-9]{4,100}$/.test(o.payment?.orderId??'')||o.currency!=='INR'||Math.round(Number(o.total)*100)!==n.grossPaise)return no('declared_capture_unverified');
 if(c?.status!=='active'||cred?.enabled!==true||cred?.mustChangePin!==false||cred.customerId!==customerId||normalizeOrderContact(c.mobile)!==o.customerMobile||normalizeOrderContact(c.mobileNormalized)!==o.customerMobile||cred.mobile!==o.customerMobile||conflicts.size>1||conflicts.docs.some(x=>x.id!==customerId))return no('declared_identity_review');
 if(stop.exists||invoiceStop.exists||adStop.exists||g?.state==='withdrawn'&&g.recipientHash===hash(n.recipient)||ep?.status==='revoked'&&(ms(ep.revokedAt)===null||ms(ep.revokedAt)!>=d.declaredAtMs))return no('declared_withdrawn');
 if(conversation.exists){const messages=await tx.get(conversation.ref.collection('messages').where('direction','==','inbound').limit(1001));if(messages.size>1000||messages.docs.some(x=>x.get('type')==='text'&&typeof x.get('content.text')==='string'&&stopped(x.get('content.text'))))return no('declared_withdrawn');}
 // No private values or template identity is produced until independently
 // matched current provider catalogue proof is available.
 if(!fresh)return {eligible:true as const,record:null,values:[] as string[]};
 const spec=getDeclaredOrderNoticeSpec(n.stage),r=fresh.row;
 if(!spec||r.stage!==n.stage||r.name!==spec.name||r.language!=='en'||r.state!=='matched'||r.providerStatus!=='APPROVED'||typeof r.templateId!=='string'||! /^[1-9]\d{4,31}$/.test(r.templateId)||r.componentDigest!==orderLifecycleComponentDigest(r.templateId,r.name,r.language,'UTILITY',spec.body)||!Number.isSafeInteger(fresh.verifiedAtMs)||fresh.verifiedAtMs>scope.nowMs||scope.nowMs-fresh.verifiedAtMs>30000)return no('declared_template_unverified');
 return {eligible:true as const,record:{schema:1,variant:'declared_notice' as const,orderId:n.orderId,stage:n.stage,expectedStatus:n.expectedStatus,customerId,recipientHash:hash(n.recipient),paymentIdHash:hash(n.paymentId),epoch:Number.isSafeInteger(ep?.epoch)?Number(ep!.epoch):0,enrollmentRevision:0,declarationDigest:orderContactDigest(d),templateId:r.templateId,templateName:r.name,language:'en',componentDigest:r.componentDigest!,parameterDigest:hash('[]'),createdAtMs:scope.nowMs},values:[] as string[]};
}
