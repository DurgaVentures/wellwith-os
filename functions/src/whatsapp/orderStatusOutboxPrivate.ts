import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {orderStageTransition,rehearseOrderStage,WHATSAPP_ORDER_STATUS_RELEASE_ENABLED,type ReviewedStageTemplate} from './orderStatusOutboxPlan.js';
import {ORDER_ONLY_PERMISSION_TEXT,challengeHash} from './orderEnrollmentChallengePlan.js';
import {validStorePreference,preferenceMobileHash,whatsappServiceDeclined,STORE_COMMUNICATION_COLLECTION} from '../customerStore/communicationPreferenceModel.js';
import {verifiedCrmCtwaOrderServiceConsent} from './ctwaOrderServiceGrantProof.js';
import {type StageCatalogueReview} from './orderStageCatalogue.js';
import {readExactOrderLifecycleCanvasGate,ORDER_LIFECYCLE_CANVAS_MODE} from './orderLifecycleCanvasProof.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
/** Private review-only adapter. These order-service collections are reserved
 * proposed records, not existing grants. No registered trigger, sender, config
 * writer, enrollment writer or provider call. Never call against production
 * to rehearse; tests run a demo-only emulator. */
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v)&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const normalize=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v)&&/^[6-9]\d{9}$/.test(v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''))?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const blocked=(reason:string)=>({eligible:false as const,reason});
type Row=Record<string,any>;
export type StageEvent={orderId:string;before:Row;after:Row;eventAtMs:number};
export type OrderServiceScope={accountId:string;phoneNumberId:string;nowMs:number};
/** Purely read evidence in one transaction, compute no writes or external effects.
 * No capture from newly observed order creation; activation & verified consent
 * must precede payment, and the event must be exact current status. */
export async function reviewPrivateOrderStage(db:Firestore,tx:Transaction,event:StageEvent,scope:OrderServiceScope,fresh?:{row:StageCatalogueReview;verifiedAtMs:number}){
 const now=scope.nowMs,n=orderStageTransition(event.orderId,event.before,event.after);
 if(!n||!event.before||!Number.isSafeInteger(now)||!Number.isSafeInteger(event.eventAtMs)||event.eventAtMs>now||now-event.eventAtMs>300000||scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||! /^[1-9]\d{4,31}$/.test(scope.phoneNumberId))return blocked('no_current_transition');
 const dir=db.collection('customers'),conversationId=hash(scope.phoneNumberId+':'+n.recipient);
 const cfgRef=db.doc('whatsappOrderServiceRuntime/config'),orderRef=db.doc('customerStoreOrders/'+n.orderId),grantRef=db.doc('whatsappOrderServiceEnrollments/'+n.customerId);
 const [config,latest,grant,epoch,customer,credential,pref,serviceStop,invoiceStop,adStop,templateProof]=await Promise.all([
  tx.get(cfgRef),tx.get(orderRef),tx.get(grantRef),tx.get(db.doc('whatsappOrderIdentityEpochs/'+n.customerId)),tx.get(dir.doc(n.customerId)),tx.get(db.doc('customerStoreCredentials/'+n.customerId)),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+n.customerId)),tx.get(db.doc('whatsappOrderServiceStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId)),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappOrderServiceTemplateProof/'+n.stage))
 ]);
 const c=config.data(),o=latest.data(),g=grant.data(),f=epoch.data(),k=customer.data(),p=credential.data(),pre=pref.data(),t=templateProof.data();
 const crmOnly=g?.identityMode==='ctwa_crm_only';
 // Only the exact immutable canvas gate permits a future non-confirmation
 // transition on an earlier verified prepaid order. Legacy behavior unchanged.
 let canvasEarlierPayment=false;
 if(c?.activationMode!==undefined){const gate=await tx.get(db.doc('whatsappOrderServiceRuntime/activation'));const proof=await readExactOrderLifecycleCanvasGate(db,tx,c,gate.data(),scope,event.eventAtMs);if(c.activationMode!==ORDER_LIFECYCLE_CANVAS_MODE||proof?.mode!=='canvas')return blocked('canvas_activation_unverified');canvasEarlierPayment=n.stage!=='confirmation';}
 const paidAt=millis(o?.paidAt),verifiedAt=millis(o?.payment?.verifiedAt),eventPaidAt=millis(event.after.paidAt),eventVerifiedAt=millis(event.after.payment?.verifiedAt);
 if(!c||c.enabled!==true||c.stopIntakeReviewed!==true||!Number.isSafeInteger(c.enabledAtMs)||paidAt===null||verifiedAt!==paidAt||eventPaidAt!==paidAt||eventVerifiedAt!==verifiedAt||!canvasEarlierPayment&&c.enabledAtMs>=paidAt||paidAt>event.eventAtMs||!o||o.source!==event.after.source||o.payment?.orderId!==event.after.payment?.orderId||! /^order_[A-Za-z0-9]{4,100}$/.test(o.payment?.orderId??'')||o.payment?.status!=='captured')return blocked('capture_or_activation_unverified');
 if(!g||!hex(g.consentEvidenceDigest)||!Number.isSafeInteger(g.grantedAtMs)||g.grantedAtMs>=paidAt||!Number.isSafeInteger(g.epoch)||serviceStop.exists||invoiceStop.exists||adStop.exists||!k||k.mobileNormalized!==n.recipient.slice(2)||normalize(k.mobile)!==n.recipient.slice(2)||(crmOnly?credential.exists:!p||p.mustChangePin!==false||normalize(p.mobile)!==n.recipient.slice(2)))return blocked('enrollment_or_identity_unverified');
 const [proof,customers,credentials]=await Promise.all([tx.get(db.doc('whatsappOrderServiceConsentEvidence/'+g.consentEvidenceDigest)),tx.get(dir.select('mobile','mobileNormalized','alternateMobile').limit(5001)),tx.get(db.collection('customerStoreCredentials').where('mobile','==',n.recipient.slice(2)).limit(2))]);
 const evidence=proof.data(),number=n.recipient.slice(2),matches=customers.docs.filter(d=>['mobile','mobileNormalized','alternateMobile'].some(field=>normalize(d.data()[field])===number));
 if(customers.size>5000||matches.length!==1||matches[0].id!==n.customerId||(crmOnly?!credentials.empty:credentials.size!==1||credentials.docs[0].id!==n.customerId))return blocked('consent_or_unique_identity_unverified');
 if(crmOnly){
  if(!evidence||!await verifiedCrmCtwaOrderServiceConsent(db,tx,{customerId:n.customerId,recipient:n.recipient,orderId:n.orderId,order:o,grant:g,evidence,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,paidAtMs:paidAt}))return blocked('crm_consent_unverified');
 }else{
 if(!evidence||evidence.source!=='signed_whatsapp_exact_text'||evidence.scope!=='whatsapp_order_service'||evidence.wording!==ORDER_ONLY_PERMISSION_TEXT||evidence.customerId!==n.customerId||evidence.recipientHash!==hash(n.recipient)||evidence.epoch!==g.epoch||evidence.accountId!==scope.accountId||evidence.phoneNumberId!==scope.phoneNumberId||evidence.grantedAtMs!==g.grantedAtMs||!hex(evidence.messageId)||!hex(evidence.challengeHash)||g.consentEvidenceDigest!==hash(JSON.stringify(['wa-order-service-consent-v1',scope.accountId,scope.phoneNumberId,n.customerId,g.epoch,evidence.messageId,evidence.challengeHash])))return blocked('consent_or_unique_identity_unverified');
 const msg=(await tx.get(db.doc('whatsappConversations/'+conversationId+'/messages/'+evidence.messageId))).data();
 if(!msg||msg.direction!=='inbound'||msg.type!=='text'||msg.phoneNumberId!==scope.phoneNumberId||msg.waId!==n.recipient||typeof msg.wamid!=='string'||hash(scope.phoneNumberId+':'+msg.wamid)!==evidence.messageId||millis(msg.messageAt)!==g.grantedAtMs||msg.orderServiceConsentEvidenceId!==g.consentEvidenceDigest||typeof msg.content?.text!=='string'||!msg.content.text.startsWith(ORDER_ONLY_PERMISSION_TEXT+' Code: ')||! /^[A-Za-z0-9_-]{22}$/.test(msg.content.text.slice((ORDER_ONLY_PERMISSION_TEXT+' Code: ').length))||challengeHash(msg.content.text.slice((ORDER_ONLY_PERMISSION_TEXT+' Code: ').length))!==evidence.challengeHash)return blocked('signed_consent_unverified');

 }
 if((!crmOnly||pref.exists)&&(!validStorePreference(pre,n.customerId)||pre?.mobileHash!==preferenceMobileHash(number)||whatsappServiceDeclined(pre,n.customerId,number)))return blocked('preference_unverified_or_declined');
 if(o.source==='whatsapp_razorpay_link'){
  const receiptId=o.whatsappPaymentLink?.captureReceiptId;
  if(!id(receiptId)||!id(o.whatsappPaymentLink?.reference))return blocked('link_capture_unverified');
  const receipt=(await tx.get(db.doc('whatsappPaymentLinkCaptureReceipts/'+receiptId))).data();
  if(!receipt||receipt.source!=='verified_razorpay_payment_link'||receipt.outcome!=='capture_applied'||receipt.orderId!==n.orderId||receipt.reference!==o.whatsappPaymentLink.reference||receipt.paymentId!==n.paymentId||receipt.gatewayOrderId!==o.payment.orderId||receipt.verifiedTotalPaise!==n.grossPaise)return blocked('link_capture_unverified');
 }
 let dispatch:Row|undefined;
 if(n.stage!=='confirmation'){
  const [sale,d]=await Promise.all([tx.get(db.doc('sales/online_'+n.orderId)),tx.get(db.doc('dispatchOrders/online_'+n.orderId))]);const sr=sale.data();dispatch=d.data();
  if(!sr||sr.source!=='customer_store_order'||sr.sourceOrderId!==n.orderId||sr.customerId!==n.customerId||o.saleId!==sale.id||!dispatch||dispatch.saleId!==sale.id)return blocked('fulfilment_unverified');
  if(n.stage==='packed'&&dispatch.status!=='packed'||n.stage==='delivered'&&dispatch.status!=='delivered')return blocked('fulfilment_unverified');
 }
 if(!t||t.source!=='verified_meta_catalogue'||t.accountId!==scope.accountId||t.phoneNumberId!==scope.phoneNumberId||t.mappingVersion!==c.version||!Number.isSafeInteger(t.verifiedAtMs)||t.verifiedAtMs>now||t.verifiedAtMs!==c.stages?.[n.stage]?.verifiedAtMs)return blocked('template_unverified');
 // A live worker must obtain a bounded fresh exact provider projection, never refresh the saved owner approval timestamp in Firestore.
 const m=c.stages?.[n.stage];
 if(fresh?(fresh.row.state!=='matched'||fresh.row.stage!==n.stage||fresh.row.templateId!==t.templateId||fresh.row.name!==t.name||fresh.row.language!==t.language||fresh.row.componentDigest!==t.componentDigest||!Number.isSafeInteger(fresh.verifiedAtMs)||fresh.verifiedAtMs>now||now-fresh.verifiedAtMs>30000):now-t.verifiedAtMs>300000)return blocked('template_unverified');
 const currentConfig=fresh?{...c,stages:{...c.stages,[n.stage]:{...m,verifiedAtMs:fresh.verifiedAtMs}}}:c;
 return rehearseOrderStage(n,{...scope,config:currentConfig,enrollment:g,epoch:f,customer:k,credential:p,preference:{whatsappServiceDeclined:false},dispatch,stop:false,template:t as ReviewedStageTemplate,latest:o,consentVerified:true,crmOrderConsentVerified:crmOnly});
}
/** Release guard runs BEFORE opening a transaction; even a caller cannot
 * bypass it by passing a mock config. An actual trigger/sender remains absent. */
export async function preparePrivateOrderStage(db:Firestore,event:StageEvent,scope:OrderServiceScope){
 if(!WHATSAPP_ORDER_STATUS_RELEASE_ENABLED)return {queued:false,reason:'release_disabled'};
 return db.runTransaction(async tx=>{
  const review=await reviewPrivateOrderStage(db,tx,event,scope);
  if(!review.eligible)return {queued:false,reason:review.reason};
  const ref=db.doc('whatsappOrderServiceOutbox/'+review.key),prior=await tx.get(ref);
  if(prior.exists)return {queued:false,reason:'duplicate'};
  tx.create(ref,review.record);return {queued:true,reason:'prepared_for_review'};
 });
}
