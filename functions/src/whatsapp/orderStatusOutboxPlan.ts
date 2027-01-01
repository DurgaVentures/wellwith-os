import {createHash} from 'node:crypto';
import {sameOrderContact,readOrderContact} from '../customerStore/orderContactSnapshot.js';
import {orderLifecycleComponentDigest,getOrderServiceTemplateForStage,compatibleOrderStageName} from './orderStageCatalogue.js';
/**
 * Disconnected order-update outbox planner. Intentionally disabled and unregistered.
 * No provider, no enrollment writer, no status mutation and no replay sender.
 */
export const WHATSAPP_ORDER_STATUS_RELEASE_ENABLED=false;
export const ORDER_STAGES=['confirmation','packing','packed','dispatched','delivered'] as const;
export type OrderStage=typeof ORDER_STAGES[number];
const paths:Record<string,OrderStage>={paid_pending_stock_check:'confirmation',ready_to_pack:'packing',packed:'packed',dispatched:'dispatched',delivered:'delivered'};
type Row=Record<string,any>;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
const phone=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const digest=(v:unknown)=>hash(JSON.stringify(v));
const hex=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const revision=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0;
const nowValid=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0;
const tracking=(o:Row|undefined)=>!!o&&typeof o.courier==='string'&&/^[-A-Za-z0-9 .&()]{2,60}$/.test(o.courier)&&o.courier.trim()===o.courier&&typeof o.trackingNumber==='string'&&/^[-A-Za-z0-9]{5,50}$/.test(o.trackingNumber);
export function orderStageTransition(idValue:unknown,before:Row|undefined,after:Row|undefined){
 if(!id(idValue)||!after||!id(after.customerId)||!phone('91'+after.customerMobile)||after.payment?.provider!=='razorpay'||after.payment?.status!=='captured'||typeof after.payment?.paymentId!=='string'||!/^pay_[A-Za-z0-9]{4,100}$/.test(after.payment.paymentId)||after.currency!=='INR'||typeof after.total!=='number'||!Number.isFinite(after.total)||after.total<=0||!Number.isSafeInteger(Math.round(after.total*100))||Math.abs(after.total*100-Math.round(after.total*100))>1e-6)return null;
 if(!before||!sameOrderContact(before,after))return null;const declared=readOrderContact(after);if(declared.kind==='invalid'||declared.kind==='declared'&&!declared.contact.whatsappMobile)return null;
 const chosenRecipient=declared.kind==='declared'?'91'+declared.contact.whatsappMobile:'91'+after.customerMobile;
 if(!['customer_store','whatsapp_razorpay_link'].includes(String(after.source??'customer_store'))||!['','prepaid','razorpay_link'].includes(String(after.paymentMode??''))||after.cod!=null)return null;
 const stage=Object.hasOwn(paths,after.status)?paths[after.status]:undefined;const dispatchEnrichment=stage==='dispatched'&&before?.status==='dispatched'&&!tracking(before)&&tracking(after);
 if(!stage||(before?.status===after.status&&!dispatchEnrichment))return null;
 if(before){
  if(before.total!==after.total||before.currency!==after.currency||before.customerId!==after.customerId||before.customerMobile!==after.customerMobile||before.source!==after.source||before.paymentMode!==after.paymentMode)return null;
  if(stage==='confirmation'){if(before.status!=='payment_pending'||before.payment?.status==='captured')return null;}
  else if(before.payment?.status!=='captured'||before.payment?.paymentId!==after.payment.paymentId||before.total!==after.total)return null;
 }
 else return null; // No retrospective creation or newly observed captured snapshot.
 const allowed:Record<OrderStage,string[]>={confirmation:['payment_pending'],packing:['accepted'],packed:['ready_to_pack'],dispatched:['packed'],delivered:['dispatched','in_transit']};
 if(before&&!dispatchEnrichment&&!allowed[stage].includes(before.status))return null;
 return {orderId:idValue,stage,expectedStatus:String(after.status),customerId:String(after.customerId),recipient:chosenRecipient,paymentId:String(after.payment.paymentId),grossPaise:Math.round(after.total*100),key:digest(['wa-order-stage-v1',idValue,stage])};
}
type Transition=NonNullable<ReturnType<typeof orderStageTransition>>;
export type ReviewedStageTemplate={stage:OrderStage;templateId:string;name:string;language:string;status:'APPROVED';category:'UTILITY';componentDigest:string;reviewedDigest:string;bodySlots:number;exactBody:string;bodyOnlyPositional:true};
type Evidence={
 nowMs:number; accountId:string;phoneNumberId:string; config:Row|undefined;enrollment:Row|undefined;epoch:Row|undefined;customer:Row|undefined;credential:Row|undefined;
 preference:Row|undefined;dispatch?:Row;stop:boolean;template:ReviewedStageTemplate|undefined;latest:Row|undefined;consentVerified:boolean;crmOrderConsentVerified?:boolean;
};
/** Pure rehearsal only: enrollment and current provider catalogue proofs must be
 * supplied by a future independently reviewed server writer/reader. Never use
 * browser preference alone or an inbound/ad confirmation as consent. Support only the exact existing #649 UTILITY text presets, with bounded
 * server-derived positional values. Images/media and arbitrary templates
 * require separate review, not guessed placeholders. */
export function rehearseOrderStage(n:Transition,e:Evidence){
 const skip=(reason:string)=>({eligible:false as const,reason});
 const c=e.config,g=e.enrollment,f=e.epoch,t=e.template,o=e.latest,k=e.customer;
 if(!nowValid(e.nowMs)||!/^[0-9]{5,32}$/.test(e.accountId)||!/^[0-9]{5,32}$/.test(e.phoneNumberId)||!c||c.schema!==1||c.enabled!==true||!revision(c.version)||c.accountId!==e.accountId||c.phoneNumberId!==e.phoneNumberId)return skip('configuration');
 if(!g||g.schema!==1||g.scope!=='whatsapp_order_service' ||g.state!=='granted'||g.customerId!==n.customerId||g.recipientHash!==hash(n.recipient)||g.accountId!==e.accountId||g.phoneNumberId!==e.phoneNumberId||!revision(g.revision)||!hex(g.consentEvidenceDigest)||!nowValid(g.grantedAtMs)||g.grantedAtMs>e.nowMs||!e.consentVerified||e.stop)return skip('enrollment');
 if(!f||f.schema!==1||f.customerId!==n.customerId||f.status!=='active'||!revision(f.epoch)||f.epoch!==g.epoch||!k||k.status!=='active'||'91'+(k.mobileNormalized??k.mobile)!==n.recipient)return skip('identity');
 // PIN-bearing store customers require the current linked credential. CTWA
 // CRM-only adoption is NOT enrollment and needs its own explicit proof writer.
 if(g.identityMode==='ctwa_crm_only'){if(e.crmOrderConsentVerified!==true||e.credential)return skip('crm_consent_proof');}
 else if(g.identityMode!==undefined||!e.credential||e.credential.enabled!==true||e.credential.mustChangePin===true||e.credential.customerId!==n.customerId||'91'+e.credential.mobile!==n.recipient)return skip('credential');
 if(e.preference?.whatsappServiceDeclined!==false)return skip('preference_declined');
 if(!o||o.customerId!==n.customerId||'91'+o.customerMobile!==n.recipient||o.status!==n.expectedStatus||o.payment?.provider!=='razorpay'||o.payment?.status!=='captured'||o.payment?.paymentId!==n.paymentId||o.currency!=='INR'||Math.round(Number(o.total)*100)!==n.grossPaise)return skip('obsolete_status');
 const mapping=c.stages?.[n.stage],spec=getOrderServiceTemplateForStage(n.stage);
 if(!spec)return skip('preset_unverified');
 // Reference remains the same before and after invoice creation. No address,
 // mobile, customer name, arbitrary text or client values are rendered.
 const values=[n.orderId];
 if(n.stage==='confirmation'){
  if(!Array.isArray(o.items)||!o.items.length||o.items.length>8)return skip('item_snapshot_unverified');
  const labels:string[]=[];
  for(const item of o.items){
   if(!id(item?.productId)||typeof item.name!=='string'||item.name.length>80||item.name!==item.name.trim()||!/[\p{L}\p{N}]/u.test(item.name)||!/^[-\p{L}\p{N} .,()&+/×]+$/u.test(item.name)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>1000)return skip('item_snapshot_unverified');
   labels.push(item.name+' × '+item.quantity);
  }
  const items=labels.join(', ');if(items.length>180)return skip('item_snapshot_unverified');
  values.push((n.grossPaise/100).toFixed(2),items);
 }
 if(n.stage==='dispatched'){
  if(!tracking(o)||!e.dispatch||e.dispatch.saleId!=='online_'+n.orderId||e.dispatch.status!=='dispatched'||e.dispatch.courier!==o.courier||e.dispatch.trackingNumber!==o.trackingNumber)return skip('tracking_unverified');
  values.push(o.courier,o.trackingNumber);
 }

 if(!t||!mapping||t.stage!==n.stage||t.status!=='APPROVED'||t.category!=='UTILITY'||!compatibleOrderStageName(n.stage,t.name)||t.language!=='en'||t.bodyOnlyPositional!==true||t.exactBody!==spec.body||t.bodySlots!==values.length||t.bodySlots!==spec.examples.length||!/^[0-9]{5,32}$/.test(t.templateId)||!/^[a-z0-9_]{1,128}$/.test(t.name)||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(t.language)||!hex(t.componentDigest)||t.componentDigest!==orderLifecycleComponentDigest(t.templateId,t.name,t.language,t.category,t.exactBody)||t.reviewedDigest!==t.componentDigest||mapping.templateId!==t.templateId||mapping.name!==t.name||mapping.language!==t.language||mapping.componentDigest!==t.componentDigest||!nowValid(mapping.verifiedAtMs)||mapping.verifiedAtMs>e.nowMs||e.nowMs-mapping.verifiedAtMs>300000)return skip('template_unverified');
 return {eligible:true as const,key:n.key,values,record:{schema:1,state:'prepared_for_review',orderId:n.orderId,stage:n.stage,expectedStatus:n.expectedStatus,customerId:n.customerId,recipientHash:hash(n.recipient),paymentIdHash:hash(n.paymentId),configVersion:c.version,epoch:f.epoch,enrollmentRevision:g.revision,templateId:t.templateId,templateName:t.name,language:t.language,componentDigest:t.componentDigest,parameterDigest:digest(values),createdAtMs:e.nowMs}};
}
/** A transaction-scoped outbox port. The caller must read every proof and
 * existing lock within one transaction. No public caller/trigger is registered.
 * The release switch precedes reads; no provider can be invoked by this API. */
export interface OrderStageTransactionPort {
 readEvidence(n:Transition):Promise<Evidence>;
 exists(key:string):Promise<boolean>;
 create(key:string,record:Row):void;
}
export async function prepareOrderStageOutbox(n:Transition|null,tx:OrderStageTransactionPort){
 if(!WHATSAPP_ORDER_STATUS_RELEASE_ENABLED)return {queued:false,reason:'release_disabled'};
 if(!n)return {queued:false,reason:'no_transition'};
 const [e,exists]=await Promise.all([tx.readEvidence(n),tx.exists(n.key)]);
 if(exists)return {queued:false,reason:'duplicate'};
 const result=rehearseOrderStage(n,e);
 if(!result.eligible)return {queued:false,reason:result.reason};
 tx.create(result.key,result.record);
 return {queued:true,reason:'prepared_for_review'};
}
