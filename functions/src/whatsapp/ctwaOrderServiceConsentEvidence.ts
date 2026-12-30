import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {type Gate,type State,type SignedInbound,validAddress,sameOffer} from './ctwaPrepaidConversationPlan.js';
import {type PrepaidReadinessCheck} from './ctwaConfiguration.js';
import {CTWA_ORDER_SERVICE_CONSENT_RELEASE_ENABLED,CTWA_ORDER_CONSENT_COPY,CTWA_ORDER_CONSENT_BUTTONS,rehearseOptionalCtwaConsentPrompt,rehearseCtwaConsentChoice,type CtwaConsentPrompt} from './ctwaOrderServiceConsentPlan.js';
import {ORDER_ONLY_PERMISSION_TEXT,ORDER_ENROLLMENT_RUNTIME_ENABLED} from './orderEnrollmentChallengePlan.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {validStorePreference,parseStoreChoices,preferenceMobileHash,STORE_COMMUNICATION_COLLECTION} from '../customerStore/communicationPreferenceModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex'),digest=(x:unknown)=>hash(JSON.stringify(x));
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const numeric=(s:unknown):s is string=>typeof s==='string'&&/^[1-9]\d{0,31}$/.test(s);
const mobile=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v)?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const ms=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const rev=(s:DocumentSnapshot)=>s.updateTime?s.updateTime.seconds+':'+s.updateTime.nanoseconds:'none';
const int=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const aliases=(n:string)=>[n,'0'+n,'91'+n,'+91'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const stopped=(v:unknown)=>typeof v==='string'&&['stop','unsubscribe','stop messages','stop all','stop orders','stop order updates','stop invoices'].includes(v.trim().toLowerCase());
const hold=(reason:string)=>({kind:'held' as const,reason});
const skip=(reason:string)=>({kind:'skip_optional_consent' as const,reason});
const enrollmentPath='whatsappOrderServiceRuntime/enrollment',ctwaPath='whatsappWorkflowRuntime/adInquiryEvidence';
const promptPath='whatsappOrderServiceCtwaPrompts/',decisionPath='whatsappOrderServiceCtwaDecisions/';
/** Disconnected prospective branch. Current #669 ad runtime is untouched.
 * No sender, no registered callback, no order mutation or payment provider.
 * All reads must be from an existing trusted signed CTWA transaction. */
async function readContext(db:Firestore,tx:Transaction,convId:string,now:number,readiness:PrepaidReadinessCheck){
 if(!hex(convId)||!int(now))return null;
 const [s,c,rawGate,enrollment,adStop,invoiceStop,serviceStop]=await Promise.all([tx.get(db.doc('whatsappAdOrderStates/'+convId)),tx.get(db.doc('whatsappConversations/'+convId)),tx.get(db.doc(ctwaPath)),tx.get(db.doc(enrollmentPath)),tx.get(db.doc('whatsappAdStops/'+convId)),tx.get(db.doc('whatsappInvoiceStops/'+convId)),tx.get(db.doc('whatsappOrderServiceStops/'+convId))]);
 const d=s.data(),state=d as State|undefined,g=rawGate.data(),e=enrollment.data(),cv=c.data(),enabledAtMs=ms(g?.enabledAt);
 if(!state||state.stage!=='quote_pending'||!id(state.customerId)||!id(state.leadId)||!hex(state.identityConfirmedMessageId)||typeof state.waId!=='string'||!/^91[6-9]\d{9}$/.test(state.waId)||state.conversationId!==convId||state.customerId!=='online_'+state.waId.slice(2)||!validAddress(state.address)||ms(d?.identityAdoptedAt)===null||ms(d?.identityAdoptedAt)!>now||!g||g.enabled!==true||g.prepaidEnabled!==true||g.prepaidProviderReady!==true||g.quoteRuntimeReviewed!==true||g.dispatchReviewed!==true||g.paymentMode!=='razorpay_link'||g.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||g.phoneNumberId!==state.phoneNumberId||!numeric(g.phoneNumberId)||!id(g.enabledBy)||!Array.isArray(g.adIds)||g.adIds.length!==1||!numeric(g.adIds[0])||enabledAtMs===null||enabledAtMs>now||g.version!==state.gateVersion||g.providerBindingHash!==state.providerBindingHash||!sameOffer(g.offer,state.offer)||g.product?.productId!==state.product?.productId||g.product?.sku!==state.product?.sku||g.product?.quantity!==1||!e||e.schema!==1||e.intakeEnabled!==true||e.ctwaIntakeEnabled!==true||e.accountId!==g.accountId||e.phoneNumberId!==g.phoneNumberId||!int(e.version)||!int(e.enabledAtMs)||e.enabledAtMs>now||!cv||cv.phoneNumberId!==state.phoneNumberId||cv.waId!==state.waId||cv.ctwaTracked!==true)return null;
 const actor=(await tx.get(db.doc('users/'+g.enabledBy))).data();if(actor?.status!=='active'||!['owner','super_admin'].includes(actor.role))return null;
 const provider=await readiness(tx,{accountId:g.accountId,phoneNumberId:g.phoneNumberId,productId:state.product.productId,sku:state.product.sku,adId:g.adIds[0]});
 if(!provider.ready||provider.versionHash!==g.providerBindingHash||!sameOffer(provider.offer,g.offer)||provider.product.productId!==state.product.productId||provider.product.sku!==state.product.sku||provider.product.label!==state.product.label||provider.product.quantity!==1)return null;
 const gate:Gate={paymentMode:'razorpay_link',providerBindingHash:g.providerBindingHash,offer:g.offer,enabled:true,version:g.version,accountId:g.accountId,phoneNumberId:g.phoneNumberId,enabledAtMs,adIds:g.adIds,exactPrefill:g.exactPrefill,product:g.product,copyReviewed:g.copyReviewed===true,productVerified:g.productVerified===true,prepaidProviderReady:true};
 return {state,gate,enrollmentVersion:Number(e.version),conversation:c,cv,orderStopped:adStop.exists||invoiceStop.exists,serviceStopped:serviceStop.exists,serviceStop};
}
type Context=NonNullable<Awaited<ReturnType<typeof readContext>>>;
async function readNewIdentity(db:Firestore,tx:Transaction,x:Context){
 const s=x.state,customerId=s.customerId!,leadId=s.leadId,convId=s.conversationId,n=s.waId.slice(2),eventId=s.identityConfirmedMessageId!;
 const [cust,lead,link,receipt,audit,identityEvidence,identityMessage,credential,credentials,directory,otherLeads,epoch,grant,claim,preference]=await Promise.all([
  tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('leads/'+leadId)),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(n))),tx.get(db.doc('whatsappAdCustomerAdoptionReceipts/'+eventId)),tx.get(db.doc('customerMasterAudit/ctwa_'+eventId)),tx.get(db.doc('whatsappAdInboundEvidence/'+eventId)),tx.get(x.conversation.ref.collection('messages').doc(eventId)),tx.get(db.doc('customerStoreCredentials/'+customerId)),tx.get(db.collection('customerStoreCredentials').where('mobile','==',n).limit(2)),tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile').limit(5001)),tx.get(db.collection('leads').where('customerId','==',customerId).limit(2)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+customerId)),tx.get(db.doc('whatsappOrderServiceEnrollments/'+customerId)),tx.get(db.doc('whatsappOrderServiceRecipientClaims/'+convId)),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+customerId))
 ]);
 const leadQueries=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(field=>tx.get(db.collection('leads').where(field,'in',aliases(n)).limit(2))));
 const leads=new Set(leadQueries.flatMap(q=>q.docs.map(d=>d.id))),matches=directory.docs.filter(d=>['mobile','mobileNormalized','alternateMobile'].some(f=>mobile(d.data()[f])===n));
 const cp=cust.data(),lp=lead.data(),a=audit.data(),r=receipt.data(),ie=identityEvidence.data(),im=identityMessage.data(),pref=preference.data();
 const fingerprint=digest([convId,eventId,s.revision-1,leadId,n,s.address!.name]);
 const valid=cp?.status==='active'&&cp.type==='retail'&&mobile(cp.mobile)===n&&cp.mobileNormalized===n&&cp.acquisitionSource==='whatsapp_ctwa_confirmed'&&lp?.customerId===customerId&&lp.whatsappConversationId===convId&&mobile(lp.mobile)===n&&link.data()?.leadId===leadId&&r?.created===true&&r.customerId===customerId&&r.leadId===leadId&&r.fingerprint===fingerprint&&a?.action==='ctwaConfirmedCustomer'&&a.customerId===customerId&&a.leadId===leadId&&a.conversationId===convId&&a.messageId===eventId&&ie?.schemaVersion===1&&ie.source==='signed_whatsapp_webhook'&&ie.kind==='order_button'&&ie.buttonId==='ww_confirm_identity'&&ie.messageId===eventId&&ie.conversationId===convId&&ie.waIdHash===hash(s.waId)&&ie.accountId===s.accountId&&ie.phoneNumberId===s.phoneNumberId&&ie.gateVersion===s.gateVersion&&ie.providerBindingHash===s.providerBindingHash&&ie.eventAtMs===s.identityConfirmedAtMs&&im?.adInquiryEvidenceId===eventId&&im.direction==='inbound'&&im.type==='interactive'&&im.content?.replyId==='ww_confirm_identity'&&im.waId===s.waId&&im.phoneNumberId===s.phoneNumberId&&ms(im.messageAt)===s.identityConfirmedAtMs&&typeof im.wamid==='string'&&hash(s.phoneNumberId+':'+im.wamid)===eventId&&directory.size<=5000&&matches.length===1&&matches[0].id===customerId&&leads.size===1&&leads.has(leadId)&&otherLeads.size===1&&otherLeads.docs[0].id===leadId&&!credential.exists&&credentials.empty&&!epoch.exists&&!grant.exists&&!claim.exists&&(!preference.exists||validStorePreference(pref,customerId)&&pref?.mobileHash===preferenceMobileHash(n)&&parseStoreChoices(pref.choices)?.whatsappService===true);
 const historical=await tx.get(x.conversation.ref.collection('messages').where('direction','==','inbound').limit(1001));
 const noStop=!(x.orderStopped||x.serviceStopped||historical.size>1000||historical.docs.some(d=>d.data().type==='text'&&stopped(d.data().content?.text)));
 return {valid:!!valid,noStop,cust,lead,epoch,grant,claim,identity:{customerId,leadId,adoptionReceiptId:eventId,adoptionFingerprint:fingerprint,createdNew:true as const,uniqueIdentity:true as const,noCredential:true as const,noExistingGrant:true as const,noStop:true as const,customerRevision:rev(cust),leadRevision:rev(lead),epochRevision:'none' as const}};
}
export async function reviewOptionalCtwaConsentPrompt(db:Firestore,tx:Transaction,conversationId:string,now:number,readiness:PrepaidReadinessCheck){
 const x=await readContext(db,tx,conversationId,now,readiness);if(!x||x.orderStopped)return skip('existing_checkout_context_unavailable');
 const i=await readNewIdentity(db,tx,x);
 if(!i.valid||!i.noStop)return skip('optional_consent_not_available');
 const plan=rehearseOptionalCtwaConsentPrompt(x.state,{gate:x.gate,enrollmentVersion:x.enrollmentVersion,identity:i.identity,currentInboundId:x.cv.ctwaLatestInboundId,currentInboundMs:ms(x.cv.lastInboundAt)??0},now);
 if(plan.kind!=='optional_consent_prompt')return plan;
 const [prior,decision]=await Promise.all([tx.get(db.doc(promptPath+plan.prompt.promptId)),tx.get(db.doc(decisionPath+plan.prompt.promptId))]);
 if(prior.exists||decision.exists)return skip('optional_consent_already_offered');
 return plan;
}
export async function reviewReleasedCtwaConsentPrompt(db:Firestore,tx:Transaction,conversationId:string,now:number,readiness:PrepaidReadinessCheck){
 if(!CTWA_ORDER_SERVICE_CONSENT_RELEASE_ENABLED||!ORDER_ENROLLMENT_RUNTIME_ENABLED)return skip('release_disabled');
 return reviewOptionalCtwaConsentPrompt(db,tx,conversationId,now,readiness);
}
/** Internal synthetic rehearsal of signed contextual Yes/No. A future integrated
 * caller must consume decision and continue the existing quote plan atomically.
 * This method intentionally does NOT write CTWA state, order, quote or payment. */
export async function inspectOptionalCtwaConsentChoice(db:Firestore,tx:Transaction,conversationId:string,messageId:string,now:number,readiness:PrepaidReadinessCheck){
 if(!hex(messageId))return hold('invalid_event');
 const x=await readContext(db,tx,conversationId,now,readiness);if(!x)return hold('existing_checkout_context_unavailable');
 const s=x.state,promptId=digest(['wa-order-service-ctwa-prompt-v1',conversationId,s.customerId,s.identityConfirmedMessageId]);
 const [p,prior,event,msg]=await Promise.all([tx.get(db.doc(promptPath+promptId)),tx.get(db.doc(decisionPath+promptId)),tx.get(db.doc('whatsappAdInboundEvidence/'+messageId)),tx.get(x.conversation.ref.collection('messages').doc(messageId))]);
 const prompt=p.data() as CtwaConsentPrompt|undefined,ev=event.data(),m=msg.data();
 if(prior.exists||!prompt||prompt.enrollmentVersion!==x.enrollmentVersion||!ev||ev.source!=='signed_whatsapp_webhook'||ev.schemaVersion!==1||ev.kind!=='order_button'||ev.messageId!==messageId||ev.conversationId!==conversationId||ev.accountId!==s.accountId||ev.phoneNumberId!==s.phoneNumberId||ev.waIdHash!==hash(s.waId)||ev.gateVersion!==s.gateVersion||ev.providerBindingHash!==s.providerBindingHash||ev.paymentMode!=='razorpay_link'||ev.storedOutboundContext!==true||typeof ev.contextWamid!=='string'||ev.contextMessageId!==hash(s.phoneNumberId+':'+ev.contextWamid)||!m||m.adInquiryEvidenceId!==messageId||m.direction!=='inbound'||m.type!=='interactive'||m.content?.replyId!==ev.buttonId||m.waId!==s.waId||m.phoneNumberId!==s.phoneNumberId||ms(m.messageAt)!==ev.eventAtMs||typeof m.wamid!=='string'||hash(s.phoneNumberId+':'+m.wamid)!==messageId)return hold('unverified_context');
 const outbound=(await tx.get(x.conversation.ref.collection('messages').doc(ev.contextMessageId))).data();
 if(!outbound||outbound.direction!=='outbound'||outbound.wamid!==ev.contextWamid||outbound.waId!==s.waId||outbound.phoneNumberId!==s.phoneNumberId||!['sent','delivered','read'].includes(outbound.status)||outbound.orderServiceConsentPromptId!==promptId||outbound.adOrderStage!=='order_service_consent'||outbound.adOrderReplyHash!==prompt.promptDigest||outbound.content?.text!==CTWA_ORDER_CONSENT_COPY)return hold('unverified_context');
 const i=await readNewIdentity(db,tx,x);
 const input:SignedInbound={signed:true,accountId:s.accountId,phoneNumberId:s.phoneNumberId,waId:s.waId,wamid:m.wamid,messageId,conversationId,atMs:ev.eventAtMs,type:'button',buttonId:ev.buttonId,contextWamid:ev.contextWamid};
 const plan=rehearseCtwaConsentChoice(s,prompt,input,{latestInboundId:x.cv.ctwaLatestInboundId,latestInboundMs:ms(x.cv.lastInboundAt)??0,outbound:{wamid:outbound.wamid,promptId,promptDigest:outbound.adOrderReplyHash,accepted:true,recipientHash:hash(s.waId),phoneNumberId:s.phoneNumberId,messageAtMs:ms(outbound.messageAt)??0},seenDecision:false,orderStopped:x.orderStopped,serviceStopped:x.serviceStopped||!i.noStop,identityStillExact:i.valid&&i.identity.customerRevision===prompt.customerRevision&&i.identity.leadRevision===prompt.leadRevision&&i.identity.adoptionFingerprint===prompt.adoptionFingerprint},now);
 if(plan.kind!=='continue_checkout')return plan;
 const d=plan.decision,consentId=digest(['wa-order-service-ctwa-grant-v1',d.promptId,d.messageId,d.customerId,d.recipientHash,d.outboundContextHash,d.promptDigest]),receipt=await tx.get(db.doc('whatsappOrderServiceConsentEvidence/'+consentId));
 if(receipt.exists)return hold('decision_receipt_conflict');
 return {...plan,prompt:p,decisionRef:prior,receipt,epoch:i.epoch,grant:i.grant,claim:i.claim,consentId};
}
type Choice=Extract<Awaited<ReturnType<typeof inspectOptionalCtwaConsentChoice>>,{kind:'continue_checkout'}>;
export function writeRehearsedCtwaConsentChoice(tx:Transaction,p:Choice){
 const stamp=FieldValue.serverTimestamp(),d=p.decision;
 tx.create(p.decisionRef.ref,{schema:1,...d,state:p.consent,continuationRevision:p.nextState.revision,createdAt:stamp});
 if(p.consent!=='grant_candidate')return {consent:p.consent,nextState:p.nextState};
 if(p.epoch.exists||p.grant.exists||p.claim.exists||p.receipt.exists)throw Error('Exact new customer consent changed');
 const common={schema:1,scope:'whatsapp_order_service',customerId:d.customerId,recipientHash:d.recipientHash,accountId:d.accountId,phoneNumberId:d.phoneNumberId,epoch:1,grantedAtMs:d.grantedAtMs};
 tx.create(p.receipt.ref,{...common,...d,source:'signed_ctwa_contextual_order_service_button',wording:ORDER_ONLY_PERMISSION_TEXT,createdAt:stamp});
 tx.create(p.epoch.ref,{schema:1,customerId:d.customerId,epoch:1,status:'active',updatedAt:stamp});
 tx.create(p.grant.ref,{...common,state:'granted',revision:1,consentEvidenceDigest:p.consentId,identityMode:'ctwa_crm_only',updatedAt:stamp});
 tx.create(p.claim.ref,{...common,revision:1,consentEvidenceDigest:p.consentId,updatedAt:stamp});
 return {consent:'grant_candidate' as const,nextState:p.nextState};
}
export async function inspectReleasedCtwaConsentChoice(db:Firestore,tx:Transaction,conversationId:string,messageId:string,now:number,readiness:PrepaidReadinessCheck){
 if(!CTWA_ORDER_SERVICE_CONSENT_RELEASE_ENABLED||!ORDER_ENROLLMENT_RUNTIME_ENABLED)return hold('release_disabled');
 return inspectOptionalCtwaConsentChoice(db,tx,conversationId,messageId,now,readiness);
}
