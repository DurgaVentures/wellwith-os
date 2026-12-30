import {readAutomationControl,automationRevisionAllowed} from './conversationAutomationControl.js';
import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import type {PrepaidReadinessCheck} from './ctwaConfiguration.js';
import {validAddress,sameOffer,PROPOSED_PREFILL,type State} from './ctwaPrepaidConversationPlan.js';
/** Disconnected adoption helper. Only a future trusted server transaction may invoke it.
 * Requires persisted signed contextual identity confirmation and exact CRM binding.
 * Never creates PIN/credentials/customer Auth, consent, order, payment or sale. */
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[^\s/]{1,506}$/.test(v);
const mobile=(v:unknown)=>typeof v==='string'?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const owner=(d:FirebaseFirestore.DocumentData|undefined)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
const hold=(reason:string)=>({state:'review_required' as const,reason});
export async function adoptConfirmedCtwaCustomer(db:Firestore,conversationId:string,expectedRevision:number,clock:()=>number=Date.now,readiness?:PrepaidReadinessCheck){
 if(!readiness||!hex(conversationId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1)return hold('invalid_state');
 const stateRef=db.doc('whatsappAdOrderStates/'+conversationId),gateRef=db.doc('whatsappWorkflowRuntime/adInquiryEvidence'),convRef=db.doc('whatsappConversations/'+conversationId);
 return db.runTransaction(async tx=>{
  const now=clock();
  const [saved,gate,conv,stop,ctwaStop]=await Promise.all([tx.get(stateRef),tx.get(gateRef),tx.get(convRef),tx.get(db.doc('whatsappInvoiceStops/'+conversationId)),tx.get(db.doc('whatsappAdStops/'+conversationId))]);
  const s=saved.data() as State|undefined,g=gate.data(),c=conv.data();
  if(!s||s.paymentMode!=='razorpay_link'||s.stage!=='identity_confirmed'||s.revision!==expectedRevision||!g||g.enabled!==true||g.paymentMode!=='razorpay_link'||g.prepaidEnabled!==true||g.prepaidProviderReady!==true||g.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||g.exactPrefill!==PROPOSED_PREFILL||g.version!==s.gateVersion||g.providerBindingHash!==s.providerBindingHash||!sameOffer(g.offer,s.offer)||!id(g.enabledBy)||!(g.enabledAt instanceof Timestamp)||g.phoneNumberId!==s.phoneNumberId||!Number.isSafeInteger(now)||!Number.isSafeInteger(s.identityConfirmedAtMs)||!s.identityConfirmedAtMs||s.identityConfirmedAtMs<g.enabledAt.toMillis()||now<s.identityConfirmedAtMs||now-s.identityConfirmedAtMs>=86400000||stop.exists||ctwaStop.exists||!validAddress(s.address)||!(c?.lastInboundAt instanceof Timestamp)||c.lastInboundAt.toMillis()!==s.identityConfirmedAtMs||g.product?.productId!==s.product?.productId||g.product?.sku!==s.product?.sku||s.accountId!==g.accountId||c?.ctwaLatestInboundId!==s.identityConfirmedMessageId||s.waId!==c?.waId||s.phoneNumberId!==c?.phoneNumberId||!/^91[6-9]\d{9}$/.test(s.waId)||hash(s.phoneNumberId+':'+s.waId)!==conversationId||s.conversationId!==conversationId||!id(s.leadId)||!hex(s.identityConfirmedMessageId)||s.lastInboundId!==s.identityConfirmedMessageId||s.lastInboundMs!==s.identityConfirmedAtMs||!wamid(s.identityConfirmationContextWamid)||!hex(s.identityConfirmationReplyHash))return hold('unverified_identity_confirmation');
  if(!Array.isArray(g.adIds)||g.adIds.length!==1||typeof g.adIds[0]!=='string'||! /^[1-9]\d{0,31}$/.test(g.adIds[0]))return hold('provider_not_ready');
   const provider=await readiness(tx,{accountId:g.accountId,phoneNumberId:s.phoneNumberId,productId:s.product.productId,sku:s.product.sku,adId:g.adIds[0]});
  if(!provider.ready||provider.versionHash!==g.providerBindingHash||provider.product.productId!==s.product.productId||provider.product.sku!==s.product.sku||provider.product.quantity!==1||!sameOffer(provider.offer,s.offer))return hold('provider_not_ready');
  const eventId=s.identityConfirmedMessageId,contextId=hash(s.phoneNumberId+':'+s.identityConfirmationContextWamid),number=s.waId.slice(2),orders=db.collection('whatsappAdCustomerAdoptionReceipts'),receipt=orders.doc(eventId);
  const customers=db.collection('customers'),canonical=customers.doc('online_'+number),alternateCanonical=customers.doc('mobile_'+number),credentials=db.collection('customerStoreCredentials');
  const [prior,actor,evidence,inbound,outbound,lead,link,one,two,all,credentialQuery,credOnline,credMobile,fenceOnline,fenceMobile]=await Promise.all([
   tx.get(receipt),tx.get(db.doc('users/'+g.enabledBy)),tx.get(db.doc('whatsappAdInboundEvidence/'+eventId)),tx.get(convRef.collection('messages').doc(eventId)),tx.get(convRef.collection('messages').doc(contextId)),tx.get(db.doc('leads/'+s.leadId)),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(number))),tx.get(canonical),tx.get(alternateCanonical),tx.get(customers.select('mobile','mobileNormalized','alternateMobile').limit(5001)),tx.get(credentials.where('mobile','==',number).limit(2)),tx.get(credentials.doc(canonical.id)),tx.get(credentials.doc(alternateCanonical.id)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+canonical.id)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+alternateCanonical.id))
  ]);
  const e=evidence.data(),m=inbound.data(),o=outbound.data(),l=lead.data();
  if(m?.automationSuppressed===true||!automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),m?.automationControlRevision,s.lastInboundMs))return hold('conversation_automation_paused');
  if(!owner(actor.data())||!e||e.kind!=='order_button'||e.source!=='signed_whatsapp_webhook'||e.schemaVersion!==1||e.paymentMode!==g.paymentMode||e.providerBindingHash!==g.providerBindingHash||e.gateVersion!==g.version||e.accountId!==g.accountId||e.phoneNumberId!==s.phoneNumberId||e.waIdHash!==hash(s.waId)||e.messageId!==eventId||e.conversationId!==conversationId||e.buttonId!=='ww_confirm_identity'||e.contextMessageId!==contextId||e.storedOutboundContext!==true||e.eventAtMs!==s.identityConfirmedAtMs||!m||m.adInquiryEvidenceId!==eventId||m.direction!=='inbound'||m.type!=='interactive'||m.content?.replyId!=='ww_confirm_identity'||m.waId!==s.waId||m.phoneNumberId!==s.phoneNumberId||!wamid(m.wamid)||hash(s.phoneNumberId+':'+m.wamid)!==eventId||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==s.identityConfirmedAtMs||!o||o.direction!=='outbound'||o.wamid!==s.identityConfirmationContextWamid||o.phoneNumberId!==s.phoneNumberId||o.waId!==s.waId||!['sent','delivered','read'].includes(o.status)||o.adOrderReplyHash!==s.identityConfirmationReplyHash||o.adOrderStage!=='identity_review'||!l||l.whatsappConversationId!==conversationId||link.get('leadId')!==s.leadId||![mobile(l.mobile),mobile(l.alternateMobile)].includes(number))return hold('identity_evidence_mismatch');
  if(all.size>5000)return hold('identity_directory_requires_index');
  const matches=all.docs.filter(d=>[d.get('mobile'),d.get('mobileNormalized'),d.get('alternateMobile')].some(v=>mobile(v)===number));
  if(matches.length>1||credentialQuery.size>1)return hold('ambiguous_customer_identity');
  const match=matches[0];
  if(one.exists&&match?.id!==one.id||two.exists&&match?.id!==two.id)return hold('canonical_identity_conflict');
  const existingCustomer=match?await tx.get(match.ref):null,current=existingCustomer?.data();
  const customerId=existingCustomer?.id??canonical.id;
  // #659 enrollment fence is not an order-update grant here. A residual fence
  // with no matching canonical customer indicates old identity; never recreate it.
  if(fenceOnline.exists&&customerId!==canonical.id||fenceMobile.exists&&customerId!==alternateCanonical.id||!existingCustomer&&(fenceOnline.exists||fenceMobile.exists))return hold('residual_enrollment_identity_review');
  if(existingCustomer&&(!current||current.status!=='active'||mobile(current.mobile)!==number||current.mobileNormalized&&mobile(current.mobileNormalized)!==number||typeof current.name!=='string'||!current.name.trim()))return hold('existing_customer_requires_review');
  const credentialIds=new Set([...credentialQuery.docs.map(d=>d.id),...(credOnline.exists?[credOnline.id]:[]),...(credMobile.exists?[credMobile.id]:[])]);
  if([...credentialIds].some(x=>x!==customerId)||!existingCustomer&&credentialIds.size||[...credentialQuery.docs,...(credOnline.exists?[credOnline]:[]),...(credMobile.exists?[credMobile]:[])].some(d=>mobile(d.get('mobile'))!==number||d.get('customerId')!==customerId))return hold('credential_identity_conflict');
  if(l.customerId&&l.customerId!==customerId||s.customerId&&s.customerId!==customerId)return hold('crm_customer_identity_conflict');
  const fingerprint=hash(JSON.stringify([conversationId,eventId,s.revision,s.leadId,number,s.address.name]));
  if(prior.exists){
   if(prior.get('fingerprint')!==fingerprint||prior.get('customerId')!==customerId||!existingCustomer||s.customerId!==customerId||l.customerId!==customerId)return hold('adoption_receipt_conflict');
   return {state:'verified' as const,customerId,leadId:s.leadId,replayed:true,created:prior.get('created')===true};
  }
  const stamp=FieldValue.serverTimestamp();
  if(!existingCustomer){
   // Same deterministic doc as web registration; no login credential or implicit opt-in.
   tx.create(canonical,{name:s.address.name,mobile:number,mobileNormalized:number,type:'retail',email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'',stateCode:'',pincode:'',notes:'',alternateMobile:'',status:'active',acquisitionChannel:'online',crmSegmentChannel:'online',acquisitionSource:'whatsapp_ctwa_confirmed',lastPurchaseChannel:'',totalOrders:0,createdAt:stamp,createdBy:g.enabledBy,updatedAt:stamp,updatedBy:g.enabledBy});
   tx.create(db.collection('customerMasterAudit').doc('ctwa_'+eventId),{customerId,action:'ctwaConfirmedCustomer',conversationId,messageId:eventId,leadId:s.leadId,createdAt:stamp,createdBy:g.enabledBy});
  }
  if(l.customerId!==customerId)tx.update(lead.ref,{customerId,updatedAt:stamp,updatedBy:g.enabledBy});
  tx.update(stateRef,{customerId,identityAdoptedAt:stamp});
  tx.create(receipt,{customerId,leadId:s.leadId,fingerprint,created:!existingCustomer,createdAt:stamp});
  return {state:'verified' as const,customerId,leadId:s.leadId,replayed:false,created:!existingCustomer};
 });
}
