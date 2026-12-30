import {createHash} from 'node:crypto';
import {type State,type Gate,type SignedInbound,validAddress,sameOffer,PROPOSED_PREFILL} from './ctwaPrepaidConversationPlan.js';
import {ORDER_ONLY_PERMISSION_TEXT,ORDER_ENROLLMENT_RUNTIME_ENABLED} from './orderEnrollmentChallengePlan.js';
/** Separate future optional step. Hard OFF, no registered caller/sender,
 * no changes to the live CTWA conversation plan or payment link runtime. */
export const CTWA_ORDER_SERVICE_CONSENT_RELEASE_ENABLED=false;
export const CTWA_ORDER_CONSENT_BUTTONS={yes:'ww_order_updates_yes',no:'ww_order_updates_no'} as const;
export const CTWA_ORDER_CONSENT_COPY='Optional WhatsApp order updates:\n'+ORDER_ONLY_PERMISSION_TEXT+'\nNo marketing. Reply STOP anytime. Either choice continues your order.';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex'),digest=(v:unknown)=>hash(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[^\s/]{1,506}$/.test(v);
const sameProduct=(a:State['product'],b:Gate['product'])=>!!a&&!!b&&a.productId===b.productId&&a.sku===b.sku&&a.label===b.label&&a.quantity===b.quantity&&a.quantity===1;
export function ctwaConsentStateDigest(s:State){
 if(!validAddress(s.address))return '';
 return digest(['ctwa-order-service-state-v1',s.conversationId,s.accountId,s.phoneNumberId,s.waId,s.customerId,s.leadId,s.revision,s.gateVersion,s.providerBindingHash,s.offer,s.product,s.lastInboundId,s.lastInboundMs,s.identityConfirmedMessageId,s.identityConfirmedAtMs,s.address]);
}
type IdentityProof={customerId:string;leadId:string;adoptionReceiptId:string;adoptionFingerprint:string;createdNew:true;uniqueIdentity:true;noCredential:true;noExistingGrant:true;noStop:true;customerRevision:string;leadRevision:string;epochRevision:'none'};
type ScopeProof={gate:Gate;enrollmentVersion:number;identity:IdentityProof;currentInboundId:string;currentInboundMs:number};
export type CtwaConsentPrompt={schema:1;scope:'whatsapp_order_service';promptId:string;state:'prepared'|'accepted';accountId:string;phoneNumberId:string;conversationId:string;customerId:string;leadId:string;recipientHash:string;adoptionReceiptId:string;adoptionFingerprint:string;customerRevision:string;leadRevision:string;epochRevision:'none';stateRevision:number;stateDigest:string;providerBindingHash:string;gateVersion:number;enrollmentVersion:number;promptDigest:string;offeredAtMs:number;expiresAtMs:number;acceptedWamidHash?:string;acceptedAtMs?:number};
const skip=(reason:string)=>({kind:'skip_optional_consent' as const,reason});
const hold=(reason:string)=>({kind:'held' as const,reason});
function stateScope(s:State,p:ScopeProof,now:number){const g=p.gate,i=p.identity;
 return int(now)&&s.stage==='quote_pending'&&s.paymentMode==='razorpay_link'&&g.paymentMode===s.paymentMode&&g.enabled&&g.exactPrefill===PROPOSED_PREFILL&&g.copyReviewed&&g.productVerified&&g.prepaidProviderReady&&hex(g.providerBindingHash)&&g.providerBindingHash===s.providerBindingHash&&sameOffer(g.offer,s.offer)&&g.version===s.gateVersion&&numeric(g.accountId)&&numeric(g.phoneNumberId)&&Array.isArray(g.adIds)&&g.adIds.length===1&&numeric(g.adIds[0])&&s.accountId===g.accountId&&s.phoneNumberId===g.phoneNumberId&&wa(s.waId)&&hash(s.phoneNumberId+':'+s.waId)===s.conversationId&&hex(s.conversationId)&&id(s.customerId)&&id(s.leadId)&&sameProduct(s.product,g.product)&&validAddress(s.address)&&int(s.revision)&&s.revision>1&&hex(s.lastInboundId)&&int(s.lastInboundMs)&&s.lastInboundMs>=g.enabledAtMs&&s.lastInboundMs<=now&&now-s.lastInboundMs<86400000&&p.currentInboundId===s.lastInboundId&&p.currentInboundMs===s.lastInboundMs&&s.identityConfirmedMessageId===s.lastInboundId&&s.identityConfirmedAtMs===s.lastInboundMs&&s.pendingReplyHash===null&&!s.lastOutboundWamid&&int(p.enrollmentVersion)&&i.customerId===s.customerId&&i.leadId===s.leadId&&i.adoptionReceiptId===s.identityConfirmedMessageId&&i.adoptionFingerprint===digest([s.conversationId,i.adoptionReceiptId,s.revision-1,s.leadId,s.waId.slice(2),s.address.name])&&i.createdNew===true&&i.uniqueIdentity===true&&i.noCredential===true&&i.noExistingGrant===true&&i.noStop===true&&typeof i.customerRevision==='string'&&i.customerRevision!=='none'&&typeof i.leadRevision==='string'&&i.leadRevision!=='none'&&i.epochRevision==='none';
}
const ctwaConsentPayload=(to:string)=>({messaging_product:'whatsapp',recipient_type:'individual',to,type:'interactive',interactive:{type:'button',body:{text:CTWA_ORDER_CONSENT_COPY},action:{buttons:[{type:'reply',reply:{id:CTWA_ORDER_CONSENT_BUTTONS.yes,title:'Yes, order updates'}},{type:'reply',reply:{id:CTWA_ORDER_CONSENT_BUTTONS.no,title:'No thanks'}}]}}});
export const ctwaOrderServicePromptDigest=(promptId:string,stateDigest:string,recipient:string)=>digest([promptId,stateDigest,ctwaConsentPayload(recipient)]);
export function rehearseOptionalCtwaConsentPrompt(s:State,p:ScopeProof,now:number){
 if(!stateScope(s,p,now))return skip('optional_consent_identity_unavailable');
 const payload=ctwaConsentPayload(s.waId);
 const i=p.identity,promptId=digest(['wa-order-service-ctwa-prompt-v1',s.conversationId,s.customerId,i.adoptionReceiptId]),stateDigest=ctwaConsentStateDigest(s);
 const prompt:CtwaConsentPrompt={schema:1,scope:'whatsapp_order_service',promptId,state:'prepared',accountId:s.accountId,phoneNumberId:s.phoneNumberId,conversationId:s.conversationId,customerId:s.customerId!,leadId:s.leadId,recipientHash:hash(s.waId),adoptionReceiptId:i.adoptionReceiptId,adoptionFingerprint:i.adoptionFingerprint,customerRevision:i.customerRevision,leadRevision:i.leadRevision,epochRevision:'none',stateRevision:s.revision,stateDigest,providerBindingHash:s.providerBindingHash,gateVersion:s.gateVersion,enrollmentVersion:p.enrollmentVersion,promptDigest:ctwaOrderServicePromptDigest(promptId,stateDigest,s.waId),offeredAtMs:now,expiresAtMs:Math.min(now+600000,s.lastInboundMs+86400000-1)};
 return {kind:'optional_consent_prompt' as const,prompt,payload};
}
export function planReleasedCtwaConsentPrompt(s:State,p:ScopeProof,now:number){
 if(!CTWA_ORDER_SERVICE_CONSENT_RELEASE_ENABLED||!ORDER_ENROLLMENT_RUNTIME_ENABLED)return skip('release_disabled');
 return rehearseOptionalCtwaConsentPrompt(s,p,now);
}
/** No outbound provider call. A future worker must bind genuine accepted WAMID
 * and the exact payload digest in the same private receipt transaction. */
export function rehearseAcceptedCtwaConsentPrompt(p:CtwaConsentPrompt,receipt:{promptId:string;promptDigest:string;wamid:string;acceptedAtMs:number},now:number):CtwaConsentPrompt|null{
 if(p.state!=='prepared'||receipt.promptId!==p.promptId||receipt.promptDigest!==p.promptDigest||!wamid(receipt.wamid)||!int(receipt.acceptedAtMs)||receipt.acceptedAtMs<p.offeredAtMs||receipt.acceptedAtMs>now||now>=p.expiresAtMs)return null;
 return {...p,state:'accepted',acceptedWamidHash:hash(receipt.wamid),acceptedAtMs:receipt.acceptedAtMs};
}
type OutboundProof={wamid:string;promptId:string;promptDigest:string;accepted:true;recipientHash:string;phoneNumberId:string;messageAtMs:number};
type ChoiceProof={latestInboundId:string;latestInboundMs:number;outbound:OutboundProof;seenDecision:boolean;orderStopped:boolean;serviceStopped:boolean;identityStillExact:boolean};
export function rehearseCtwaConsentChoice(s:State,p:CtwaConsentPrompt,e:SignedInbound,proof:ChoiceProof,now:number){
 if(proof.seenDecision||proof.orderStopped)return hold('withdrawn_or_duplicate');
 const o=proof.outbound;
 if(p.schema!==1||p.scope!=='whatsapp_order_service'||p.promptId!==digest(['wa-order-service-ctwa-prompt-v1',s.conversationId,s.customerId,s.identityConfirmedMessageId])||p.promptDigest!==ctwaOrderServicePromptDigest(p.promptId,p.stateDigest,s.waId)||p.state!=='accepted'||p.accountId!==s.accountId||p.phoneNumberId!==s.phoneNumberId||p.adoptionReceiptId!==s.identityConfirmedMessageId||p.adoptionFingerprint!==digest([s.conversationId,s.identityConfirmedMessageId,s.revision-1,s.leadId,s.waId.slice(2),s.address?.name])||!hex(p.acceptedWamidHash)||!int(p.acceptedAtMs)||!int(now)||now>=p.expiresAtMs||ctwaConsentStateDigest(s)!==p.stateDigest||s.revision!==p.stateRevision||s.stage!=='quote_pending'||s.customerId!==p.customerId||s.leadId!==p.leadId||s.conversationId!==p.conversationId||s.gateVersion!==p.gateVersion||s.providerBindingHash!==p.providerBindingHash||e.signed!==true||e.type!=='button'||e.accountId!==p.accountId||e.phoneNumberId!==p.phoneNumberId||e.waId!==s.waId||hash(e.waId)!==p.recipientHash||e.conversationId!==p.conversationId||!wamid(e.wamid)||e.messageId!==hash(e.phoneNumberId+':'+e.wamid)||proof.latestInboundId!==e.messageId||proof.latestInboundMs!==e.atMs||!int(e.atMs)||e.atMs>now||e.atMs<Math.floor(p.acceptedAtMs/1000)*1000||e.atMs<s.lastInboundMs||e.atMs>=p.expiresAtMs||!wamid(e.contextWamid)||hash(e.contextWamid)!==p.acceptedWamidHash||!o||o.accepted!==true||o.wamid!==e.contextWamid||o.promptId!==p.promptId||o.promptDigest!==p.promptDigest||o.recipientHash!==p.recipientHash||o.phoneNumberId!==p.phoneNumberId||o.messageAtMs!==p.acceptedAtMs||![CTWA_ORDER_CONSENT_BUTTONS.yes,CTWA_ORDER_CONSENT_BUTTONS.no].includes(e.buttonId as any))return hold('unverified_context');
 const consent=e.buttonId===CTWA_ORDER_CONSENT_BUTTONS.no?'declined':proof.identityStillExact&&!proof.serviceStopped?'grant_candidate':'not_granted_review';
 // The exact quote-pending address/product/offer stays unchanged; future runtime
 // must invoke the existing authoritative quote review, never create or send payment here.
 const nextState:State={...s,revision:s.revision+1,lastInboundId:e.messageId,lastInboundMs:e.atMs};
 return {kind:'continue_checkout' as const,consent,nextState,decision:{promptId:p.promptId,customerId:p.customerId,leadId:p.leadId,conversationId:p.conversationId,recipientHash:p.recipientHash,accountId:p.accountId,phoneNumberId:p.phoneNumberId,adoptionReceiptId:p.adoptionReceiptId,adoptionFingerprint:p.adoptionFingerprint,messageId:e.messageId,outboundContextHash:hash(e.contextWamid),promptDigest:p.promptDigest,source:'signed_ctwa_contextual_order_service_button',buttonId:e.buttonId,grantedAtMs:e.atMs,epoch:1,gateVersion:p.gateVersion,providerBindingHash:p.providerBindingHash,enrollmentVersion:p.enrollmentVersion}};
}
