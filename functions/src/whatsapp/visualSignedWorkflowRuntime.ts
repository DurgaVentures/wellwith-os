/** Signed visual planning / reservation on the existing linear workflow
 * collections. Customer checkout availability is separate from explicit
 * line-scoped activation and preserves earlier owner-only proof fences. */
import {customerCheckoutIdleElapsed} from './automationWorkflowModel.js';
import {inspectOpenVisualPayment,inspectOpenVisualPaymentDetail,type OpenPaymentDetail} from './visualCheckoutOpenIntent.js';
import {CHECKOUT_QUOTE_KIND} from './automationCheckoutModel.js';
import {pinVisualCheckoutProduct,sameProductPricePin} from './visualCheckoutProductPrice.js';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {prepareVisualCheckoutReview,bindVisualCheckoutQuote} from './visualCheckoutReviewBinding.js';
import {visualCheckoutRuntimeAvailable} from './visualCheckoutRelease.js';
import {visualCheckoutCustomerRuntimeAvailable} from './visualCheckoutCustomerRelease.js';
import {CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationPath,exactCustomerCheckoutActivation,readCurrentCustomerCheckoutActivation} from './visualCheckoutCustomerExecution.js';
import {readVisualCheckoutIntakePrefix} from './visualCheckoutIntakePrefix.js';
import {executeVisualCrmNodesInTransaction} from './visualCrmLeadAdapter.js';
import {planSignedLeadFormFields,verifySignedLeadFormApplied,type LeadFormCapture} from './visualSignedLeadFormFields.js';
import type {SubmittedAddress} from './visualAddressForm.js';
import {adoptVisualCheckoutCustomerInTransaction} from './visualCheckoutCustomerAdoption.js';
import {visualCheckoutAdoptionId} from './visualCheckoutAdoptionReceipt.js';
import {inspectVisualCheckoutSignedContext,validVisualCheckoutConfirmation,readReusableVisualAddress,type ReusableVisualAddressPointer,type VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import {reserveVisualCheckoutInTransaction,rehearseVisualCheckoutPipeline,processVisualCheckoutContinuation} from './visualCheckoutIntent.js';
import {rehearseVisualFullCodConfirmation} from './visualFullCodConfirmation.js';
import {ADDRESS_FLOW_KIND,ADDRESS_FORM_PORT} from './automationAddressFormModel.js';
import {resolveAddressFormReply,type AddressFormWait,type AddressFlowAsset} from './visualAddressForm.js';
import {visualAddressRuntimeAvailable} from './visualAddressRelease.js';
import {createHash,randomBytes} from 'node:crypto';
import {getAuth} from 'firebase-admin/auth';
import {VISUAL_OWNER_PILOT_RELEASE_ENABLED} from './visualOwnerPilotRelease.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {readOwnerSignedChallengeCurrent,type OwnerSignedProof} from './ownerSignedChallenge.js';
import {visualOwnerProofDigest,visualOwnerRunPath} from './visualOwnerPilotModel.js';
import {getApps} from 'firebase-admin/app';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {readAutomationControl,automationEventAllowed,automationRevisionAllowed} from './conversationAutomationControl.js';
import {readVisualRuntimeManifest,VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {VISUAL_ADAPTER_MODE,buildVisualServicePayload,resolveVisualReply,visualJobId,type Identity,type SignedIngress,type WaitIdentity} from './visualSignedReplyAdapter.js';
import {matchVisualText,planVisualSegment} from './visualSignedSegmentPlan.js';
import {validSignature} from './whatsappWebhookSignature.js';
import {reviewedVisualAttempt,reviewedVisualBase,reviewedVisualWire,buildReviewedVisualStepPayload,visualPayloadDigest,VISUAL_CALLBACK_PREFIX,type SealedVisualAttempt,type SealedVisualMediaReservation} from './visualServiceReplyProvider.js';

import {readPinnedWorkflowVideo,workflowVideoDigest,workflowVideoRecordStillMatches,type VideoObjectReader,type WorkflowVideoBinding} from './visualWorkflowVideoAsset.js';
import {VISUAL_MEDIA_RUNTIME_ENABLED,VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED} from './visualRuntimeRelease.js';
export {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED} from './visualRuntimeRelease.js';
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Input=SignedIngress&{conversation:Row|undefined;claimedByOther:boolean};
type Plan={claimId:string;ownerTest?:true;customerCheckout?:true;crmIntake?:true;writes:Array<{path:string;data:Row;create:boolean;merge?:boolean}>};
const hash=(v:string)=>createHash('sha256').update(v).digest('hex'),digest=(v:unknown)=>hash(JSON.stringify(v));
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const scopeOk=(v:Scope)=>v?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(v.phoneNumberId);
const scopeKey=(s:Scope)=>digest(['automation-authoring-v1',s.accountId,s.phoneNumberId]);
const sessionPath=(c:string)=>'automationVisualWorkflowSessions/'+c,claimPath=(e:string)=>'automationVisualWorkflowClaims/'+e;
const attemptPath=(id:string)=>'automationVisualWorkflowAttempts/'+id;
const jobPath=(j:string)=>'whatsappLinearWorkflowOutbox/'+j,bindingPath=(line:string,w:string)=>'whatsappLinearWorkflowAccepted/'+hash(line+':'+w);
const conversationPath=(c:string)=>'whatsappConversations/'+c;
const stops=(c:string)=>['automationVisualWorkflowStops/','whatsappLinearWorkflowStops/','whatsappAdStops/','whatsappInvoiceStops/','whatsappOrderServiceStops/','whatsappPrivateGraphPilotStops/'].map(p=>p+c);
const stamp=()=>FieldValue.serverTimestamp(),DAY=86400000,FRESH=300000;
/** Only operational state and hashed run identity. No customer data or payload.
 * All updates share the transaction that owns the corresponding claim/attempt. */
const runPath=(w:string,r:string)=>'automationWorkflows/'+w+'/runs/'+r;
function runProjection(j:Row,state:string,reason:string|null,counts:{event?:boolean;attempt?:boolean;accepted?:boolean}={}){
 return {schema:1,scopeKey:scopeKey(j.scope),workflowId:j.workflowId,version:j.version,epoch:j.epoch,nodeId:j.nodeId,state,reason,updatedAt:stamp(),...(counts.event?{events:FieldValue.increment(1)}:{}),...(counts.attempt?{attempts:FieldValue.increment(1)}:{}),...(counts.accepted?{accepted:FieldValue.increment(1)}:{})};
}
function logTransition(db:Firestore,tx:Transaction,j:Row,state:string,reason:string|null,counts:{attempt?:boolean;accepted?:boolean}={}){
 if(!uuid(j.workflowId)||!hex(j.runId))return;tx.update(db.doc(runPath(j.workflowId,j.runId)),runProjection(j,state,reason,counts));
}
const stopText=(t:unknown)=>typeof t==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(t.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '));
function checkIngress(i:Input){
 return scopeOk(i.scope)&&i.accountId===i.scope.accountId&&i.phoneNumberId===i.scope.phoneNumberId&&wa(i.waId)&&wamid(i.wamid)&&i.messageId===hash(i.phoneNumberId+':'+i.wamid)&&i.conversationId===hash(i.phoneNumberId+':'+i.waId)&&i.message?.from===i.waId&&i.message.id===i.wamid&&typeof i.message.timestamp==='string'&&/^\d{10}$/.test(i.message.timestamp)&&pos(i.now)&&Number(i.message.timestamp)*1000<=i.now&&i.now-Number(i.message.timestamp)*1000<=FRESH;
}
/** No settings writer is implemented. The only way to exercise an active head
 * in this change is the restricted, emulator-only test harness below. */
async function activeGraph(db:Firestore,tx:Transaction,scope:Scope,now:number,ownerAuth?:PrivateOwnerAuthReader,recipient?:string){
 const h=(await tx.get(db.doc('automationWorkflowRuntime/'+scopeKey(scope)))).data();
 if(!h||h.schema!==1||h.mode!==VISUAL_ADAPTER_MODE||h.enabled!==true||!same(h.scope,scope)||!uuid(h.workflowId)||!pos(h.version)||!pos(h.epoch)||!hex(h.digest)||!pos(h.enabledAtMs)||h.enabledAtMs>now||!uid(h.activatedBy))return null;
 const customer=h.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE;
 const customerProof=customer?await readCurrentCustomerCheckoutActivation(db,tx,scope,h,now):null;
 if(customer&&!customerProof)return null;
 let ownerVerified=false;
 if(!customer){
  if(h.executionScope!=='single_verified_owner'||!hex(h.recipientHash)||!hex(h.providerProofDigest)||!pos(h.expiresAtMs)||h.expiresAtMs<=now||h.expiresAtMs-h.enabledAtMs>15*60000)return null;
  if(recipient!==undefined&&h.recipientHash!==hash(recipient))return null;
  if(ownerAuth){try{const p=h.ownerProof as OwnerSignedProof|undefined;if(!p||p.ownerUid!==h.activatedBy||p.recipientHash!==h.recipientHash||p.challengeId!==h.ownerChallengeId||p.expiresAtMs!==h.expiresAtMs||p.consumedAtMs!==h.enabledAtMs||visualOwnerProofDigest(p)!==h.providerProofDigest)return null;const owner=await readOwnerSignedChallengeCurrent(db,tx,{scope,proof:p,now,auth:ownerAuth,purpose:'visual_workflow_pilot'});if(!owner||owner.recipient!==recipient)return null;ownerVerified=true;}catch{return null;}}
 }
 const ref=db.doc('automationWorkflows/'+h.workflowId),[r,p]=await Promise.all([tx.get(ref),tx.get(ref.collection('versions').doc('published-'+h.version))]);
 const root=r.data(),v=p.data();
 if(!root||root.scopeKey!==scopeKey(scope)||!same(root.scope,scope)||root.archived===true||root.deletionLocked===true||root.activationState!=='active'||root.activeVersion!==h.version||root.activationEpoch!==h.epoch||root.publicationVersion!==h.version||root.publishedDigest!==h.digest||!v||v.schemaVersion!==1||v.kind!=='published_review'||v.scopeKey!==scopeKey(scope)||v.publicationVersion!==h.version||v.sourceDraftRevision!==root.publishedDraftRevision||v.digest!==h.digest||![VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(v.capability)||v.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&!(customerProof?visualCheckoutCustomerRuntimeAvailable(db):visualCheckoutRuntimeAvailable(db))||v.capability===VISUAL_ADDRESS_RUNTIME_CAPABILITY&&ownerAuth&&!visualAddressRuntimeAvailable()||v.executionEnabled!==false||v.publicationEnabled!==false||!uid(v.createdBy))return null;
 const [publisher,activator]=await Promise.all([tx.get(db.doc('users/'+v.createdBy)),tx.get(db.doc('users/'+h.activatedBy))]);if([publisher.data(),activator.data()].some(a=>a?.status!=='active'||!['owner','super_admin'].includes(a.role)))return null;
 if(customerProof&&v.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY)return null;
 const reviewed=readVisualRuntimeManifest(v.graph,v.capability,v.videoAssets,scope,v.formAssets,v.productPrice);if(!reviewed||digest(reviewed.graph)!==h.digest||reviewed.productPrice&&!sameProductPricePin(reviewed.productPrice,await pinVisualCheckoutProduct(db,reviewed.graph,tx)))return null;
 if([VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(v.capability)){if(v.runtimeDigest!==reviewed.runtimeDigest||h.runtimeDigest!==reviewed.runtimeDigest||root.publishedRuntimeDigest!==reviewed.runtimeDigest)return null;}else if(v.runtimeDigest!==undefined||h.runtimeDigest!==undefined||root.publishedRuntimeDigest!==undefined)return null;
 const intakePrefix=customerProof?readVisualCheckoutIntakePrefix(reviewed.graph):null;if(customerProof&&!intakePrefix)return null;
 return {head:h,graph:intakePrefix?.messageGraph??reviewed.graph,scopeKey:scopeKey(scope),capability:v.capability as string,videoAssets:reviewed.videoAssets,formAssets:reviewed.formAssets,productPrice:reviewed.productPrice,ownerVerified,customerProof,intakePrefix};
}
/** A verified address response with unresolved checkout identity/terms may
 * produce one nonfinancial handoff message instead of silently blocking. */
function checkoutQuoteFallbackPlan(step:NonNullable<ReturnType<typeof planVisualSegment>>,pendingPayment=false):NonNullable<ReturnType<typeof planVisualSegment>>|null{
 if(!step.outbound?.checkoutQuoteConfig||step.outbound.action!=='buttons'||!step.awaitingReply||step.checkoutCommit)return null;
 return {hops:step.hops,outbound:{action:'text',nodeId:step.outbound.nodeId,body:pendingPayment?'An earlier payment link needs review. Our team will help you before creating a new payment or order.\nಹಿಂದಿನ ಪಾವತಿ ಲಿಂಕ್ ಪರಿಶೀಲಿಸಬೇಕಿದೆ. ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.':'Thank you. Our team will help you complete your order. No payment or order has been created yet.\nಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ಆರ್ಡರ್ ಪೂರ್ಣಗೊಳಿಸಲು ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.',buttons:[]},terminal:'handoff',awaitingReply:false};
}
const identity=(h:Row,i:Input,runId:string,nodeId:string):Identity=>({scope:i.scope,workflowId:h.workflowId,version:h.version,epoch:h.epoch,runId,nodeId,conversationId:i.conversationId,waIdHash:hash(i.waId)});
const customerBound=(h:Row,x:Row|undefined)=>!!x&&x.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE&&x.customerActivationProofDigest===h.customerActivationProofDigest&&x.ownerChallengeId===undefined&&x.ownerProofDigest===undefined;
const runBound=(h:Row,x:Row|undefined)=>h.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?customerBound(h,x):!!x&&x.ownerChallengeId===h.ownerChallengeId&&x.ownerProofDigest===h.providerProofDigest;
/** Genuine ordinary customer message types already normalized by the signed
 * webhook. No media download, transcript, recognition, or implicit context. */
function initialCustomerEvidence(m:Row){
 if(m.context!==undefined)return null;
 if(m.type==='text'&&typeof m.text?.body==='string'&&m.text.body.trim()&&m.text.body.length<=4096)return {kind:'text',textDigest:hash(m.text.body)};
 if(['image','audio','video','document','sticker'].includes(m.type)&&typeof m[m.type]?.id==='string'&&/^[1-9]\d{0,63}$/.test(m[m.type].id))return {kind:'initial_media',messageType:m.type,mediaIdDigest:hash(m[m.type].id)};
 if(m.type==='location'&&typeof m.location?.latitude==='number'&&Number.isFinite(m.location.latitude)&&Math.abs(m.location.latitude)<=90&&typeof m.location?.longitude==='number'&&Number.isFinite(m.location.longitude)&&Math.abs(m.location.longitude)<=180)return {kind:'initial_location',locationDigest:digest([m.location.latitude,m.location.longitude])};
 return null;
}
function exactCustomerInitialEvidence(proof:Row|undefined,msg:Row|undefined){
 if(!proof||!msg)return false;
 if(proof.kind==='text')return msg.type==='text'&&typeof msg.content?.text==='string'&&hash(msg.content.text)===proof.textDigest;
 if(proof.kind==='initial_media')return ['image','audio','video','document','sticker'].includes(proof.messageType)&&msg.type===proof.messageType&&msg.content?.type===msg.type&&typeof msg.content?.mediaId==='string'&&/^[1-9]\d{0,63}$/.test(msg.content.mediaId)&&hash(msg.content.mediaId)===proof.mediaIdDigest;
 if(proof.kind==='initial_location')return msg.type==='location'&&msg.content?.type==='location'&&typeof msg.content.latitude==='number'&&typeof msg.content.longitude==='number'&&Number.isFinite(msg.content.latitude)&&Number.isFinite(msg.content.longitude)&&digest([msg.content.latitude,msg.content.longitude])===proof.locationDigest;
 return false;
}
const sameSession=(c:Row,h:Row,i:Input)=>same(c.scope,i.scope)&&c.workflowId===h.workflowId&&c.version===h.version&&c.epoch===h.epoch&&c.runtimeDigest===h.runtimeDigest&&(h.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?customerBound(h,c):!h.ownerChallengeId||runBound(h,c))&&c.conversationId===i.conversationId&&c.waIdHash===hash(i.waId)&&hex(c.runId)&&pos(c.startedAtMs)&&pos(c.expiresAtMs)&&c.expiresAtMs<=c.startedAtMs+DAY&&pos(c.lastInboundAtMs)&&hex(c.lastInboundId);
async function inspectCore(db:Firestore,tx:Transaction,i:Input,allowMedia=false,ownerAuth?:PrivateOwnerAuthReader):Promise<Plan|null>{
 if(!checkIngress(i))return null;
 const at=Number(i.message.timestamp)*1000,cid=i.conversationId;
 const [prior,session,...stopRows]=await Promise.all([tx.get(db.doc(claimPath(i.messageId))),tx.get(db.doc(sessionPath(cid))),...stops(cid).map(p=>tx.get(db.doc(p)))]);
 if(prior.exists)return null;
 const current=await activeGraph(db,tx,i.scope,i.now,ownerAuth,i.waId);if(!current)return null;
 const h=current.head;if(current.capability===VISUAL_VIDEO_RUNTIME_CAPABILITY&&!allowMedia)return null;if(!current.customerProof&&h.recipientHash!==hash(i.waId))return null;let c=session.data();
 if(c&&(current.ownerVerified||current.customerProof)&&!sameSession(c,h,i)&&same(c.scope,i.scope)&&c.conversationId===cid&&c.waIdHash===hash(i.waId)&&(current.customerProof?c.state==='ended':['ended','held'].includes(c.state))){
  if(c.pendingJobId){if(!hex(c.pendingJobId))return null;const oldJob=(await tx.get(db.doc(jobPath(c.pendingJobId)))).data();if(!oldJob||oldJob.mode!==VISUAL_ADAPTER_MODE||oldJob.state!=='held'||oldJob.runId!==c.runId||oldJob.epoch!==c.epoch||oldJob.conversationId!==cid||oldJob.providerAttemptStarted===true&&oldJob.holdReason!=='signed_provider_failed')return null;}
  c=undefined;
 }
 const writes:Plan['writes']=[],add=(path:string,data:Row,create=true,merge=false)=>writes.push({path,data,create,merge});
 const baseEvidence={schema:2,mode:VISUAL_ADAPTER_MODE,source:'signed_whatsapp_webhook',scope:i.scope,conversationId:cid,waIdHash:hash(i.waId),messageId:i.messageId,eventAtMs:at,...(current.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?{workflowId:h.workflowId,version:h.version,epoch:h.epoch}:{}),createdAt:stamp()};
 if(i.message.type==='text'&&stopText((i.message as Row).text?.body)){
  if(!stopRows[0].exists)add(stops(cid)[0],{...baseEvidence,stop:true});
  if(c&&sameSession(c,h,i)){add(sessionPath(cid),{...c,state:'held',holdReason:'signed_stop',waiting:null,updatedAt:stamp()},false);if(c.state!=='ended')add(runPath(c.workflowId,c.runId),runProjection(c,'held','signed_stop',{event:true}),false,true);}
  add(claimPath(i.messageId),{...baseEvidence,state:'stop'});return {claimId:i.messageId,writes,...(current.ownerVerified?{ownerTest:true as const}:current.customerProof?{customerCheckout:true as const}:{})};
 }
 const control=await readAutomationControl(db,tx,cid);
 if(i.claimedByOther||i.conversation?.ctwaTracked&&!current.ownerVerified&&!current.customerProof||stopRows.some(r=>r.exists)||!automationEventAllowed(control,at)||at<=h.enabledAtMs||i.message.context!==undefined&&i.message.context===null)return null;
 const priorAt=i.conversation?.lastInboundAt;
 if(i.conversation&&(!(priorAt instanceof Timestamp)||priorAt.toMillis()>=at))return null;
 // A killed worker may have left an initial welcome upload reservation with
 // no external message attempt. Only a genuinely NEW ordinary signed inbound
 // can abandon that exact old media-only attempt; never replay it.
 if(c&&current.customerProof&&['awaiting_send','held'].includes(c.state)&&initialCustomerEvidence(i.message as Row)){
  const retired=await inspectRecoverableWelcomeMediaReservation(db,tx,c,i,h,at);
  if(retired){
   const {job,attemptId,alreadyHeld}=retired,reason='media_reservation_abandoned';
   if(!alreadyHeld){
    add(jobPath(job.jobId),{state:'held',holdReason:reason,updatedAt:stamp()},false,true);
    add(attemptPath(attemptId),{state:'held',holdReason:reason,updatedAt:stamp()},false,true);
    add(runPath(job.workflowId,job.runId),runProjection(job,'held',reason),false,true);
   }
   c=undefined;
  }
 }
 if(c&&current.customerProof&&c.state==='waiting_reply'&&initialCustomerEvidence(i.message as Row)){
  const sameEpoch=sameSession(c,h,i),idle=sameEpoch&&customerCheckoutIdleElapsed(current.graph,c.lastInboundAtMs,c.waiting?.acceptedAtMs,c.expiresAtMs,at);
  if((idle||!sameEpoch)&&await inspectOpenVisualPayment(db,tx,{scope:i.scope,conversationId:cid,waId:i.waId})==='clear'){
   const retired=await inspectPriorEpochPrecheckoutWait(db,tx,c,i,h,at,idle);
   if(retired){add(runPath(retired.workflowId,retired.runId),runProjection(retired,'held',idle?'inactivity_expired':'runtime_inactive'),false,true);c=undefined;}
  }
 }
 // Two genuine taps on one accepted card may collapse only while the old
 // nonfinancial reply job is still queued and no reservation exists.
 if(c&&current.customerProof&&sameSession(c,h,i)&&c.state==='awaiting_send'&&i.message.type==='interactive'&&i.message.interactive?.type==='button_reply'&&wamid(i.message.context?.id)&&at>c.lastInboundAtMs&&hex(c.pendingJobId)&&c.controlRevision===control.revision){
  const old=(await tx.get(db.doc(jobPath(c.pendingJobId)))).data(),q=old&&hex(old.messageId)?(await tx.get(db.doc(claimPath(old.messageId)))).data():null;
  if(old&&q&&old.entry?.mode==='reply'&&old.runId===c.runId&&old.jobId===c.pendingJobId&&old.messageId===c.lastInboundId&&old.eventAtMs===c.lastInboundAtMs&&old.controlRevision===control.revision&&safeServiceChoice(old)&&q.state==='queued'&&q.source==='signed_whatsapp_webhook'&&q.jobId===old.jobId&&q.payloadDigest===old.payloadDigest&&q.sourceEvidence?.kind==='button'&&q.sourceEvidence.contextWamid===i.message.context.id&&await customerAttemptProven(db,tx,old)){
   const binding=(await tx.get(db.doc(bindingPath(i.phoneNumberId,i.message.context.id)))).data(),origin=binding&&hex(binding.jobId)?(await tx.get(db.doc(jobPath(binding.jobId)))).data():null;
   if(binding&&origin&&origin.state==='accepted'&&binding.runId===c.runId&&binding.nodeId===old.entry.nodeId&&origin.nodeId===binding.nodeId&&binding.outboundWamid===i.message.context.id&&origin.runId===c.runId&&origin.epoch===c.epoch&&origin.version===c.version&&origin.runtimeDigest===c.runtimeDigest&&old.baseHops===origin.ordinal&&pos(origin.eventAtMs)&&hex(origin.messageId)){
    const priorCursor={...c,state:'waiting_reply',pendingJobId:null,nodeId:binding.nodeId,waiting:binding,lastInboundId:origin.messageId,lastInboundAtMs:origin.eventAtMs,hops:old.baseHops};
    const chosen=resolveVisualReply(i,priorCursor as any,binding as any,identity(h,i,c.runId,binding.nodeId));
    if(chosen&&await inspectPriorEpochPrecheckoutWait(db,tx,priorCursor,i,h,at,true)){
     const next=planVisualSegment(current.graph,{mode:'reply',nodeId:binding.nodeId,sourceHandle:chosen.sourceHandle},{windowOpen:true,sessionHops:old.baseHops,startedAtMs:c.startedAtMs,expiresAtMs:c.expiresAtMs,now:i.now},current);
     const replaceable=chosen.choiceId!=='confirm_order'&&next&&safeServicePlan(next),queued=old.state==='queued'&&old.attemptId===undefined&&old.providerAttemptStarted!==true&&old.reservedAtMs===undefined;
     {
      if(replaceable&&queued){
       add(jobPath(old.jobId),{state:'held',holdReason:'superseded_current_choice',updatedAt:stamp()},false,true);
       add(claimPath(old.messageId),{state:'superseded',supersededBy:i.messageId,updatedAt:stamp()},false,true);c=priorCursor;
      }else if(queued||['send_reserved','send_unknown','media_reserved','media_uploading'].includes(old.state)&&hex(old.attemptId)){
       add(claimPath(i.messageId),{...baseEvidence,...(h.runtimeDigest?{runtimeDigest:h.runtimeDigest}:{}),executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest,state:'ignored_stale_context',runId:c.runId,jobId:old.jobId,pendingMessageId:old.messageId,contextWamid:binding.outboundWamid,nonceHash:hash(String(i.message.interactive?.button_reply?.id))});
       add(sessionPath(cid),{ignoredContext:{eventId:i.messageId,eventAtMs:at,jobId:old.jobId,pendingMessageId:old.messageId},updatedAt:stamp()},false,true);
       return {claimId:i.messageId,writes,customerCheckout:true};
      }
     }
    }
   }
  }
 }
 // One exact stale-card hint per current accepted prompt. It does not
 // consume the current waiting cursor and never executes an old choice.
 if(c&&current.customerProof&&sameSession(c,h,i)&&c.state==='waiting_reply'&&c.controlRevision===control.revision&&at>c.lastInboundAtMs&&i.message.type==='interactive'&&i.message.interactive?.type==='button_reply'&&wamid(i.message.context?.id)&&wmDifferent(i.message.context.id,c.waiting?.outboundWamid)){
  const oldBinding=(await tx.get(db.doc(bindingPath(i.phoneNumberId,i.message.context.id)))).data(),origin=oldBinding&&hex(oldBinding.jobId)?(await tx.get(db.doc(jobPath(oldBinding.jobId)))).data():null;
  if(oldBinding&&origin&&origin.state==='accepted'&&oldBinding.runId===c.runId&&oldBinding.workflowId===c.workflowId&&oldBinding.epoch===c.epoch&&oldBinding.version===c.version&&oldBinding.conversationId===cid&&origin.runId===c.runId&&origin.nodeId===oldBinding.nodeId&&origin.outboundWamid===oldBinding.outboundWamid&&pos(origin.eventAtMs)&&hex(origin.messageId)&&origin.eventAtMs<c.lastInboundAtMs){
   const oldCursor={...c,nodeId:oldBinding.nodeId,waiting:oldBinding,pendingJobId:null,lastInboundId:origin.messageId,lastInboundAtMs:origin.eventAtMs,hops:origin.ordinal};
   const chosen=resolveVisualReply(i,oldCursor as any,oldBinding as any,identity(h,i,c.runId,oldBinding.nodeId));
   if(chosen&&await inspectPriorEpochPrecheckoutWait(db,tx,oldCursor,i,h,at,true)&&await inspectPriorEpochPrecheckoutWait(db,tx,c,i,h,at,true)){
    const source={kind:'button',contextWamid:oldBinding.outboundWamid,nonceHash:hash(String(i.message.interactive?.button_reply?.id))},fields={runtimeDigest:h.runtimeDigest,executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest},hintFor=c.waiting.jobId;
    if(c.staleHintFor===hintFor&&hex(c.staleHintJobId)){
     add(claimPath(i.messageId),{...baseEvidence,...fields,state:'stale_hint_ignored',runId:c.runId,jobId:c.staleHintJobId,hintFor,sourceEvidence:source});
     add(sessionPath(cid),{staleHintLatestEventId:i.messageId,staleHintLatestAtMs:at,updatedAt:stamp()},false,true);
    }else{
     const ident=identity(h,i,c.runId,c.nodeId),id=visualJobId(ident,i.messageId,c.hops),entry={mode:'reply',nodeId:oldBinding.nodeId,sourceHandle:chosen.sourceHandle},payloadDigest=digest(['visual-stale-hint-v1',ident,i.messageId,hintFor,source]);
     if((await tx.get(db.doc(jobPath(id)))).exists)return null;
     add(jobPath(id),{...ident,...fields,schema:2,mode:VISUAL_ADAPTER_MODE,internalCapability:'visual_stale_hint_v1',state:'queued',digest:h.digest,jobId:id,waId:i.waId,messageId:i.messageId,eventAtMs:at,entry,controlRevision:control.revision,hintFor,payloadDigest,createdAt:stamp()});
     add(claimPath(i.messageId),{...baseEvidence,...fields,state:'queued',jobId:id,runId:c.runId,entry,payloadDigest,hintFor,sourceEvidence:source});
     add(sessionPath(cid),{staleHintFor:hintFor,staleHintJobId:id,staleHintLatestEventId:i.messageId,staleHintLatestAtMs:at,updatedAt:stamp()},false,true);
     add(runPath(c.workflowId,c.runId),{events:FieldValue.increment(1),updatedAt:stamp()},false,true);
    }
    return {claimId:i.messageId,writes,customerCheckout:true};
   }
  }
 }
 if(c&&current.customerProof&&sameSession(c,h,i)&&c.state==='waiting_reply'&&c.waiting?.pendingCheckout&&initialCustomerEvidence(i.message as Row)&&await inspectOpenVisualPayment(db,tx,{scope:i.scope,conversationId:cid,waId:i.waId})!=='clear')c=undefined;
 let reusableAddressCard:{pointer:ReusableVisualAddressPointer;sourceEntry:{mode:'initial'}|{mode:'reply';nodeId:string;sourceHandle:string}}|undefined,reuseChoice:{action:'use'|'edit'|'menu';pointer:ReusableVisualAddressPointer;sourceEntry:{mode:'initial'}|{mode:'reply';nodeId:string;sourceHandle:string};customerId?:string;leadId?:string;productId?:string}|undefined;
 let pendingCheckout:OpenPaymentDetail|undefined,pendingMenu=false,pendingChoice:{reference:string;fingerprint:string;action:'resume'|'switch'|'menu';contextWamid:string;nonceHash:string}|undefined;
 let formEvidence:Row|undefined,signedAddress:SubmittedAddress|undefined,acceptedFormBinding:Row|undefined,acceptedCheckout:Row|undefined;let entry:{mode:'initial'}|{mode:'reply';nodeId:string;sourceHandle:string}={mode:'initial'},startedAtMs=at,expiresAtMs=current.ownerVerified?Math.min(at+DAY,h.expiresAtMs):at+DAY,hops=0,runId=digest([VISUAL_ADAPTER_MODE,cid,h.version,h.epoch,i.messageId]);
 if(c){
  if(!sameSession(c,h,i)||at<=c.lastInboundAtMs||c.state==='awaiting_send'||c.state==='held'||c.state==='send_unknown')return null;
  if(c.state==='waiting_reply'){
   if(c.controlRevision!==control.revision||!automationEventAllowed(control,at,c.waiting?.acceptedAtMs)||!c.waiting||!wamid(c.waiting.outboundWamid))return null;
   const [b,m]=await Promise.all([tx.get(db.doc(bindingPath(i.phoneNumberId,c.waiting.outboundWamid))),tx.get(db.doc(conversationPath(cid)+'/messages/'+hash(i.phoneNumberId+':'+c.waiting.outboundWamid)))]);
   const binding=b.data(),out=m.data();
   if(!binding||binding.schema!==2||binding.mode!==VISUAL_ADAPTER_MODE||binding.runtimeDigest!==h.runtimeDigest||current.customerProof&&!customerBound(h,binding)||!out||out.direction!=='outbound'||out.wamid!==c.waiting.outboundWamid||out.waId!==i.waId||out.phoneNumberId!==i.phoneNumberId||out.visualWorkflowJobId!==c.waiting.jobId||!['sent','delivered','read'].includes(out.status))return null;
   const origin=current.graph.nodes.find(n=>n.id===c.nodeId);let sourceHandle:string;
   if(current.customerProof&&binding.reusableAddressCard){
    const chosen=resolveVisualReply(i,c as any,binding as any,identity(h,i,c.runId,c.nodeId)),card=binding.reusableAddressCard;if(!chosen||!['use_saved_address','edit_saved_address','reuse_menu'].includes(chosen.choiceId)||!card.pointer||!card.sourceEntry)return null;
    const action=chosen.choiceId==='use_saved_address'?'use':chosen.choiceId==='edit_saved_address'?'edit':'menu';reuseChoice={action,pointer:card.pointer,sourceEntry:card.sourceEntry};
    if(action==='use'){
     const prior=await readReusableVisualAddress(db,tx,{scope:i.scope,waId:i.waId,conversationId:cid,reference:card.pointer.reference,fingerprint:card.pointer.fingerprint,currentActivation:current.customerProof}),asset=current.formAssets?.find(x=>x.nodeId===c.nodeId)?.binding;
     if(!prior||digest(prior.pointer)!==digest(card.pointer)||!asset||prior.form.flowId!==asset.flowId||prior.form.schemaDigest!==asset.schemaDigest||prior.form.configDigest!==asset.configDigest||await inspectOpenVisualPayment(db,tx,{scope:i.scope,conversationId:cid,waId:i.waId})!=='clear')return null;
     signedAddress=prior.address;reuseChoice={...reuseChoice,customerId:prior.customerId,leadId:prior.leadId,productId:prior.productId};sourceHandle=ADDRESS_FORM_PORT;
     formEvidence={kind:'verified_prior_address',contextWamid:binding.outboundWamid,nonceHash:hash(String(i.message.interactive?.button_reply?.id)),priorAddress:prior.pointer,addressDigest:prior.pointer.addressDigest};
    }else sourceHandle=chosen.sourceHandle;
   }else if(current.customerProof&&binding.pendingCheckout?.state==='pending'){
    const chosen=resolveVisualReply(i,c as any,binding as any,identity(h,i,c.runId,c.nodeId));if(!chosen||!['resume_payment','change_payment','payment_menu'].includes(chosen.choiceId)||!hex(binding.pendingCheckout.fingerprint)||!/^wwv_[a-f0-9]{30}$/.test(binding.pendingCheckout.reference))return null;
    sourceHandle=chosen.sourceHandle;pendingChoice={reference:binding.pendingCheckout.reference,fingerprint:binding.pendingCheckout.fingerprint,action:chosen.choiceId==='resume_payment'?'resume':chosen.choiceId==='change_payment'?'switch':'menu',contextWamid:binding.outboundWamid,nonceHash:hash(String(i.message.interactive?.button_reply?.id))};
   }else if(origin?.data.kind===ADDRESS_FLOW_KIND&&[VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(current.capability)){const asset=current.formAssets?.find(p=>p.nodeId===origin.id)?.binding;if(!asset)return null;const chosen=resolveAddressFormReply(i,c as any,binding as any,identity(h,i,c.runId,c.nodeId),origin.data.config,asset);if(!chosen)return null;sourceHandle=chosen.sourceHandle;signedAddress=chosen.address;acceptedFormBinding=binding;formEvidence={kind:'address_form',contextWamid:i.message.context?.id,tokenHash:binding.tokenHash,responseDigest:hash(String(i.message.interactive?.nfm_reply?.response_json)),addressDigest:digest(chosen.address)};}else{const chosen=resolveVisualReply(i,c as any,binding as any,identity(h,i,c.runId,c.nodeId));if(!chosen)return null;sourceHandle=chosen.sourceHandle;if(origin?.data.kind===CHECKOUT_QUOTE_KIND&&sourceHandle==='button:confirm_order'&&current.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY)acceptedCheckout=binding.quoteReview;}
   entry={mode:'reply',nodeId:c.nodeId,sourceHandle};startedAtMs=c.startedAtMs;expiresAtMs=c.expiresAtMs;hops=c.hops;runId=c.runId;
  }else if(c.state!=='ended')return null;
 }
 const initialEvidence=entry.mode==='initial'&&current.customerProof?initialCustomerEvidence(i.message as Row):null;
 if(entry.mode==='initial'&&(current.customerProof?!initialEvidence:(i.message.type!=='text'||i.message.context!==undefined||(i.message as Row).referral!==undefined||!matchVisualText(current.graph,(i.message as Row).text?.body))))return null;
 const planContext={windowOpen:true,sessionHops:hops,startedAtMs,expiresAtMs,now:i.now};
 let step=reuseChoice?.action==='edit'?planVisualSegment(current.graph,reuseChoice.sourceEntry,planContext,current):reuseChoice?.action==='menu'?pendingMenuPlan(planVisualSegment(current.graph,{mode:'initial'},planContext,current)):pendingChoice?pendingChoice.action==='menu'?pendingMenuPlan(planVisualSegment(current.graph,{mode:'initial'},planContext,current)):pendingContinuationPlan():planVisualSegment(current.graph,entry,planContext,current);if(!step)return null;
 if(reuseChoice?.action==='menu')pendingMenu=true;
 if(pendingChoice?.action==='menu')pendingMenu=true;
 if(entry.mode==='initial'&&current.customerProof&&c?.state==='ended'&&c.continuationMenuAfterClose===true&&i.message.type==='text'&&/^menu$/i.test(String((i.message as Row).text?.body).trim())){step=pendingMenuPlan(step);if(!step)return null;pendingMenu=true;}
 if(current.customerProof&&!pendingChoice&&(entry.mode==='initial'||step.outbound?.action==='address'||step.checkoutCommit)){
  const open=await inspectOpenVisualPaymentDetail(db,tx,{scope:i.scope,conversationId:cid,waId:i.waId});
  if(open.state!=='clear'){pendingCheckout=open;step=pendingControlPlan(step,current.graph.nodes.find(n=>n.type==='trigger')!.id,open);}
 }
 if(current.customerProof&&step.outbound?.action==='address'&&!reuseChoice&&c?.reusableAddress&&step.outbound.addressBinding){
  const prior=await readReusableVisualAddress(db,tx,{scope:i.scope,waId:i.waId,conversationId:cid,reference:c.reusableAddress.reference,fingerprint:c.reusableAddress.fingerprint,currentActivation:current.customerProof}),asset=step.outbound.addressBinding,after=planVisualSegment(current.graph,{mode:'reply',nodeId:step.outbound.nodeId,sourceHandle:ADDRESS_FORM_PORT},planContext,current);
  if(prior&&prior.form.flowId===asset.flowId&&prior.form.schemaDigest===asset.schemaDigest&&prior.form.configDigest===asset.configDigest&&after?.outbound?.checkoutQuoteConfig?.productId===prior.productId){reusableAddressCard={pointer:prior.pointer,sourceEntry:entry};step=reusableAddressPlan(step);}
 }
 // Checkout is an isolated owner-only capability. Exact quote is derived from
 // the fresh signed form event, never from client config or historical body.
 const unreviewedStep=step;
 let addressReview:Row|undefined,quoteFallback=false;
 if(step.outbound?.checkoutQuoteConfig){
  if(current.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||(!current.ownerVerified&&!current.customerProof)||!signedAddress||!formEvidence||!hex(formEvidence.addressDigest))return null;
  let prepared:Awaited<ReturnType<typeof prepareVisualCheckoutReview>>=null;
  try{prepared=await prepareVisualCheckoutReview(db,tx,{run:{scope:i.scope,workflowId:h.workflowId,version:h.version,epoch:h.epoch,runId,runtimeDigest:h.runtimeDigest,conversationId:cid,waIdHash:hash(i.waId),...(current.customerProof?{executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest}:{ownerChallengeId:h.ownerChallengeId,ownerProofDigest:h.providerProofDigest})},waId:i.waId,eventId:i.messageId,eventAtMs:at,expiresAtMs,now:i.now,address:signedAddress,addressDigest:formEvidence.addressDigest,config:step.outbound.checkoutQuoteConfig,productPrice:current.productPrice});}catch{/* Exact quote not available. No order/payment link. */}
  if(prepared&&reuseChoice?.action==='use'&&(prepared.addressReview.identityKind!=='verified_existing'||prepared.addressReview.customerId!==reuseChoice.customerId||prepared.addressReview.leadId!==reuseChoice.leadId||prepared.quoteReview.productId!==reuseChoice.productId))prepared=null;
  if(prepared){addressReview=prepared.addressReview;step={...step,outbound:{...step.outbound,body:prepared.body,buttons:prepared.buttons,quoteReview:prepared.quoteReview}};}
  else if(current.customerProof){const fallback=checkoutQuoteFallbackPlan(step);if(!fallback)return null;step=fallback;quoteFallback=true;}
  else return null;
 }
 let leadCapture:LeadFormCapture|undefined,profileQuoteRefresh=false;
 if(current.customerProof&&current.intakePrefix&&signedAddress&&formEvidence&&acceptedFormBinding&&entry.mode==='reply'&&entry.sourceHandle===ADDRESS_FORM_PORT){
  const result=await planSignedLeadFormFields(db,tx,{scope:i.scope,workflowId:h.workflowId,version:h.version,epoch:h.epoch,runId,conversationId:cid,waId:i.waId,customerActivationProofDigest:current.customerProof.activationProofDigest,assignNodeId:current.intakePrefix.assignNodeId,followUpNodeId:current.intakePrefix.followUpNodeId,actorUid:current.customerProof.activatedBy,eventId:i.messageId,eventAtMs:at,acceptedAtMs:acceptedFormBinding.acceptedAtMs,formJobId:acceptedFormBinding.jobId},signedAddress);
  leadCapture=result.capture;
  if(leadCapture.state==='held_payment'){const fallback=checkoutQuoteFallbackPlan(unreviewedStep,true);if(!fallback)return null;step=fallback;quoteFallback=true;addressReview=undefined;}
  if('update' in result&&result.update){add(result.update.path,result.update.data,false,true);profileQuoteRefresh=!!addressReview&&!quoteFallback;}
 }
 if(entry.mode==='initial'&&current.customerProof){
  const runClaim=customerActivationPath(i.scope,h.epoch)+'/runs/'+runId,claimed=await tx.get(db.doc(runClaim));if(claimed.exists||!current.intakePrefix)return null;
  add(runClaim,{schema:1,scopeKey:current.scopeKey,workflowId:h.workflowId,version:h.version,epoch:h.epoch,executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest,runId,conversationId:cid,waIdHash:hash(i.waId),initialMessageId:i.messageId,assignNodeId:current.intakePrefix.assignNodeId,followUpNodeId:current.intakePrefix.followUpNodeId,createdAt:stamp()});
 }
 if(entry.mode==='initial'&&current.ownerVerified){
  const runClaim=visualOwnerRunPath(current.scopeKey,h.epoch),claimed=await tx.get(db.doc(runClaim));if(claimed.exists)return null;
  add(runClaim,{schema:1,scopeKey:current.scopeKey,workflowId:h.workflowId,version:h.version,epoch:h.epoch,ownerChallengeId:h.ownerChallengeId,ownerProofDigest:h.providerProofDigest,recipientHash:h.recipientHash,runId,createdAt:stamp()});
 }
 const ordinal=hops+step.hops,ident=identity(h,i,runId,step.outbound?.nodeId??step.checkoutCommit?.nodeId??current.graph.nodes.find(n=>n.type==='trigger')!.id);
 const runtimeFields={...(h.runtimeDigest?{runtimeDigest:h.runtimeDigest}:{}),...(current.ownerVerified?{ownerChallengeId:h.ownerChallengeId,ownerProofDigest:h.providerProofDigest}:current.customerProof?{executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest}:{})};const cursor={...ident,...runtimeFields,schema:2,mode:VISUAL_ADAPTER_MODE,digest:h.digest,controlRevision:control.revision,lastInboundId:i.messageId,lastInboundAtMs:at,startedAtMs,expiresAtMs,hops:ordinal,waiting:null,...(current.customerProof&&!step.checkoutCommit&&c?.reusableAddress?{reusableAddress:c.reusableAddress}:{}),updatedAt:stamp()};
 const log=(state:string)=>{const row=runProjection(ident,state,null,entry.mode==='reply'?{event:true}:{});if(entry.mode==='initial')add(runPath(ident.workflowId,ident.runId),{...row,events:1,attempts:0,accepted:0,createdAt:stamp()},true);else add(runPath(ident.workflowId,ident.runId),row,false,true);};
 if(pendingChoice&&pendingChoice.action!=='menu'){
  if(!current.customerProof||entry.mode!=='reply'||hops>=32)return null;
  const id=visualJobId(ident,i.messageId,ordinal);if((await tx.get(db.doc(jobPath(id)))).exists)return null;
  const payloadDigest=digest(['visual-checkout-continuation-v1',pendingChoice,ident,i.messageId]);
  log('queued');add(jobPath(id),{...ident,...runtimeFields,schema:2,mode:VISUAL_ADAPTER_MODE,internalCapability:'visual_checkout_continuation_v1',state:'queued',digest:h.digest,jobId:id,waId:i.waId,messageId:i.messageId,eventAtMs:at,entry,ordinal,baseHops:hops,startedAtMs,expiresAtMs,controlRevision:control.revision,step,pendingChoice,payloadDigest,createdAt:stamp()});
  add(sessionPath(cid),{...cursor,state:'awaiting_checkout',pendingJobId:id},false);
  add(claimPath(i.messageId),{...baseEvidence,...runtimeFields,state:'queued',jobId:id,runId,entry,payloadDigest,pendingChoice,sourceEvidence:{kind:'button',contextWamid:pendingChoice.contextWamid,nonceHash:pendingChoice.nonceHash}});
  return {claimId:i.messageId,writes,customerCheckout:true};
 }
 if(step.checkoutCommit){
  if(current.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||(!current.ownerVerified&&!current.customerProof)||!acceptedCheckout||entry.mode!=='reply'||entry.sourceHandle!=='button:confirm_order'||acceptedCheckout.paymentMode!==step.checkoutCommit.paymentMode||!runBound(h,acceptedCheckout)||acceptedCheckout.workflowId!==h.workflowId||acceptedCheckout.version!==h.version||acceptedCheckout.epoch!==h.epoch||acceptedCheckout.runId!==runId||acceptedCheckout.runtimeDigest!==h.runtimeDigest||acceptedCheckout.conversationId!==cid||acceptedCheckout.waIdHash!==hash(i.waId)||!hex(acceptedCheckout.addressEventId)||!hex(acceptedCheckout.quoteDigest)||acceptedCheckout.confirmNonceHash!==hash(String(i.message.interactive?.button_reply?.id))||!wamid(i.message.context?.id))return null;
  const confirmation:VisualCheckoutConfirmation={...(current.customerProof?{executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:current.customerProof.activationProofDigest}:{}),scope:i.scope,waId:i.waId,conversationId:cid,workflowId:h.workflowId,version:h.version,epoch:h.epoch,runId,graphDigest:h.digest,runtimeDigest:h.runtimeDigest,addressEventId:acceptedCheckout.addressEventId,messageId:i.messageId,outboundWamid:i.message.context.id,eventAtMs:at,controlRevision:control.revision,quoteDigest:acceptedCheckout.quoteDigest};
  const id=visualJobId(ident,i.messageId,ordinal);if((await tx.get(db.doc(jobPath(id)))).exists)return null;
  const payloadDigest=digest(['visual-checkout-confirm-v1',confirmation,step.checkoutCommit]);
  log('queued');add(jobPath(id),{...ident,...runtimeFields,schema:2,mode:VISUAL_ADAPTER_MODE,internalCapability:VISUAL_CHECKOUT_RUNTIME_CAPABILITY,state:'queued',digest:h.digest,jobId:id,waId:i.waId,messageId:i.messageId,eventAtMs:at,entry,ordinal,baseHops:hops,startedAtMs,expiresAtMs,controlRevision:control.revision,step,checkoutConfirmation:confirmation,payloadDigest,createdAt:stamp()});
  add(sessionPath(cid),{...cursor,state:'awaiting_checkout',pendingJobId:id},false);
  add(claimPath(i.messageId),{...baseEvidence,...runtimeFields,state:'queued',jobId:id,runId,entry,payloadDigest,sourceEvidence:{kind:'button',contextWamid:i.message.context.id,nonceHash:acceptedCheckout.confirmNonceHash}});
  return {claimId:i.messageId,writes,...(current.customerProof?{customerCheckout:true as const}:{ownerTest:true as const})};
 }
 if(!step.outbound){log('ended');add(sessionPath(cid),{...cursor,state:'ended',terminal:step.terminal},false);add(claimPath(i.messageId),{...baseEvidence,state:'terminal',runId,entry,terminal:step.terminal});return {claimId:i.messageId,writes,...(current.ownerVerified?{ownerTest:true as const}:current.customerProof?{customerCheckout:true as const}:{})};}
 const id=visualJobId(ident,i.messageId,ordinal),old=await tx.get(db.doc(jobPath(id)));if(old.exists)return null;
 const built=buildReviewedVisualStepPayload(i.waId,step.outbound);if(!built)return null;
 const payloadDigest=visualPayloadDigest(built.payload,built.choices,step,built.addressProof);
 log('queued');
 add(jobPath(id),{...ident,...runtimeFields,...(reusableAddressCard?{reusableAddressCard}:{}),...(reuseChoice?{reuseChoice}:{}),...(pendingCheckout?{pendingCheckout}:{}),...(pendingMenu?{pendingMenu:true}:{}),...(quoteFallback?{checkoutQuoteFallback:true}:{}),...(profileQuoteRefresh?{profileQuoteRefresh:true}:{}),...(entry.mode==='initial'&&current.intakePrefix?{crmIntake:{assignNodeId:current.intakePrefix.assignNodeId,followUpNodeId:current.intakePrefix.followUpNodeId,actorUid:h.activatedBy}}:{}),schema:2,mode:VISUAL_ADAPTER_MODE,state:'queued',digest:h.digest,jobId:id,waId:i.waId,messageId:i.messageId,eventAtMs:at,entry,ordinal,baseHops:hops,startedAtMs,expiresAtMs,controlRevision:control.revision,step,payload:built.payload,choices:built.choices,...(built.addressProof?{addressProof:built.addressProof}:{}),payloadDigest,createdAt:stamp()});
 add(sessionPath(cid),{...cursor,state:'awaiting_send',pendingJobId:id},false);
 const sourceEvidence=formEvidence??(entry.mode==='initial'?(initialEvidence??{kind:'text',textDigest:hash(String((i.message as Row).text?.body))}):{kind:'button',contextWamid:i.message.context?.id,nonceHash:hash(String(i.message.interactive?.button_reply?.id))});
 add(claimPath(i.messageId),{...baseEvidence,...runtimeFields,...(reusableAddressCard?{reusableAddressCard}:{}),...(reuseChoice?{reuseChoice}:{}),...(pendingCheckout?{pendingCheckout}:{}),...(pendingMenu?{pendingMenu:true}:{}),...(quoteFallback?{checkoutQuoteFallback:true}:{}),...(profileQuoteRefresh?{profileQuoteRefresh:true}:{}),...(leadCapture?{leadProfileCapture:leadCapture}:{}),...(addressReview?{addressReview}:{}),state:'queued',jobId:id,runId,entry,payloadDigest,sourceEvidence});
 return {claimId:i.messageId,writes,...(current.ownerVerified?{ownerTest:true as const}:current.customerProof?{customerCheckout:true as const,...(entry.mode==='initial'?{crmIntake:true as const}:{})}:{})};
}
const registeredOwnerAuth=()=>{const app=getApps().find(a=>a.name==='[DEFAULT]');return app?getAuth(app):null;};
export async function inspectSignedVisualInbound(db:Firestore,tx:Transaction,i:Input){
 if(!VISUAL_OWNER_PILOT_RELEASE_ENABLED&&!visualCheckoutCustomerRuntimeAvailable(db))return null;const auth=registeredOwnerAuth();if(!auth)return null;
 return inspectCore(db,tx,i,true,auth);
}
export function writeSignedVisualInbound(db:Firestore,tx:Transaction,p:Plan){for(const w of p.writes){if(w.create)tx.create(db.doc(w.path),w.data);else if(w.merge)tx.update(db.doc(w.path),w.data);else tx.set(db.doc(w.path),w.data);}}
/** Reservation/acceptance logic for synthetic emulator only. Future real
 * dispatcher must reuse this transaction and perform final send-time guard. */
function sealedBase(j:Row,attemptId:string){return {jobId:j.jobId,attemptId,scope:j.scope,waId:j.waId,conversationId:j.conversationId,workflowId:j.workflowId,version:j.version,epoch:j.epoch,runId:j.runId,nodeId:j.nodeId,eventAtMs:j.eventAtMs,controlRevision:j.controlRevision,payload:j.payload,choices:j.choices,step:j.step,payloadDigest:j.payloadDigest,...(j.addressProof?{addressProof:j.addressProof}:{}),...(j.runtimeDigest?{runtimeDigest:j.runtimeDigest}:{})};}
function makeSealed(j:Row,attemptId:string):SealedVisualAttempt|null{
 try{const base={...sealedBase(j,attemptId),...(j.providerMediaId?{providerMediaId:j.providerMediaId}:{})};const wirePayload=reviewedVisualWire(base);if(!wirePayload)return null;const a={...base,sendPayloadDigest:digest(wirePayload),wirePayload};return reviewedVisualAttempt(a)?a:null;}catch{return null;}
}
const seal=(a:SealedVisualAttempt)=>digest([VISUAL_ADAPTER_MODE,a.jobId,a.attemptId,a.scope.accountId,a.scope.phoneNumberId,a.waId,a.conversationId,a.workflowId,a.version,a.epoch,a.runId,a.nodeId,a.eventAtMs,a.controlRevision,a.payloadDigest,a.sendPayloadDigest,...(a.runtimeDigest?[a.runtimeDigest]:[])]);
const attemptMatches=(a:SealedVisualAttempt,j:Row,p:Row|undefined)=>!!p&&p.schema===2&&p.mode===VISUAL_ADAPTER_MODE&&p.jobId===a.jobId&&p.attemptId===a.attemptId&&same(p.scope,a.scope)&&p.waIdHash===hash(a.waId)&&p.conversationId===a.conversationId&&p.payloadDigest===a.payloadDigest&&p.sendPayloadDigest===a.sendPayloadDigest&&p.reservationSeal===seal(a)&&j.attemptId===a.attemptId&&j.sendPayloadDigest===a.sendPayloadDigest&&j.reservationSeal===seal(a)&&j.payloadDigest===a.payloadDigest&&j.reservedAtMs===p.reservedAtMs&&j.runtimeDigest===a.runtimeDigest&&p.runtimeDigest===a.runtimeDigest&&j.providerMediaId===a.providerMediaId&&p.providerMediaId===a.providerMediaId&&(!a.providerMediaId||!!a.step.outbound?.videoBinding&&j.mediaBindingDigest===p.mediaBindingDigest&&j.mediaReservationSeal===p.mediaReservationSeal&&mediaMatches({...a,mediaBinding:a.step.outbound.videoBinding,mediaBindingDigest:j.mediaBindingDigest},j,p));
/** Durable provenance for an actual owner-pilot event and attempt. Current
 * owner proof controls new sends; immutable receipt + exact run claim also
 * allow a late signed status to record a previously attempted message after
 * Stop/expiry without letting it resume. Unrelated dormant/synthetic jobs
 * or missing run records are never reconciled by the production path. */
async function ownerAttemptProven(db:Firestore,tx:Transaction,j:Row,q?:Row,m?:Row){
 if(!hex(j.ownerChallengeId)||!hex(j.ownerProofDigest)||!scopeOk(j.scope)||!uuid(j.workflowId)||!pos(j.version)||!pos(j.epoch)||!hex(j.runId)||!hex(j.jobId)||!hex(j.messageId)||!wa(j.waId)||j.conversationId!==hash(j.scope.phoneNumberId+':'+j.waId)||!pos(j.eventAtMs))return false;
 const sk=scopeKey(j.scope),[claimRun,receipt,run,sourceClaim,sourceMessage]=await Promise.all([tx.get(db.doc(visualOwnerRunPath(sk,j.epoch))),tx.get(db.doc('whatsappOwnerSignedChallengeReceipts/'+j.ownerChallengeId)),tx.get(db.doc(runPath(j.workflowId,j.runId))),q?Promise.resolve(null):tx.get(db.doc(claimPath(j.messageId))),m?Promise.resolve(null):tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId))]);
 const c=claimRun.data(),r=receipt.data(),p=r?.proof as OwnerSignedProof|undefined,l=run.data(),ev=q??sourceClaim?.data(),msg=m??sourceMessage?.data();
 try{return !!c&&c.schema===1&&c.scopeKey===sk&&c.workflowId===j.workflowId&&c.version===j.version&&c.epoch===j.epoch&&c.ownerChallengeId===j.ownerChallengeId&&c.ownerProofDigest===j.ownerProofDigest&&c.recipientHash===hash(j.waId)&&c.runId===j.runId&&!!p&&p.schema===1&&p.purpose==='visual_workflow_pilot'&&p.challengeId===j.ownerChallengeId&&same(p.scope,j.scope)&&p.recipientHash===c.recipientHash&&p.conversationId===j.conversationId&&pos(p.consumedAtMs)&&p.expiresAtMs===p.consumedAtMs+15*60000&&j.eventAtMs>p.consumedAtMs&&j.eventAtMs<p.expiresAtMs&&visualOwnerProofDigest(p)===j.ownerProofDigest&&!!l&&l.schema===1&&l.scopeKey===sk&&l.workflowId===j.workflowId&&l.version===j.version&&l.epoch===j.epoch&&!!ev&&ev.schema===2&&ev.mode===VISUAL_ADAPTER_MODE&&ev.source==='signed_whatsapp_webhook'&&ev.state==='queued'&&same(ev.scope,j.scope)&&ev.ownerChallengeId===j.ownerChallengeId&&ev.ownerProofDigest===j.ownerProofDigest&&ev.jobId===j.jobId&&ev.runId===j.runId&&ev.messageId===j.messageId&&ev.conversationId===j.conversationId&&ev.waIdHash===c.recipientHash&&ev.eventAtMs===j.eventAtMs&&ev.payloadDigest===j.payloadDigest&&!!msg&&msg.direction==='inbound'&&msg.visualOwnerPilotEvidenceId===j.messageId&&msg.visualWorkflowClaimId===j.messageId&&msg.automationSuppressed!==true&&msg.waId===j.waId&&msg.phoneNumberId===j.scope.phoneNumberId&&wamid(msg.wamid)&&hash(j.scope.phoneNumberId+':'+msg.wamid)===j.messageId&&msg.messageAt instanceof Timestamp&&msg.messageAt.toMillis()===j.eventAtMs;}catch{return false;}
}
async function customerAttemptProven(db:Firestore,tx:Transaction,j:Row,q?:Row,m?:Row){
 if(j.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!hex(j.customerActivationProofDigest)||j.ownerChallengeId!==undefined||j.ownerProofDigest!==undefined||!scopeOk(j.scope)||!uuid(j.workflowId)||!pos(j.version)||!pos(j.epoch)||!hex(j.runId)||!hex(j.jobId)||!hex(j.messageId)||!wa(j.waId)||j.conversationId!==hash(j.scope.phoneNumberId+':'+j.waId)||!pos(j.eventAtMs))return false;
 const ap=customerActivationPath(j.scope,j.epoch),[activation,claimRun,run,sourceClaim,sourceMessage]=await Promise.all([tx.get(db.doc(ap)),tx.get(db.doc(ap+'/runs/'+j.runId)),tx.get(db.doc(runPath(j.workflowId,j.runId))),q?Promise.resolve(null):tx.get(db.doc(claimPath(j.messageId))),m?Promise.resolve(null):tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId))]);
 const p=exactCustomerCheckoutActivation(activation.data(),j.scope),c=claimRun.data(),l=run.data(),ev=q??sourceClaim?.data(),msg=m??sourceMessage?.data(),sk=scopeKey(j.scope);
 if(!p||p.activationProofDigest!==j.customerActivationProofDigest||p.workflowId!==j.workflowId||p.version!==j.version||p.epoch!==j.epoch||p.graphDigest!==j.digest||p.runtimeDigest!==j.runtimeDigest||p.enabledAtMs>=j.eventAtMs||!c||c.schema!==1||c.scopeKey!==sk||c.workflowId!==j.workflowId||c.version!==j.version||c.epoch!==j.epoch||!customerBound(j,c)||c.runId!==j.runId||c.conversationId!==j.conversationId||c.waIdHash!==hash(j.waId)||!hex(c.initialMessageId)||!l||l.schema!==1||l.scopeKey!==sk||l.workflowId!==j.workflowId||l.version!==j.version||l.epoch!==j.epoch||!ev||ev.schema!==2||ev.mode!==VISUAL_ADAPTER_MODE||ev.source!=='signed_whatsapp_webhook'||ev.state!=='queued'||!same(ev.scope,j.scope)||!customerBound(j,ev)||ev.jobId!==j.jobId||ev.runId!==j.runId||ev.messageId!==j.messageId||ev.conversationId!==j.conversationId||ev.waIdHash!==c.waIdHash||ev.eventAtMs!==j.eventAtMs||ev.payloadDigest!==j.payloadDigest||!msg||msg.direction!=='inbound'||msg.visualCustomerCheckoutEvidenceId!==j.messageId||msg.visualWorkflowClaimId!==j.messageId||msg.automationSuppressed===true||msg.ownerSignedChallengeId||msg.ownerPaymentPilotEvidenceId||msg.adInquiryEvidenceId||msg.privateGraphPilotEvidenceId||msg.privateGraphPilotHeldEvidenceId||msg.linearWorkflowEvidenceId||msg.orderServiceConsentEvidenceId||msg.visualOwnerPilotEvidenceId||msg.waId!==j.waId||msg.phoneNumberId!==j.scope.phoneNumberId||!wamid(msg.wamid)||hash(j.scope.phoneNumberId+':'+msg.wamid)!==j.messageId||!(msg.messageAt instanceof Timestamp)||msg.messageAt.toMillis()!==j.eventAtMs)return false;
 if(j.entry.mode==='initial'&&(c.initialMessageId!==j.messageId||msg.visualCrmEvidenceId!==j.messageId||j.crmIntake?.assignNodeId!==c.assignNodeId||j.crmIntake?.followUpNodeId!==c.followUpNodeId||j.crmIntake?.actorUid!==p.activatedBy))return false;
 // Every continuation and any initial reservation after queueing is backed by
 // the exact existing CRM receipt, not merely by a client-set marker.
 if(j.entry.mode!=='initial'||j.state!=='queued'){
  const r=(await tx.get(db.doc('whatsappWorkflowRuns/'+hash(j.conversationId+':'+c.initialMessageId)))).data(),receipt=hash(JSON.stringify(['visual-crm-v1',j.scope.phoneNumberId,j.workflowId,j.version,j.epoch,j.runId,c.assignNodeId,c.followUpNodeId]));
  if(!r||r.visualCrmReceiptId!==receipt||r.visualRunId!==j.runId||r.visualAssignNodeId!==c.assignNodeId||r.visualFollowUpNodeId!==c.followUpNodeId||!['created_assigned','created_unassigned','existing_lead'].includes(r.result))return false;
 }
 return true;
}
const currentAttemptBound=async(db:Firestore,tx:Transaction,current:Awaited<ReturnType<typeof activeGraph>>,j:Row,q?:Row,m?:Row)=>!!current&&(j.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?!!current.customerProof&&customerBound(current.head,j)&&await customerAttemptProven(db,tx,j,q,m):current.head.ownerChallengeId===j.ownerChallengeId&&current.head.providerProofDigest===j.ownerProofDigest&&await ownerAttemptProven(db,tx,j,q,m));
const durableAttemptProven=(db:Firestore,tx:Transaction,j:Row)=>j.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?customerAttemptProven(db,tx,j):ownerAttemptProven(db,tx,j);
/** The form event had atomically updated exactly one canonical lead.
 * Rebuild the unexposed quote against that committed revision before sealing
 * the original outbox job. No provider call or extra queue. Old quotes and
 * already-reserved/accepted attempts can never enter this path. */
async function refreshCheckoutQuoteAfterLeadProfile(db:Firestore,id:string,scope:Scope,now:number,ownerAuth?:PrivateOwnerAuthReader){
 if(!ownerAuth||!hex(id)||!scopeOk(scope)||!pos(now))return;
 const ref=db.doc(jobPath(id));
 await db.runTransaction(async tx=>{
  const snapshot=await tx.get(ref),j=snapshot.data();
  if(!j||j.profileQuoteRefresh!==true||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='queued'||j.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!same(j.scope,scope)||j.jobId!==id||!wa(j.waId)||!hex(j.messageId)||j.conversationId!==hash(scope.phoneNumberId+':'+j.waId)||j.attemptId!==undefined||j.providerAttemptStarted!==undefined||j.entry?.mode!=='reply'||j.entry.sourceHandle!==ADDRESS_FORM_PORT||!j.step?.outbound?.checkoutQuoteConfig||!j.step.outbound.quoteReview||visualPayloadDigest(j.payload,j.choices,j.step,j.addressProof)!==j.payloadDigest)return;
  const current=await activeGraph(db,tx,scope,now,ownerAuth,j.waId),sr=db.doc(sessionPath(j.conversationId)),qr=db.doc(claimPath(j.messageId));
  const [sess,claim,conv,msg,...stopRows]=await Promise.all([tx.get(sr),tx.get(qr),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]);
  const c=sess.data(),q=claim.data(),cd=conv.data(),m=msg.data(),control=await readAutomationControl(db,tx,j.conversationId),proof=q?.sourceEvidence,r=q?.addressReview,marker=q?.leadProfileCapture;
  if(!current?.customerProof||current.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||current.head.workflowId!==j.workflowId||current.head.version!==j.version||current.head.epoch!==j.epoch||current.head.digest!==j.digest||current.head.runtimeDigest!==j.runtimeDigest||!await currentAttemptBound(db,tx,current,j,q,m)||now<j.eventAtMs||now-j.eventAtMs>=DAY||now>=j.expiresAtMs||!automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)||stopRows.some(x=>x.exists)||!c||c.state!=='awaiting_send'||c.pendingJobId!==id||c.runId!==j.runId||c.lastInboundId!==j.messageId||c.hops!==j.ordinal||c.controlRevision!==j.controlRevision||c.runtimeDigest!==j.runtimeDigest||cd?.waId!==j.waId||cd?.phoneNumberId!==scope.phoneNumberId||!(cd.lastInboundAt instanceof Timestamp)||cd.lastInboundAt.toMillis()!==j.eventAtMs||q?.profileQuoteRefresh!==true||q.checkoutQuoteFallback===true||digest(q.entry)!==digest(j.entry)||!proof||proof.kind!=='address_form'||!wamid(proof.contextWamid)||!hex(proof.tokenHash)||!hex(proof.responseDigest)||!hex(proof.addressDigest)||m?.type!=='interactive'||m.content?.flowResponseDigest!==proof.responseDigest||!r||!r.address||digest(r.address)!==proof.addressDigest||marker?.schema!==1||marker.state!=='saved'||!hex(marker.formJobId)||!pos(marker.acceptedAtMs))return;
  const prior=(await tx.get(db.doc(bindingPath(scope.phoneNumberId,proof.contextWamid)))).data(),asset=current.formAssets?.find(p=>p.nodeId===j.entry.nodeId)?.binding;
  if(!prior||!asset||prior.schema!==2||prior.mode!==VISUAL_ADAPTER_MODE||!same(prior.scope,scope)||!customerBound(j,prior)||prior.runId!==j.runId||prior.workflowId!==j.workflowId||prior.version!==j.version||prior.epoch!==j.epoch||prior.runtimeDigest!==j.runtimeDigest||prior.nodeId!==j.entry.nodeId||prior.conversationId!==j.conversationId||prior.waIdHash!==hash(j.waId)||prior.tokenHash!==proof.tokenHash||prior.flowId!==asset.flowId||prior.schemaDigest!==asset.schemaDigest||prior.configDigest!==asset.configDigest||prior.jobId!==marker.formJobId||prior.acceptedAtMs!==marker.acceptedAtMs)return;
  const planned=planVisualSegment(current.graph,j.entry,{windowOpen:true,sessionHops:j.baseHops,startedAtMs:j.startedAtMs,expiresAtMs:j.expiresAtMs,now},current);
  if(!planned?.outbound?.checkoutQuoteConfig||planned.hops+j.baseHops!==j.ordinal||visualJobId(j as Identity,j.messageId,j.ordinal)!==id)return;
  // The existing unexposed quote's only legitimate divergence is the
  // immutable lead-version digest changed by this exact form write.
  const stripAddress=(x:Row)=>{const {identityPlanDigest,...rest}=x;return rest;};
  const stripQuote=(x:Row)=>{const {identityPlanDigest,quoteDigest,...rest}=x;return rest;};
  let prepared:Awaited<ReturnType<typeof prepareVisualCheckoutReview>>=null;
  if(await verifySignedLeadFormApplied(db,tx,claim,marker,r.address))try{prepared=await prepareVisualCheckoutReview(db,tx,{run:r,waId:j.waId,eventId:j.messageId,eventAtMs:j.eventAtMs,expiresAtMs:j.expiresAtMs,now,address:r.address,addressDigest:proof.addressDigest,config:planned.outbound.checkoutQuoteConfig,productPrice:current.productPrice});}catch{/* safe nonfinancial handoff below */}
  const sameReview=!!prepared&&prepared.body===j.step.outbound.body&&digest(stripAddress(prepared.addressReview))===digest(stripAddress(r))&&digest(stripQuote(prepared.quoteReview))===digest(stripQuote(j.step.outbound.quoteReview))&&digest(prepared.buttons)===digest(j.step.outbound.buttons);
  let step,payload=j.payload,choices=j.choices;
  if(sameReview&&prepared)step={...planned,outbound:{...planned.outbound,body:prepared.body,buttons:prepared.buttons,quoteReview:prepared.quoteReview}};
  else{step=checkoutQuoteFallbackPlan(planned);if(!step?.outbound)return;const built=buildReviewedVisualStepPayload(j.waId,step.outbound);if(!built)return;payload=built.payload;choices=built.choices;}
  const payloadDigest=visualPayloadDigest(payload,choices,step,j.addressProof);
  tx.update(ref,{step,payload,choices,payloadDigest,profileQuoteRefresh:FieldValue.delete(),...(sameReview?{}:{checkoutQuoteFallback:true}),updatedAt:stamp()});
  tx.update(qr,{payloadDigest,profileQuoteRefresh:FieldValue.delete(),addressReview:sameReview&&prepared?prepared.addressReview:FieldValue.delete(),...(sameReview?{}:{checkoutQuoteFallback:true})});
 });
}
async function reserveCore(db:Firestore,id:string,scope:Scope,now:number,allowMedia=false,ownerAuth?:PrivateOwnerAuthReader){
 if(!hex(id)||!scopeOk(scope)||!pos(now))return null;
 const ref=db.doc(jobPath(id));
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='queued'||!same(j.scope,scope)||j.jobId!==id||!wa(j.waId)||!hex(j.messageId)||!hex(j.conversationId)||j.conversationId!==hash(scope.phoneNumberId+':'+j.waId)||!hex(j.payloadDigest))return null;
  const current=await activeGraph(db,tx,scope,now,ownerAuth,j.waId),[sess,claim,conv,msg,...stopRows]=await Promise.all([tx.get(db.doc(sessionPath(j.conversationId))),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]);
  const c=sess.data(),q=claim.data(),cd=conv.data(),m=msg.data(),control=await readAutomationControl(db,tx,j.conversationId);
  const planContext={windowOpen:now-j.eventAtMs<DAY,sessionHops:j.baseHops,startedAtMs:j.startedAtMs,expiresAtMs:j.expiresAtMs,now};let step=current&&(j.reuseChoice?.action==='edit'?planVisualSegment(current.graph,j.reuseChoice.sourceEntry,planContext,current):j.pendingMenu===true?pendingMenuPlan(planVisualSegment(current.graph,{mode:'initial'},planContext,current)):planVisualSegment(current.graph,j.entry,planContext,current));
  if(j.reuseChoice&&digest(j.reuseChoice)!==digest(q?.reuseChoice))step=null;
  if(current?.customerProof&&j.reusableAddressCard&&step?.outbound?.action==='address'){
   const prior=await readReusableVisualAddress(db,tx,{scope:j.scope,waId:j.waId,conversationId:j.conversationId,reference:j.reusableAddressCard.pointer?.reference,fingerprint:j.reusableAddressCard.pointer?.fingerprint,currentActivation:current.customerProof}),asset=step.outbound.addressBinding;
   if(!prior||!asset||prior.form.flowId!==asset.flowId||prior.form.schemaDigest!==asset.schemaDigest||prior.form.configDigest!==asset.configDigest||digest(prior.pointer)!==digest(j.reusableAddressCard.pointer)||digest(j.reusableAddressCard)!==digest(q?.reusableAddressCard)||digest(j.reusableAddressCard.sourceEntry)!==digest(j.entry)||await inspectOpenVisualPayment(db,tx,{scope:j.scope,conversationId:j.conversationId,waId:j.waId})!=='clear')step=null;else step=reusableAddressPlan(step);
  }
  if(current?.customerProof&&j.pendingCheckout&&step){const open=await inspectOpenVisualPaymentDetail(db,tx,{scope:j.scope,conversationId:j.conversationId,waId:j.waId});if(digest(open)!==digest(j.pendingCheckout)||digest(q?.pendingCheckout)!==digest(open))step=null;else step=pendingControlPlan(step,current.graph.nodes.find(n=>n.type==='trigger')!.id,open);}
  if(j.pendingMenu===true&&q?.pendingMenu!==true)step=null;
  let quoteSame=j.profileQuoteRefresh!==true&&q?.profileQuoteRefresh!==true;
  if(j.checkoutQuoteFallback===true||q?.checkoutQuoteFallback===true){
   const source=q?.sourceEvidence,fallback=step&&checkoutQuoteFallbackPlan(step,q?.leadProfileCapture?.state==='held_payment');
   if(!current?.customerProof||j.checkoutQuoteFallback!==true||q?.checkoutQuoteFallback!==true||q.addressReview!==undefined||j.entry?.mode!=='reply'||j.entry.sourceHandle!==ADDRESS_FORM_PORT||source?.kind!=='address_form'||!hex(source.addressDigest)||!fallback)quoteSame=false;
   else step=fallback;
  }
  if(step?.outbound?.checkoutQuoteConfig){const r=q?.addressReview,proof=q?.sourceEvidence;
   try{const prepared=r&&['address_form','verified_prior_address'].includes(proof?.kind)&&await prepareVisualCheckoutReview(db,tx,{run:r,waId:j.waId,eventId:j.messageId,eventAtMs:j.eventAtMs,expiresAtMs:j.expiresAtMs,now,address:r.address,addressDigest:proof.addressDigest,config:step.outbound.checkoutQuoteConfig,productPrice:current?.productPrice});if(!prepared||checkoutDigest(prepared.addressReview)!==checkoutDigest(r))quoteSame=false;else step={...step,outbound:{...step.outbound,body:prepared.body,buttons:prepared.buttons,quoteReview:prepared.quoteReview}};}catch{quoteSame=false;}
  }
  let good=quoteSame&&!!current&&(!ownerAuth||await currentAttemptBound(db,tx,current,j,q,m))&&(current.capability!==VISUAL_VIDEO_RUNTIME_CAPABILITY||allowMedia)&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&current.head.runtimeDigest===j.runtimeDigest&&(current.customerProof||current.head.recipientHash===hash(j.waId))&&
    now>=j.eventAtMs&&now-j.eventAtMs<DAY&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists)&&
    !!c&&c.state==='awaiting_send'&&c.pendingJobId===id&&c.runId===j.runId&&c.lastInboundId===j.messageId&&c.hops===j.ordinal&&c.controlRevision===j.controlRevision&&c.runtimeDigest===j.runtimeDigest&&
    q?.source==='signed_whatsapp_webhook'&&q.mode===VISUAL_ADAPTER_MODE&&q.state==='queued'&&q.jobId===id&&q.runId===j.runId&&q.messageId===j.messageId&&q.conversationId===j.conversationId&&digest(q.entry)===digest(j.entry)&&q.payloadDigest===j.payloadDigest&&q.runtimeDigest===j.runtimeDigest&&q.eventAtMs===j.eventAtMs&&q.waIdHash===hash(j.waId)&&same(q.scope,scope)&&
    m?.visualWorkflowClaimId===j.messageId&&(!current.ownerVerified||m.visualOwnerPilotEvidenceId===j.messageId)&&m.direction==='inbound'&&m.waId===j.waId&&m.phoneNumberId===scope.phoneNumberId&&wamid(m.wamid)&&hash(scope.phoneNumberId+':'+m.wamid)===j.messageId&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===j.eventAtMs&&!m.adInquiryEvidenceId&&!m.ownerPaymentPilotEvidenceId&&!m.privateGraphPilotEvidenceId&&
    cd?.waId===j.waId&&cd.phoneNumberId===scope.phoneNumberId&&(!cd.ctwaTracked||current.ownerVerified||current.customerProof)&&await exactServiceContext(db,tx,j,c,cd)&&
    !!step?.outbound&&digest(step)===digest(j.step)&&step.hops+j.baseHops===j.ordinal&&visualPayloadDigest(j.payload,j.choices,j.step,j.addressProof)===j.payloadDigest;
  if(good&&j.entry.mode==='initial')good=current?.customerProof?!!current.intakePrefix&&exactCustomerInitialEvidence(q?.sourceEvidence,m):q?.sourceEvidence?.kind==='text'&&m?.type==='text'&&typeof m.content?.text==='string'&&hash(m.content.text)===q.sourceEvidence.textDigest&&matchVisualText(current!.graph,m.content.text);
  if(good&&j.entry.mode==='reply'){
   const proof=q?.sourceEvidence;
   if(proof?.kind==='verified_prior_address'){
    const prior=current?.customerProof&&j.reuseChoice?.action==='use'?await readReusableVisualAddress(db,tx,{scope:j.scope,waId:j.waId,conversationId:j.conversationId,reference:proof.priorAddress?.reference,fingerprint:proof.priorAddress?.fingerprint,currentActivation:current.customerProof}):null,card=wamid(proof.contextWamid)?(await tx.get(db.doc(bindingPath(scope.phoneNumberId,proof.contextWamid)))).data():null,asset=current?.formAssets?.find(p=>p.nodeId===j.entry.nodeId)?.binding;
    good=!!prior&&!!asset&&!!card&&digest(prior.pointer)===digest(proof.priorAddress)&&digest(prior.pointer)===digest(j.reuseChoice?.pointer)&&prior.form.flowId===asset.flowId&&prior.form.schemaDigest===asset.schemaDigest&&prior.form.configDigest===asset.configDigest&&j.entry.sourceHandle===ADDRESS_FORM_PORT&&card.schema===2&&card.mode===VISUAL_ADAPTER_MODE&&customerBound(j,card)&&card.runId===j.runId&&card.workflowId===j.workflowId&&card.version===j.version&&card.epoch===j.epoch&&card.runtimeDigest===j.runtimeDigest&&card.nodeId===j.entry.nodeId&&card.conversationId===j.conversationId&&card.waIdHash===hash(j.waId)&&digest(card.reusableAddressCard?.pointer)===digest(prior.pointer)&&Array.isArray(card.choices)&&card.choices.some((x:Row)=>x.choiceId==='use_saved_address'&&x.nonceHash===proof.nonceHash)&&m?.type==='interactive'&&typeof m.content?.replyId==='string'&&hash(m.content.replyId)===proof.nonceHash&&await inspectOpenVisualPayment(db,tx,{scope:j.scope,conversationId:j.conversationId,waId:j.waId})==='clear';
   }else if(proof?.kind==='address_form'){
    if(![VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(current?.capability??'')||j.entry.sourceHandle!==ADDRESS_FORM_PORT||!wamid(proof.contextWamid)||!hex(proof.tokenHash)||!hex(proof.responseDigest)||!hex(proof.addressDigest)||m?.type!=='interactive'||m.content?.flowResponseDigest!==proof.responseDigest)good=false;
    else{const prior=(await tx.get(db.doc(bindingPath(scope.phoneNumberId,proof.contextWamid)))).data(),asset=current?.formAssets?.find(p=>p.nodeId===j.entry.nodeId)?.binding;good=!!prior&&!!asset&&prior.schema===2&&prior.mode===VISUAL_ADAPTER_MODE&&same(prior.scope,scope)&&prior.runId===j.runId&&prior.workflowId===j.workflowId&&prior.version===j.version&&prior.epoch===j.epoch&&prior.runtimeDigest===j.runtimeDigest&&prior.nodeId===j.entry.nodeId&&prior.conversationId===j.conversationId&&prior.waIdHash===hash(j.waId)&&prior.tokenHash===proof.tokenHash&&prior.flowId===asset.flowId&&prior.schemaDigest===asset.schemaDigest&&prior.configDigest===asset.configDigest;}
   }else if(proof?.kind!=='button'||!wamid(proof.contextWamid)||!hex(proof.nonceHash)||m?.type!=='interactive'||typeof m.content?.replyId!=='string'||hash(m.content.replyId)!==proof.nonceHash)good=false;
   else{const prior=(await tx.get(db.doc(bindingPath(scope.phoneNumberId,proof.contextWamid)))).data();good=!!prior&&prior.schema===2&&prior.mode===VISUAL_ADAPTER_MODE&&same(prior.scope,scope)&&prior.runId===j.runId&&prior.workflowId===j.workflowId&&prior.version===j.version&&prior.epoch===j.epoch&&prior.runtimeDigest===j.runtimeDigest&&prior.nodeId===j.entry.nodeId&&prior.conversationId===j.conversationId&&prior.waIdHash===hash(j.waId)&&Array.isArray(prior.choices)&&prior.choices.some((x:Row)=>x.nonceHash===proof.nonceHash&&'button:'+x.choiceId===j.entry.sourceHandle)&&(!j.reuseChoice||digest(prior.reusableAddressCard?.pointer)===digest(j.reuseChoice.pointer)&&digest(prior.reusableAddressCard?.sourceEntry)===digest(j.reuseChoice.sourceEntry));}
  }
  if(good)try{good=visualJobId(j as Identity,j.messageId,j.ordinal)===id;const p=j.payload;if(step!.outbound!.action==='address'){const token=p?.interactive?.action?.parameters?.flow_token;const built=typeof token==='string'?buildReviewedVisualStepPayload(j.waId,step!.outbound!,()=>token.slice(5)):null;good=good&&!!built&&digest(built.payload)===digest(p)&&digest(built.choices)===digest(j.choices)&&digest(built.addressProof)===digest(j.addressProof);}
   else if(step!.outbound!.action==='text'){good=good&&digest(buildVisualServicePayload(j.waId,step!.outbound!.body).payload)===digest(p)&&Array.isArray(j.choices)&&j.choices.length===0;}else{const nonce=Array.isArray(p?.interactive?.action?.buttons)?p.interactive.action.buttons.map((b:Row)=>typeof b.reply?.id==='string'?b.reply.id.slice(4):''):[];let index=0;const built=buildVisualServicePayload(j.waId,step!.outbound!.body,step!.outbound!.buttons,()=>nonce[index++]);good=good&&digest(built.payload)===digest(p)&&digest(built.choices)===digest(j.choices);}}catch{good=false;}
  if(good&&step?.outbound?.videoBinding){const binding=step.outbound.videoBinding;good=allowMedia&&hex(j.runtimeDigest)&&workflowVideoRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+binding.id)),binding);}
  if(!good){logTransition(db,tx,j,'held','signed_context_changed');tx.update(ref,{state:'held',holdReason:'signed_context_changed',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(db.doc(sessionPath(j.conversationId)),{state:'held',holdReason:'signed_context_changed',updatedAt:stamp()});return null;}
  const attemptId=randomBytes(32).toString('hex'),ar=db.doc(attemptPath(attemptId));if((await tx.get(ar)).exists)return null;
  const runtimeFields=j.runtimeDigest?{runtimeDigest:j.runtimeDigest}:{};
  let crmFields:Row={};
  if(current?.customerProof&&j.entry.mode==='initial'){
   const prefix=current.intakePrefix; if(!prefix||j.crmIntake?.assignNodeId!==prefix.assignNodeId||j.crmIntake?.followUpNodeId!==prefix.followUpNodeId||j.crmIntake?.actorUid!==current.customerProof.activatedBy)return null;
   // Validate every later reservation shape before the CRM adapter starts writes.
   if(j.step?.outbound?.videoBinding?!makeMediaReservation(j,attemptId):!makeSealed(j,attemptId))return null;
   const crm=await executeVisualCrmNodesInTransaction(db,tx,{workflowId:j.workflowId,version:j.version,epoch:j.epoch,runId:j.runId,assignNodeId:prefix.assignNodeId,followUpNodeId:prefix.followUpNodeId,conversationId:j.conversationId,messageId:j.messageId,waId:j.waId,phoneNumberId:scope.phoneNumberId,actorUid:current.customerProof.activatedBy,eventAtMs:j.eventAtMs,followUpMinutes:60});
   if(!['created_assigned','created_unassigned','existing_lead'].includes(crm.result)){logTransition(db,tx,j,'held','crm_internal_held');tx.update(ref,{state:'held',holdReason:'crm_internal_held',updatedAt:stamp()});tx.update(db.doc(sessionPath(j.conversationId)),{state:'held',holdReason:'crm_internal_held',updatedAt:stamp()});return null;}
   crmFields={crmIntakeCompleted:true,crmIntakeOutcome:crm.result};
  }
  if(j.step?.outbound?.videoBinding){
   const a=makeMediaReservation(j,attemptId);if(!a)return null;const mediaReservationSeal=mediaSeal(a);
   tx.create(ar,{schema:2,mode:VISUAL_ADAPTER_MODE,attemptId,jobId:id,scope,waIdHash:hash(j.waId),conversationId:j.conversationId,payloadDigest:a.payloadDigest,...runtimeFields,mediaBindingDigest:a.mediaBindingDigest,mediaReservationSeal,reservedAtMs:now,state:'media_reserved',createdAt:stamp()});
   logTransition(db,tx,j,'send_reserved',null);tx.update(ref,{...crmFields,state:'media_reserved',attemptId,mediaBindingDigest:a.mediaBindingDigest,mediaReservationSeal,reservedAtMs:now,updatedAt:stamp()});return a;
  }
  const a=makeSealed(j,attemptId);if(!a)return null;
  const reservationSeal=seal(a);
  tx.create(ar,{schema:2,mode:VISUAL_ADAPTER_MODE,attemptId,jobId:id,scope,waIdHash:hash(j.waId),conversationId:j.conversationId,payloadDigest:a.payloadDigest,...runtimeFields,sendPayloadDigest:a.sendPayloadDigest,reservationSeal,reservedAtMs:now,state:'reserved',createdAt:stamp()});
  logTransition(db,tx,j,'send_reserved',null);tx.update(ref,{...crmFields,state:'send_reserved',attemptId,sendPayloadDigest:a.sendPayloadDigest,reservationSeal,reservedAtMs:now,updatedAt:stamp()});return a;
 });
}
/** Separate media reservation seal: no provider ID or final message digest until upload returns. */
function makeMediaReservation(j:Row,attemptId:string):SealedVisualMediaReservation|null{
 try{const base=sealedBase(j,attemptId),mediaBinding=base.step?.outbound?.videoBinding;if(!mediaBinding||!hex(base.runtimeDigest)||!reviewedVisualBase(base))return null;return {...base,mediaBinding,mediaBindingDigest:workflowVideoDigest(mediaBinding)};}catch{return null;}
}
const mediaSeal=(a:SealedVisualMediaReservation)=>digest(['visual-mp4-reservation-v1',a.jobId,a.attemptId,a.scope,a.waId,a.conversationId,a.workflowId,a.version,a.epoch,a.runId,a.nodeId,a.eventAtMs,a.controlRevision,a.payloadDigest,a.runtimeDigest,a.mediaBindingDigest]);
function mediaMatches(a:SealedVisualMediaReservation,j:Row,p:Row|undefined){
 try{const exact=makeMediaReservation(j,a.attemptId);
 return !!p&&!!exact&&reviewedVisualBase(a)&&mediaSeal(exact)===mediaSeal(a)&&workflowVideoDigest(a.mediaBinding)===a.mediaBindingDigest&&p.schema===2&&p.mode===VISUAL_ADAPTER_MODE&&p.jobId===a.jobId&&p.attemptId===a.attemptId&&same(p.scope,a.scope)&&p.waIdHash===hash(a.waId)&&p.conversationId===a.conversationId&&p.payloadDigest===a.payloadDigest&&p.runtimeDigest===a.runtimeDigest&&p.mediaBindingDigest===a.mediaBindingDigest&&p.mediaReservationSeal===mediaSeal(a)&&j.jobId===a.jobId&&j.attemptId===a.attemptId&&j.payloadDigest===a.payloadDigest&&j.runtimeDigest===a.runtimeDigest&&j.mediaBindingDigest===a.mediaBindingDigest&&j.mediaReservationSeal===mediaSeal(a)&&j.reservedAtMs===p.reservedAtMs;}catch{return false;}
}
/** Read-only proof for retiring an abandoned initial MP4 reservation. The
 * worker timeout is 60 seconds; require 180 seconds from last media reservation/
 * upload start, and exact durable no-message-attempt state on both records.
 * A new inbound creates a new run; no old upload or send is resumed. */
const STALE_INITIAL_MEDIA_GRACE_MS=180000;
/** A revised line configuration cannot inherit an obsolete actionable card.
 * Only a new ordinary signed inbound can retire an earlier epoch that was
 * demonstrably waiting for a non-financial provider-accepted message. */
function reusableAddressPlan(step:NonNullable<ReturnType<typeof planVisualSegment>>):NonNullable<ReturnType<typeof planVisualSegment>>{return {hops:step.hops,outbound:{action:'buttons',nodeId:step.outbound!.nodeId,body:'Use the delivery details you submitted earlier? / ಹಿಂದಿನ ವಿತರಣೆಯ ವಿವರಗಳನ್ನು ಬಳಸಬೇಕೆ?',buttons:[{id:'use_saved_address',title:'Use saved address'},{id:'edit_saved_address',title:'Edit address'},{id:'reuse_menu',title:'Main Menu'}]},terminal:null,awaitingReply:true};}
function pendingContinuationPlan():NonNullable<ReturnType<typeof planVisualSegment>>{return {hops:1,outbound:null,terminal:'end' as const,awaitingReply:false};}
function pendingMenuPlan(step:ReturnType<typeof planVisualSegment>):ReturnType<typeof planVisualSegment>{if(!step?.outbound||step.outbound.action!=='buttons')return null;const {videoBinding,...out}=step.outbound;return {...step,outbound:out};}
function pendingControlPlan(step:NonNullable<ReturnType<typeof planVisualSegment>>,fallbackNode:string,open:OpenPaymentDetail):NonNullable<ReturnType<typeof planVisualSegment>>{
 const actionable=open.state==='pending'&&['sent','cancel_reserved','cancel_unknown'].includes(open.providerState),buttons=actionable?[{id:'resume_payment',title:'Resume payment'},{id:'change_payment',title:'Change payment'},{id:'payment_menu',title:'Main Menu'}]:[];
 const body=actionable?'You already have a payment link. Changing payment closes the unpaid link after verification. / ನಿಮ್ಮ ಹಿಂದಿನ ಪಾವತಿ ಲಿಂಕ್ ಇದೆ. ಪಾವತಿ ಬದಲಿಸುವ ಮೊದಲು ಪರಿಶೀಲಿಸುತ್ತೇವೆ.':'Our team needs to review your earlier payment. No new payment or order has been created. / ನಿಮ್ಮ ಹಿಂದಿನ ಪಾವತಿಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸುತ್ತದೆ.';
 return {hops:step.hops,outbound:{action:actionable?'buttons':'text',nodeId:step.outbound?.nodeId??step.checkoutCommit?.nodeId??fallbackNode,body,buttons},terminal:actionable?null:'handoff',awaitingReply:actionable};
}
const wmDifferent=(a:unknown,b:unknown)=>wamid(a)&&wamid(b)&&a!==b;
const safeServicePlan=(step:Row)=>!!step?.outbound&&['text','buttons'].includes(step.outbound.action)&&!step.checkoutCommit&&!step.outbound.checkoutQuoteConfig&&!step.outbound.quoteReview&&!step.outbound.videoBinding;
const safeServiceChoice=(j:Row)=>safeServicePlan(j.step)&&j.internalCapability===undefined&&j.checkoutConfirmation===undefined&&j.checkoutQuoteFallback!==true&&j.pendingCheckout===undefined&&j.pendingMenu!==true&&j.reusableAddressCard===undefined&&j.reuseChoice===undefined;
async function exactServiceContext(db:Firestore,tx:Transaction,j:Row,c:Row|undefined,cd:Row|undefined){
 if(cd?.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&(cd.lastInboundMessageId===undefined||cd.lastInboundMessageId===j.messageId))return true;
 if(j.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!safeServiceChoice(j)||!c||!c.ignoredContext||c.pendingJobId!==j.jobId||c.lastInboundId!==j.messageId)return false;
 const x=c.ignoredContext;if(!hex(x.eventId)||x.jobId!==j.jobId||x.pendingMessageId!==j.messageId||!pos(x.eventAtMs)||x.eventAtMs<=j.eventAtMs||!(cd?.lastInboundAt instanceof Timestamp)||cd.lastInboundAt.toMillis()!==x.eventAtMs||cd.lastInboundMessageId!==x.eventId)return false;
 const [claim,msg]=await Promise.all([tx.get(db.doc(claimPath(x.eventId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+x.eventId))]),q=claim.data(),m=msg.data();
 return !!q&&q.state==='ignored_stale_context'&&q.source==='signed_whatsapp_webhook'&&q.jobId===j.jobId&&q.pendingMessageId===j.messageId&&q.eventAtMs===x.eventAtMs&&q.runId===j.runId&&q.workflowId===j.workflowId&&q.version===j.version&&q.epoch===j.epoch&&q.customerActivationProofDigest===j.customerActivationProofDigest&&q.conversationId===j.conversationId&&q.waIdHash===hash(j.waId)&&!!m&&m.direction==='inbound'&&m.visualWorkflowClaimId===x.eventId&&m.visualCustomerCheckoutEvidenceId===x.eventId&&m.automationSuppressed!==true&&m.waId===j.waId&&m.phoneNumberId===j.scope.phoneNumberId&&wamid(m.wamid)&&hash(j.scope.phoneNumberId+':'+m.wamid)===x.eventId&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===x.eventAtMs;
}
async function inspectPriorEpochPrecheckoutWait(db:Firestore,tx:Transaction,c:Row,i:Input,h:Row,at:number,sameEpochIdle=false){
 if(c.state!=='waiting_reply'||c.pendingJobId||!same(c.scope,i.scope)||c.conversationId!==i.conversationId||c.waIdHash!==hash(i.waId)||c.workflowId!==h.workflowId||c.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!pos(c.epoch)||(sameEpochIdle?c.epoch!==h.epoch:c.epoch>=h.epoch)||!hex(c.lastInboundId)||!pos(c.lastInboundAtMs)||at<=c.lastInboundAtMs||!hex(c.runId)||!hex(c.runtimeDigest)||!hex(c.customerActivationProofDigest)||!c.waiting||!hex(c.waiting.jobId)||!wamid(c.waiting.outboundWamid))return null;
 const [job,bind,out]=await Promise.all([tx.get(db.doc(jobPath(c.waiting.jobId))),tx.get(db.doc(bindingPath(i.phoneNumberId,c.waiting.outboundWamid))),tx.get(db.doc(conversationPath(c.conversationId)+'/messages/'+hash(i.phoneNumberId+':'+c.waiting.outboundWamid)))]);
 const j=job.data(),b=bind.data(),m=out.data();
 if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='accepted'||j.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||j.workflowId!==c.workflowId||j.version!==c.version||j.epoch!==c.epoch||j.runtimeDigest!==c.runtimeDigest||j.customerActivationProofDigest!==c.customerActivationProofDigest||j.conversationId!==c.conversationId||j.waId!==i.waId||j.runId!==c.runId||j.messageId!==c.lastInboundId||j.eventAtMs!==c.lastInboundAtMs||j.jobId!==c.waiting.jobId||j.nodeId!==c.nodeId||j.outboundWamid!==c.waiting.outboundWamid||j.providerAttemptStarted!==true||!pos(j.providerAttemptAtMs)||!hex(j.attemptId)||j.checkoutConfirmation!==undefined||j.internalCapability!==undefined||!['buttons','address'].includes(j.step?.outbound?.action))return null;
 const p=(await tx.get(db.doc(attemptPath(j.attemptId)))).data(),a=makeSealed(j,j.attemptId);
 if(!a||!p||p.state!=='accepted'||p.providerAttemptStarted!==undefined&&p.providerAttemptStarted!==true||p.providerAttemptAtMs!==j.providerAttemptAtMs||p.outboundWamid!==j.outboundWamid||!attemptMatches(a,j,p)||!b||b.schema!==2||b.mode!==VISUAL_ADAPTER_MODE||!same(b.scope,j.scope)||!customerBound(j,b)||b.workflowId!==j.workflowId||b.version!==j.version||b.epoch!==j.epoch||b.runId!==j.runId||b.nodeId!==j.nodeId||b.conversationId!==j.conversationId||b.waIdHash!==c.waIdHash||b.jobId!==j.jobId||b.attemptId!==j.attemptId||b.runtimeDigest!==j.runtimeDigest||b.payloadDigest!==j.payloadDigest||b.sendPayloadDigest!==j.sendPayloadDigest||b.outboundWamid!==j.outboundWamid||b.acceptedAtMs!==c.waiting.acceptedAtMs||!m||m.direction!=='outbound'||m.wamid!==j.outboundWamid||m.phoneNumberId!==i.phoneNumberId||m.waId!==i.waId||m.visualWorkflowJobId!==j.jobId||m.visualWorkflowAttemptId!==j.attemptId||!['sent','delivered','read'].includes(m.status)||!await customerAttemptProven(db,tx,j))return null;
 return j;
}
async function inspectRecoverableWelcomeMediaReservation(db:Firestore,tx:Transaction,c:Row,i:Input,h:Row,at:number){
 if(!['awaiting_send','held'].includes(c.state)||c.waiting!==null||!same(c.scope,i.scope)||c.conversationId!==i.conversationId||c.waIdHash!==hash(i.waId)||c.workflowId!==h.workflowId||c.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!pos(c.epoch)||c.epoch>h.epoch||!hex(c.pendingJobId)||!hex(c.lastInboundId)||!pos(c.lastInboundAtMs)||at<=c.lastInboundAtMs||!hex(c.runId)||!hex(c.runtimeDigest)||!hex(c.customerActivationProofDigest))return null;
 const j=(await tx.get(db.doc(jobPath(c.pendingJobId)))).data();
 if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||j.workflowId!==c.workflowId||j.version!==c.version||j.epoch!==c.epoch||j.runtimeDigest!==c.runtimeDigest||j.customerActivationProofDigest!==c.customerActivationProofDigest||j.conversationId!==c.conversationId||j.waId!==i.waId||j.runId!==c.runId||j.messageId!==c.lastInboundId||j.eventAtMs!==c.lastInboundAtMs||j.jobId!==c.pendingJobId||!hex(j.attemptId)||!['media_reserved','media_uploading','held'].includes(j.state)||j.providerAttemptStarted===true||j.providerAttemptAtMs!==undefined||j.outboundWamid!==undefined||j.providerMediaId!==undefined||j.sendPayloadDigest!==undefined||j.reservationSeal!==undefined||!pos(j.reservedAtMs))return null;
 const alreadyHeld=c.state==='held';
 if(alreadyHeld?j.state!=='held'||!['media_message_context_changed','media_upload_context_changed'].includes(j.holdReason)||c.holdReason!==j.holdReason||!(j.entry?.mode==='initial'&&j.crmIntakeCompleted===true||j.entry?.mode==='reply'&&['button:menu','button:main_menu'].includes(j.entry.sourceHandle)):j.state==='held'||j.entry?.mode!=='initial'||j.crmIntakeCompleted!==true)return null;
 const p=(await tx.get(db.doc(attemptPath(j.attemptId)))).data();
 if(!p||p.state!==j.state||p.providerAttemptStarted===true||p.providerAttemptAtMs!==undefined||p.outboundWamid!==undefined||p.providerMediaId!==undefined||p.sendPayloadDigest!==undefined||p.reservationSeal!==undefined)return null;
 let last=j.reservedAtMs;
 if(j.state==='media_uploading'||alreadyHeld&&j.mediaUploadStarted===true){
  if(j.mediaUploadStarted!==true||p.mediaUploadStarted!==true||!pos(j.mediaUploadAtMs)||j.mediaUploadAtMs!==p.mediaUploadAtMs||j.mediaUploadAtMs<j.reservedAtMs)return null;
  last=j.mediaUploadAtMs;
 }else if(j.mediaUploadStarted===true||p.mediaUploadStarted===true||j.mediaUploadAtMs!==undefined||p.mediaUploadAtMs!==undefined)return null;
 if(!alreadyHeld&&i.now-last<STALE_INITIAL_MEDIA_GRACE_MS||at<=last)return null;
 const a=makeMediaReservation(j,j.attemptId);
 if(!a||!mediaMatches(a,j,p)||!await customerAttemptProven(db,tx,j))return null;
 return {job:j,attemptId:j.attemptId,alreadyHeld};
}
async function mediaControl(db:Firestore,tx:Transaction,j:Row,a:SealedVisualMediaReservation,now:number,ownerAuth?:PrivateOwnerAuthReader){
 const sr=db.doc(sessionPath(j.conversationId)),[sess,conv,record,claim,inbound,...stopRows]=await Promise.all([tx.get(sr),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc('whatsappMedia/'+a.mediaBinding.id)),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),...stops(j.conversationId).map(z=>tx.get(db.doc(z)))]),c=sess.data(),cd=conv.data(),current=await activeGraph(db,tx,a.scope,now,ownerAuth,j.waId),control=await readAutomationControl(db,tx,j.conversationId);
 const q=claim.data(),m=inbound.data();
 const allowed=(!ownerAuth||await currentAttemptBound(db,tx,current,j,q,m))&&q?.source==='signed_whatsapp_webhook'&&q.jobId===j.jobId&&q.messageId===j.messageId&&q.runtimeDigest===j.runtimeDigest&&q.payloadDigest===j.payloadDigest&&q.state==='queued'&&!!m&&m.visualWorkflowClaimId===j.messageId&&(!ownerAuth||(j.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?m.visualCustomerCheckoutEvidenceId===j.messageId:m.visualOwnerPilotEvidenceId===j.messageId))&&m.direction==='inbound'&&m.waId===j.waId&&m.phoneNumberId===a.scope.phoneNumberId&&wamid(m.wamid)&&hash(a.scope.phoneNumberId+':'+m.wamid)===j.messageId&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===j.eventAtMs&&!!current&&[VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(current.capability)&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&current.head.runtimeDigest===j.runtimeDigest&&current.videoAssets.some(v=>v.nodeId===j.nodeId&&workflowVideoDigest(v.binding)===a.mediaBindingDigest)&&!!c&&c.pendingJobId===j.jobId&&c.state==='awaiting_send'&&c.lastInboundId===j.messageId&&c.runtimeDigest===j.runtimeDigest&&cd?.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&now>=j.eventAtMs&&now-j.eventAtMs<DAY&&now<j.expiresAtMs&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists)&&workflowVideoRecordStillMatches(record,a.mediaBinding);
 return {allowed,sr,c};
}
async function holdMedia(db:Firestore,a:SealedVisualMediaReservation,reason:string){
 const ref=db.doc(jobPath(a.jobId)),ar=db.doc(attemptPath(a.attemptId));
 return db.runTransaction(async tx=>{const [job,attempt]=await Promise.all([tx.get(ref),tx.get(ar)]),j=job.data(),p=attempt.data();
  if(!j||!p||!mediaMatches(a,j,p)||!['media_reserved','media_uploading'].includes(j.state)||j.providerAttemptStarted===true)return false;
  const sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data();logTransition(db,tx,j,'held',reason);
  tx.update(ref,{state:'held',holdReason:reason,updatedAt:stamp()});tx.update(ar,{state:'held',holdReason:reason,updatedAt:stamp()});if(c?.pendingJobId===a.jobId)tx.update(sr,{state:'held',holdReason:reason,waiting:null,updatedAt:stamp()});return true;
 });
}
/** Exactly one upload attempt. A duplicate delivery never reclaims an upload. */
async function preflightMediaUpload(db:Firestore,a:SealedVisualMediaReservation,now:number,ownerAuth?:PrivateOwnerAuthReader){
 const ref=db.doc(jobPath(a.jobId)),ar=db.doc(attemptPath(a.attemptId));
 return db.runTransaction(async tx=>{const [job,attempt]=await Promise.all([tx.get(ref),tx.get(ar)]),j=job.data(),p=attempt.data();
  if(!j||!p||!mediaMatches(a,j,p)||j.state!=='media_reserved'||p.state!=='media_reserved'||j.mediaUploadStarted===true||p.mediaUploadStarted===true||j.providerAttemptStarted===true||!pos(j.reservedAtMs)||now<j.reservedAtMs)return false;
  const {allowed,sr,c}=await mediaControl(db,tx,j,a,now,ownerAuth);
  if(!allowed){logTransition(db,tx,j,'held','media_upload_context_changed');tx.update(ref,{state:'held',holdReason:'media_upload_context_changed',updatedAt:stamp()});tx.update(ar,{state:'held',updatedAt:stamp()});if(c?.pendingJobId===a.jobId)tx.update(sr,{state:'held',holdReason:'media_upload_context_changed',waiting:null,updatedAt:stamp()});return false;}
  tx.update(ref,{state:'media_uploading',mediaUploadStarted:true,mediaUploadAtMs:now,updatedAt:stamp()});tx.update(ar,{state:'media_uploading',mediaUploadStarted:true,mediaUploadAtMs:now,updatedAt:stamp()});return true;
 });
}
/** Final transaction binds the verified numeric upload ID and starts one
 * message attempt after rechecking current workflow, asset and control. */
async function finalizeMediaMessage(db:Firestore,a:SealedVisualMediaReservation,uploaded:{id:string;bindingDigest:string},now:number,ownerAuth?:PrivateOwnerAuthReader){
 if(!uploaded||!/^\d{1,32}$/.test(uploaded.id)||uploaded.id.startsWith('0')||uploaded.bindingDigest!==a.mediaBindingDigest)return null;
 const ref=db.doc(jobPath(a.jobId)),ar=db.doc(attemptPath(a.attemptId));
 return db.runTransaction(async tx=>{const [job,attempt]=await Promise.all([tx.get(ref),tx.get(ar)]),j=job.data(),p=attempt.data();
  if(!j||!p||!mediaMatches(a,j,p)||j.state!=='media_uploading'||p.state!=='media_uploading'||j.mediaUploadStarted!==true||p.mediaUploadStarted!==true||j.mediaUploadAtMs!==p.mediaUploadAtMs||!pos(j.mediaUploadAtMs)||now<j.mediaUploadAtMs||j.providerAttemptStarted===true||p.providerAttemptAtMs!==undefined||j.providerMediaId!==undefined||p.providerMediaId!==undefined||j.sendPayloadDigest!==undefined||p.sendPayloadDigest!==undefined)return null;
  const {allowed,sr,c}=await mediaControl(db,tx,j,a,now,ownerAuth);
  if(!allowed){logTransition(db,tx,j,'held','media_message_context_changed');tx.update(ref,{state:'held',holdReason:'media_message_context_changed',updatedAt:stamp()});tx.update(ar,{state:'held',updatedAt:stamp()});if(c?.pendingJobId===a.jobId)tx.update(sr,{state:'held',holdReason:'media_message_context_changed',waiting:null,updatedAt:stamp()});return null;}
  const exact=makeSealed({...j,providerMediaId:uploaded.id},a.attemptId);if(!exact)return null;const reservationSeal=seal(exact);
  const final={providerMediaId:uploaded.id,sendPayloadDigest:exact.sendPayloadDigest,reservationSeal,providerAttemptStarted:true,providerAttemptAtMs:now,updatedAt:stamp()};
  logTransition(db,tx,j,'sending',null,{attempt:true});tx.update(ref,{...final,state:'send_reserved'});tx.update(ar,{...final,state:'sending'});return exact;
 });
}
/** Settlement uses the same sealed attempt for provider response or an exact
 * verified signed callback. A callback may settle an unknown but never retry it. */
async function settleCore(db:Firestore,tx:Transaction,a:SealedVisualAttempt,j:Row,p:Row,outbound:unknown,now:number,source:'response'|'signed_callback',status:'sent'|'delivered'|'read'|'failed'='sent',providerAtMs=now,ownerAuth?:PrivateOwnerAuthReader){
 const ref=db.doc(jobPath(a.jobId)),ar=db.doc(attemptPath(a.attemptId));
 if(ownerAuth&&!await durableAttemptProven(db,tx,j))return false;
 if(!attemptMatches(a,j,p)||!reviewedVisualAttempt(a)||j.providerAttemptStarted!==true||!pos(j.providerAttemptAtMs)||j.providerAttemptAtMs!==p.providerAttemptAtMs||now<j.providerAttemptAtMs)return false;
 const currentSeal=makeSealed(j,a.attemptId);
 if(!currentSeal||seal(currentSeal)!==seal(a)){
  if(['send_reserved','send_unknown'].includes(j.state)&&['sending','unknown'].includes(p.state)){const sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data();logTransition(db,tx,j,'send_unknown','attempt_payload_integrity_changed');tx.update(ref,{state:'send_unknown',holdReason:'attempt_payload_integrity_changed',updatedAt:stamp()});tx.update(ar,{state:'unknown',holdReason:'attempt_payload_integrity_changed',updatedAt:stamp()});if(c?.pendingJobId===a.jobId)tx.update(sr,{state:'send_unknown',waiting:null,updatedAt:stamp()});}return false;
 }
 if(j.state==='accepted'){
  if(!wamid(outbound)||j.outboundWamid!==outbound||p.outboundWamid!==outbound||p.state!=='accepted')return false;
  if(source==='response')return true;
  const mr=db.doc(conversationPath(j.conversationId)+'/messages/'+hash(a.scope.phoneNumberId+':'+outbound)),br=db.doc(bindingPath(a.scope.phoneNumberId,outbound)),[m,b]=await Promise.all([tx.get(mr),tx.get(br)]);
  if(!m.exists||!b.exists||b.get('schema')!==2||b.get('mode')!==VISUAL_ADAPTER_MODE||!same(b.get('scope'),a.scope)||b.get('attemptId')!==a.attemptId||b.get('jobId')!==a.jobId||b.get('outboundWamid')!==outbound||b.get('payloadDigest')!==a.payloadDigest||b.get('sendPayloadDigest')!==a.sendPayloadDigest||b.get('runtimeDigest')!==a.runtimeDigest||m.get('visualWorkflowJobId')!==a.jobId||m.get('visualWorkflowAttemptId')!==a.attemptId||m.get('wamid')!==outbound||m.get('phoneNumberId')!==a.scope.phoneNumberId||m.get('waId')!==a.waId)return false;
  const old=String(m.get('status')??'');if(old==='read'||old==='delivered'&&status!=='read'||old==='failed'&&!['delivered','read'].includes(status)||old===status)return true;
  tx.update(mr,{status,statusAt:Timestamp.fromMillis(providerAtMs),updatedAt:stamp()});
  tx.update(ar,{providerStatus:status,providerStatusAt:Timestamp.fromMillis(providerAtMs),updatedAt:stamp()});return true;
 }
 if(!['send_reserved','send_unknown'].includes(j.state)||!['sending','unknown'].includes(p.state)||source==='response'&&j.state!=='send_reserved')return false;
 const sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data();
 const hold=(reason:string)=>{
  const state=reason==='signed_provider_failed'?'held':'send_unknown';
  logTransition(db,tx,j,state,reason);tx.update(ref,{state,holdReason:reason,updatedAt:stamp()});tx.update(ar,{state:reason==='signed_provider_failed'?'failed':'unknown',updatedAt:stamp()});
  if(c?.pendingJobId===a.jobId)tx.update(sr,{state,waiting:null,holdReason:reason,updatedAt:stamp()});return false;
 };
 if(status==='failed'){hold('signed_provider_failed');return source==='signed_callback';}
 if(!wamid(outbound))return source==='response'?hold('provider_acceptance_unknown'):false;
 const path=conversationPath(j.conversationId),mr=db.doc(path+'/messages/'+hash(a.scope.phoneNumberId+':'+outbound)),br=db.doc(bindingPath(a.scope.phoneNumberId,outbound));
 const [m,b,conv,...stopRows]=await Promise.all([tx.get(mr),tx.get(br),tx.get(db.doc(path)),...stops(j.conversationId).map(z=>tx.get(db.doc(z)))]),current=await activeGraph(db,tx,a.scope,now,ownerAuth,j.waId),control=await readAutomationControl(db,tx,j.conversationId);
 if(m.exists||b.exists||!conv.exists)return hold('provider_binding_conflict');
 const cd=conv.data(),canWait=!!current&&(!ownerAuth||current.head.ownerChallengeId===j.ownerChallengeId&&current.head.providerProofDigest===j.ownerProofDigest)&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&current.head.runtimeDigest===j.runtimeDigest&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists)&&await exactServiceContext(db,tx,j,c,cd)&&now<j.expiresAtMs&&c?.pendingJobId===a.jobId&&['awaiting_send','send_unknown'].includes(c.state);
 const acceptedAtMs=Math.max(providerAtMs,j.providerAttemptAtMs),binding:WaitIdentity|AddressFormWait={scope:a.scope,workflowId:j.workflowId,version:j.version,epoch:j.epoch,runId:j.runId,nodeId:j.nodeId,conversationId:j.conversationId,waIdHash:j.waIdHash,jobId:a.jobId,outboundWamid:outbound,acceptedAtMs,...(j.addressProof?j.addressProof:{choices:j.choices})};
 const quoteReview=j.step.outbound.quoteReview?bindVisualCheckoutQuote(j.step.outbound.quoteReview,j.choices):undefined;
 if(j.step.outbound.quoteReview&&!quoteReview)return hold('quote_binding_invalid');
 const pendingBinding={...(j.pendingCheckout?.state==='pending'?{pendingCheckout:j.pendingCheckout}:{}),...(j.reusableAddressCard?{reusableAddressCard:j.reusableAddressCard}:{})};
 tx.create(br,{...binding,...pendingBinding,...(j.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?{executionScope:j.executionScope,customerActivationProofDigest:j.customerActivationProofDigest}:{}),...(quoteReview?{quoteReview}:{}),...((quoteReview||j.addressProof&&canWait&&current?.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY)&&hex(j.ownerChallengeId)&&hex(j.ownerProofDigest)?{ownerChallengeId:j.ownerChallengeId,ownerProofDigest:j.ownerProofDigest}:{}),...(a.runtimeDigest?{runtimeDigest:a.runtimeDigest}:{}),schema:2,mode:VISUAL_ADAPTER_MODE,attemptId:a.attemptId,payloadDigest:a.payloadDigest,sendPayloadDigest:a.sendPayloadDigest,createdAt:stamp()});
 const isButtons=j.step.outbound.action==='buttons',isForm=j.step.outbound.action==='address',waits=isButtons||isForm,content=isForm?{type:'interactive',text:j.step.outbound.body,nativeForm:true}:isButtons?{type:'interactive',text:j.step.outbound.body,interactiveButtons:j.payload.interactive.action.buttons.map((z:Row)=>({id:z.reply.id,title:z.reply.title})),...(a.providerMediaId?{interactiveHeaderType:'video'}:{})}:{type:'text',text:j.step.outbound.body};
 tx.create(mr,{wamid:outbound,direction:'outbound',type:waits?'interactive':'text',content,status,phoneNumberId:a.scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(acceptedAtMs),visualWorkflowJobId:a.jobId,visualWorkflowAttemptId:a.attemptId,createdAt:stamp()});
 if(!(cd?.lastMessageAt instanceof Timestamp)||cd.lastMessageAt.toMillis()<=acceptedAtMs)tx.update(db.doc(path),{lastMessageAt:Timestamp.fromMillis(acceptedAtMs),lastMessagePreview:j.step.outbound.body.slice(0,180),lastMessageDirection:'outbound',updatedAt:stamp()});
 if(c?.pendingJobId===a.jobId)tx.update(sr,{state:canWait?(waits?'waiting_reply':'ended'):'held',waiting:canWait&&waits?{...binding,...pendingBinding}:null,pendingJobId:null,updatedAt:stamp()});
 logTransition(db,tx,j,canWait?(waits?'waiting_reply':'ended'):'held',canWait?(j.checkoutQuoteFallback===true?'checkout_review_required':null):'runtime_inactive',{accepted:true});
 tx.update(ref,{state:'accepted',outboundWamid:outbound,acceptedVia:source,updatedAt:stamp()});
 tx.update(ar,{state:'accepted',outboundWamid:outbound,acceptedVia:source,providerStatus:status,providerStatusAt:Timestamp.fromMillis(providerAtMs),updatedAt:stamp()});return true;
}
async function finishCore(db:Firestore,a:SealedVisualAttempt,outbound:unknown,now:number,ownerAuth?:PrivateOwnerAuthReader){
 if(!a||!hex(a.jobId)||!hex(a.attemptId)||!scopeOk(a.scope)||!pos(now))return false;
 return db.runTransaction(async tx=>{
  const [job,attempt]=await Promise.all([tx.get(db.doc(jobPath(a.jobId))),tx.get(db.doc(attemptPath(a.attemptId)))]),j=job.data(),p=attempt.data();
  if(!j||!p||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||!same(j.scope,a.scope)||!pos(j.reservedAtMs)||now<j.reservedAtMs)return false;
  return settleCore(db,tx,a,j,p,outbound,now,'response','sent',now,ownerAuth);
 });
}
/** Last transaction immediately before a future single provider attempt.
 * It is distinct from reservation because staff may pause/stop in between.
 * No send follows in this release. */
async function preflightCore(db:Firestore,a:SealedVisualAttempt,now:number,ownerAuth?:PrivateOwnerAuthReader){
 if(!a||!hex(a.jobId)||!hex(a.attemptId)||!scopeOk(a.scope)||!pos(now)||a.step?.outbound?.videoBinding||!reviewedVisualAttempt(a))return false;
 const id=a.jobId,scope=a.scope,ref=db.doc(jobPath(id)),ar=db.doc(attemptPath(a.attemptId));return db.runTransaction(async tx=>{
  const [job,attempt]=await Promise.all([tx.get(ref),tx.get(ar)]),j=job.data(),p=attempt.data();
  if(!j||!p||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='send_reserved'||p.state!=='reserved'||!same(j.scope,scope)||!pos(j.reservedAtMs)||now<j.reservedAtMs||j.providerAttemptStarted===true||!attemptMatches(a,j,p))return false;
  const exact=makeSealed(j,a.attemptId);
  if(!exact||seal(exact)!==seal(a)){const sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data();logTransition(db,tx,j,'held','attempt_payload_integrity_changed');tx.update(ref,{state:'held',holdReason:'attempt_payload_integrity_changed',updatedAt:stamp()});tx.update(ar,{state:'held',holdReason:'attempt_payload_integrity_changed',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:'held',waiting:null,updatedAt:stamp()});return false;}
  const sr=db.doc(sessionPath(j.conversationId)),[sess,conv,inbound,claim,...stopRows]=await Promise.all([tx.get(sr),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),tx.get(db.doc(claimPath(j.messageId))),...stops(j.conversationId).map(z=>tx.get(db.doc(z)))]);
  const c=sess.data(),cd=conv.data(),current=await activeGraph(db,tx,scope,now,ownerAuth,j.waId),control=await readAutomationControl(db,tx,j.conversationId);
  let quoteStillCurrent=true;
  if(j.step?.outbound?.checkoutQuoteConfig){const q=claim.data(),r=q?.addressReview,proof=q?.sourceEvidence;
   try{const prepared=r&&['address_form','verified_prior_address'].includes(proof?.kind)&&await prepareVisualCheckoutReview(db,tx,{run:r,waId:j.waId,eventId:j.messageId,eventAtMs:j.eventAtMs,expiresAtMs:j.expiresAtMs,now,address:r.address,addressDigest:proof.addressDigest,config:j.step.outbound.checkoutQuoteConfig,productPrice:current?.productPrice});quoteStillCurrent=!!prepared&&checkoutDigest(prepared.addressReview)===checkoutDigest(r)&&checkoutDigest(prepared.quoteReview)===checkoutDigest(j.step.outbound.quoteReview)&&prepared.body===j.step.outbound.body;}catch{quoteStillCurrent=false;}
  }
  const reusePointer=j.reusableAddressCard?.pointer??(j.reuseChoice?.action==='use'?j.reuseChoice.pointer:null),reuseProof=reusePointer&&current?.customerProof?await readReusableVisualAddress(db,tx,{scope:j.scope,waId:j.waId,conversationId:j.conversationId,reference:reusePointer.reference,fingerprint:reusePointer.fingerprint,currentActivation:current.customerProof}):null,reuseStillCurrent=!reusePointer||!!reuseProof&&digest(reuseProof.pointer)===digest(reusePointer)&&await inspectOpenVisualPayment(db,tx,{scope:j.scope,conversationId:j.conversationId,waId:j.waId})==='clear';
   const pendingStillCurrent=!j.pendingCheckout||digest(await inspectOpenVisualPaymentDetail(db,tx,{scope:j.scope,conversationId:j.conversationId,waId:j.waId}))===digest(j.pendingCheckout);
   const allowed=reuseStillCurrent&&pendingStillCurrent&&quoteStillCurrent&&(!ownerAuth||await currentAttemptBound(db,tx,current,j,claim.data(),inbound.data())&&inbound.get(j.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE?'visualCustomerCheckoutEvidenceId':'visualOwnerPilotEvidenceId')===j.messageId&&inbound.get('visualWorkflowClaimId')===j.messageId&&inbound.get('automationSuppressed')!==true&&claim.get('source')==='signed_whatsapp_webhook'&&claim.get('state')==='queued'&&claim.get('jobId')===id&&claim.get('payloadDigest')===j.payloadDigest)&&!!current&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&current.head.runtimeDigest===j.runtimeDigest&&c?.pendingJobId===id&&c.state==='awaiting_send'&&c.lastInboundId===j.messageId&&await exactServiceContext(db,tx,j,c,cd)&&now-j.eventAtMs<DAY&&now<j.expiresAtMs&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists);
  if(!allowed){logTransition(db,tx,j,'held','send_time_control_changed');tx.update(ref,{state:'held',holdReason:'send_time_control_changed',updatedAt:stamp()});tx.update(ar,{state:'held',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:'held',holdReason:'send_time_control_changed',waiting:null,updatedAt:stamp()});return false;}
  logTransition(db,tx,j,'sending',null,{attempt:true});tx.update(ref,{providerAttemptStarted:true,providerAttemptAtMs:now,updatedAt:stamp()});tx.update(ar,{state:'sending',providerAttemptAtMs:now,updatedAt:stamp()});return true;
 });
}
/** Exact existing dispatcher calls this only after hard release gates pass. */
type AddressDispatch={verify:(config:unknown,binding:AddressFlowAsset)=>Promise<AddressFlowAsset>};
async function holdAddress(db:Firestore,a:SealedVisualAttempt){await db.runTransaction(async tx=>{const ref=db.doc(jobPath(a.jobId)),ar=db.doc(attemptPath(a.attemptId)),sr=db.doc(sessionPath(a.conversationId));const [job,attempt,session]=await Promise.all([tx.get(ref),tx.get(ar),tx.get(sr)]),j=job.data(),p=attempt.data(),c=session.data();if(!j||!p||j.state!=='send_reserved'||p.state!=='reserved'||j.providerAttemptStarted===true||p.providerAttemptAtMs!==undefined||!attemptMatches(a,j,p))return;logTransition(db,tx,j,'held','native_form_binding_changed');tx.update(ref,{state:'held',holdReason:'native_form_binding_changed',updatedAt:stamp()});tx.update(ar,{state:'held',holdReason:'native_form_binding_changed',updatedAt:stamp()});if(c?.pendingJobId===a.jobId)tx.update(sr,{state:'held',waiting:null,holdReason:'native_form_binding_changed',updatedAt:stamp()});});}
type MediaDispatch={reader?:VideoObjectReader;upload:(binding:WorkflowVideoBinding,bytes:Uint8Array)=>Promise<{id:string;bindingDigest:string}>};
/** Same existing outbox dispatch for one contextual checkout confirmation.
 * Availability is hard OFF outside the exact isolated registered transport.
 * No generic provider use and no second queue. */
type CheckoutProvider=Parameters<typeof rehearseVisualCheckoutPipeline>[2];
export const VISUAL_STALE_HINT_CAPABILITY='visual_stale_hint_v1';
const staleHintBody='Please use the latest options in this chat. / ದಯವಿಟ್ಟು ಇತ್ತೀಚಿನ ಆಯ್ಕೆಗಳನ್ನು ಬಳಸಿ.';
export async function dispatchVisualStaleHintJob(db:Firestore,id:string,scope:Scope,sender:(waId:string,body:string)=>Promise<string>,clock:()=>number=Date.now){
 if(!visualCheckoutCustomerRuntimeAvailable(db)||!hex(id)||!scopeOk(scope))return false;const auth=registeredOwnerAuth();if(!auth)return false;const ref=db.doc(jobPath(id));
 let reserved:Row|null=null;try{reserved=await db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.internalCapability!==VISUAL_STALE_HINT_CAPABILITY||j.state!=='queued'||j.jobId!==id||!hex(j.hintFor)||!same(j.scope,scope)||!wa(j.waId)||!hex(j.messageId)||!hex(j.conversationId))return null;
  const now=clock(),current=await activeGraph(db,tx,scope,now,auth,j.waId),[sess,claim,msg,conv,...stopRows]=await Promise.all([tx.get(db.doc(sessionPath(j.conversationId))),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),tx.get(db.doc(conversationPath(j.conversationId))),...stops(j.conversationId).map(x=>tx.get(db.doc(x)))]),c=sess.data(),q=claim.data(),m=msg.data(),cd=conv.data(),control=await readAutomationControl(db,tx,j.conversationId);
  if(!current?.customerProof||current.head.workflowId!==j.workflowId||current.head.version!==j.version||current.head.epoch!==j.epoch||current.head.runtimeDigest!==j.runtimeDigest||current.head.digest!==j.digest||!c||c.state!=='waiting_reply'||c.pendingJobId||c.runId!==j.runId||c.waiting?.jobId!==j.hintFor||c.staleHintFor!==j.hintFor||c.staleHintJobId!==id||c.controlRevision!==j.controlRevision||!hex(c.staleHintLatestEventId)||!pos(c.staleHintLatestAtMs)||now<j.eventAtMs||now-j.eventAtMs>=DAY||now>=c.expiresAtMs||stopRows.some(x=>x.exists)||!automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)||!cd||cd.waId!==j.waId||cd.phoneNumberId!==scope.phoneNumberId||!(cd.lastInboundAt instanceof Timestamp)||cd.lastInboundAt.toMillis()!==c.staleHintLatestAtMs||cd.lastInboundMessageId!==c.staleHintLatestEventId||!await currentAttemptBound(db,tx,current,j,q,m)||!q?.sourceEvidence||!wamid(q.sourceEvidence.contextWamid)||!hex(q.sourceEvidence.nonceHash)||q.hintFor!==j.hintFor||m?.content?.replyId===undefined||hash(m.content.replyId)!==q.sourceEvidence.nonceHash||digest(['visual-stale-hint-v1',identity(current.head,{scope,conversationId:j.conversationId,waId:j.waId} as Input,j.runId,j.nodeId),j.messageId,j.hintFor,q.sourceEvidence])!==j.payloadDigest)return null;
  const [old,oldMsg]=await Promise.all([tx.get(db.doc(bindingPath(scope.phoneNumberId,q.sourceEvidence.contextWamid))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+hash(scope.phoneNumberId+':'+q.sourceEvidence.contextWamid)))]),b=old.data(),o=oldMsg.data();
  if(!b||b.schema!==2||b.mode!==VISUAL_ADAPTER_MODE||!customerBound(j,b)||b.runId!==j.runId||b.workflowId!==j.workflowId||b.version!==j.version||b.epoch!==j.epoch||b.conversationId!==j.conversationId||b.waIdHash!==hash(j.waId)||b.nodeId!==j.entry?.nodeId||b.outboundWamid!==q.sourceEvidence.contextWamid||b.outboundWamid===c.waiting.outboundWamid||!Array.isArray(b.choices)||!b.choices.some((x:Row)=>x.nonceHash===q.sourceEvidence.nonceHash&&'button:'+x.choiceId===j.entry.sourceHandle)||!o||o.direction!=='outbound'||o.wamid!==b.outboundWamid||o.visualWorkflowJobId!==b.jobId||o.waId!==j.waId||o.phoneNumberId!==scope.phoneNumberId||!['sent','delivered','read'].includes(o.status)||!await inspectPriorEpochPrecheckoutWait(db,tx,c,{scope,conversationId:j.conversationId,waId:j.waId,phoneNumberId:scope.phoneNumberId} as Input,current.head,c.staleHintLatestAtMs,true))return null;
  if(c.staleHintLatestEventId!==j.messageId){const [a,z]=await Promise.all([tx.get(db.doc(claimPath(c.staleHintLatestEventId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+c.staleHintLatestEventId))]),e=a.data(),v=z.data();if(!e||e.state!=='stale_hint_ignored'||e.source!=='signed_whatsapp_webhook'||e.jobId!==id||e.hintFor!==j.hintFor||e.runId!==j.runId||e.eventAtMs!==c.staleHintLatestAtMs||e.customerActivationProofDigest!==j.customerActivationProofDigest||!v||v.direction!=='inbound'||v.visualWorkflowClaimId!==c.staleHintLatestEventId||v.visualCustomerCheckoutEvidenceId!==c.staleHintLatestEventId||v.automationSuppressed===true||v.waId!==j.waId||v.phoneNumberId!==scope.phoneNumberId||!(v.messageAt instanceof Timestamp)||v.messageAt.toMillis()!==c.staleHintLatestAtMs)return null;}
  tx.update(ref,{state:'send_reserved',providerAttemptStarted:true,providerAttemptAtMs:now,updatedAt:stamp()});tx.update(db.doc(runPath(j.workflowId,j.runId)),{attempts:FieldValue.increment(1),updatedAt:stamp()});return j;
 });}catch{return false;}
 if(!reserved){await db.runTransaction(async tx=>{const j=(await tx.get(ref)).data();if(j?.state==='queued'&&j.internalCapability===VISUAL_STALE_HINT_CAPABILITY)tx.update(ref,{state:'held',holdReason:'current_context_changed',updatedAt:stamp()});});return false;}
 const j=reserved;let outbound:string|null=null;try{const v=await sender(j.waId,staleHintBody);if(wamid(v))outbound=v;}catch{/* uncertain never retry */}
 return db.runTransaction(async tx=>{const current=(await tx.get(ref)).data(),cr=db.doc(conversationPath(j.conversationId)),chat=(await tx.get(cr)).data(),mr=outbound?db.doc(conversationPath(j.conversationId)+'/messages/'+hash(scope.phoneNumberId+':'+outbound)):null,existing=mr?await tx.get(mr):null;if(!current||current.state!=='send_reserved'||current.payloadDigest!==j.payloadDigest)return false;const accepted=!!outbound&&!existing?.exists;tx.update(ref,{state:accepted?'completed':'send_unknown',...(accepted?{outboundWamid:outbound}:{}),updatedAt:stamp()});if(accepted)tx.update(db.doc(runPath(j.workflowId,j.runId)),{accepted:FieldValue.increment(1),updatedAt:stamp()});if(accepted&&mr)tx.create(mr,{wamid:outbound,direction:'outbound',type:'text',content:{type:'text',text:staleHintBody},status:'sent',phoneNumberId:scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(clock()),visualWorkflowJobId:id,createdAt:stamp()});if(accepted&&chat&&(!(chat.lastMessageAt instanceof Timestamp)||chat.lastMessageAt.toMillis()<=clock()))tx.update(cr,{lastMessageAt:Timestamp.fromMillis(clock()),lastMessagePreview:staleHintBody,lastMessageDirection:'outbound',updatedAt:stamp()});return accepted;});
}
export const VISUAL_CHECKOUT_CONTINUATION_CAPABILITY='visual_checkout_continuation_v1';
/** Existing outbox worker. A new exact signed control event may produce one
 * response only; an accepted CTA is never automatically sent a second time. */
export async function dispatchVisualCheckoutContinuationJob(db:Firestore,id:string,scope:Scope,provider:CheckoutProvider&{cancel(linkId:string):Promise<unknown>;text(waId:string,body:string):Promise<string>},keyId:string,clock:()=>number=Date.now){
 if(!visualCheckoutCustomerRuntimeAvailable(db)||!hex(id)||!scopeOk(scope))return false;const auth=registeredOwnerAuth();if(!auth)return false;const ref=db.doc(jobPath(id));
 const check=async(tx:Transaction,states:string[])=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.internalCapability!==VISUAL_CHECKOUT_CONTINUATION_CAPABILITY||!states.includes(j.state)||j.jobId!==id||!same(j.scope,scope)||!hex(j.conversationId)||!wa(j.waId)||!hex(j.messageId)||!j.pendingChoice||!['resume','switch'].includes(j.pendingChoice.action)||!/^wwv_[a-f0-9]{30}$/.test(j.pendingChoice.reference)||!hex(j.pendingChoice.fingerprint)||!wamid(j.pendingChoice.contextWamid)||!hex(j.pendingChoice.nonceHash)||!['button:resume_payment','button:change_payment'].includes(j.entry?.sourceHandle))return null;
  const now=clock(),current=await activeGraph(db,tx,scope,now,auth,j.waId),[sess,claim,msg,conv,prior,priorOutbound,...stopRows]=await Promise.all([tx.get(db.doc(sessionPath(j.conversationId))),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc(bindingPath(scope.phoneNumberId,j.pendingChoice.contextWamid))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+hash(scope.phoneNumberId+':'+j.pendingChoice.contextWamid))),...stops(j.conversationId).map(x=>tx.get(db.doc(x)))]),c=sess.data(),q=claim.data(),m=msg.data(),cd=conv.data(),b=prior.data(),out=priorOutbound.data(),control=await readAutomationControl(db,tx,j.conversationId);
  if(!current?.customerProof||hash('owner-inr1-key-v1:'+keyId)!==current.customerProof.keyBindingDigest||current.head.workflowId!==j.workflowId||current.head.version!==j.version||current.head.epoch!==j.epoch||current.head.runtimeDigest!==j.runtimeDigest||current.head.digest!==j.digest||!c||c.state!=='awaiting_checkout'||c.pendingJobId!==id||c.lastInboundId!==j.messageId||c.controlRevision!==j.controlRevision||c.runId!==j.runId||c.hops!==j.ordinal||now<j.eventAtMs||now-j.eventAtMs>=DAY||now>=j.expiresAtMs||stopRows.some(x=>x.exists)||!automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)||!cd||cd.waId!==j.waId||cd.phoneNumberId!==scope.phoneNumberId||!(cd.lastInboundAt instanceof Timestamp)||cd.lastInboundAt.toMillis()!==j.eventAtMs||cd.lastInboundMessageId!==j.messageId||!await currentAttemptBound(db,tx,current,j,q,m)||!b||b.schema!==2||b.mode!==VISUAL_ADAPTER_MODE||!customerBound(j,b)||b.runId!==j.runId||b.workflowId!==j.workflowId||b.version!==j.version||b.epoch!==j.epoch||b.nodeId!==j.entry.nodeId||b.outboundWamid!==j.pendingChoice.contextWamid||b.conversationId!==j.conversationId||b.waIdHash!==hash(j.waId)||b.pendingCheckout?.reference!==j.pendingChoice.reference||b.pendingCheckout?.fingerprint!==j.pendingChoice.fingerprint||!out||out.direction!=='outbound'||out.wamid!==b.outboundWamid||out.visualWorkflowJobId!==b.jobId||out.waId!==j.waId||out.phoneNumberId!==scope.phoneNumberId||!['sent','delivered','read'].includes(out.status)||!Array.isArray(b.choices)||!b.choices.some((x:Row)=>x.nonceHash===j.pendingChoice.nonceHash&&'button:'+x.choiceId===j.entry.sourceHandle)||q?.sourceEvidence?.contextWamid!==b.outboundWamid||q?.sourceEvidence?.nonceHash!==j.pendingChoice.nonceHash||m?.content?.replyId===undefined||hash(m.content.replyId)!==j.pendingChoice.nonceHash||digest(q?.pendingChoice)!==digest(j.pendingChoice)||digest(['visual-checkout-continuation-v1',j.pendingChoice,identity(current.head,{scope,conversationId:j.conversationId,waId:j.waId} as Input,j.runId,j.nodeId),j.messageId])!==j.payloadDigest)return null;
  return {j,c,current};
 };
 const initial=await db.runTransaction(tx=>check(tx,['queued']));if(!initial)return false;const j=initial.j,action={reference:j.pendingChoice.reference,fingerprint:j.pendingChoice.fingerprint,jobId:id,messageId:j.messageId,scope,waId:j.waId,conversationId:j.conversationId,action:j.pendingChoice.action,currentActivation:initial.current.customerProof!};
 const result=await processVisualCheckoutContinuation(db,action,provider,keyId,async tx=>!!await check(tx,['queued']),clock);
 const body=result.state==='closed_unpaid'?'Your earlier unpaid link is closed. Reply MENU to choose payment again. / ಹಿಂದಿನ ಪಾವತಿ ಲಿಂಕ್ ಮುಚ್ಚಲಾಗಿದೆ. MENU ಕಳುಹಿಸಿ.':result.state==='captured'?'Your payment has already been received. No new order will be created. / ನಿಮ್ಮ ಪಾವತಿ ಈಗಾಗಲೇ ಸ್ವೀಕರಿಸಲಾಗಿದೆ.':result.state==='held'?'We need to review your earlier payment. No second order or payment link was created. / ನಮ್ಮ ತಂಡ ಹಿಂದಿನ ಪಾವತಿಯನ್ನು ಪರಿಶೀಲಿಸುತ್ತದೆ.':'';
 const reserved=await db.runTransaction(async tx=>{const x=await check(tx,['queued']);if(!x)return false;const intent=(await tx.get(db.doc('automationVisualCheckoutIntents/'+j.pendingChoice.reference))).data();if(!intent||intent.fingerprint!==j.pendingChoice.fingerprint||result.state==='pending'&&intent.state!=='sent'||result.state==='closed_unpaid'&&intent.state!=='closed_unpaid'||result.state==='captured'&&intent.state!=='captured')return false;tx.update(ref,{state:'send_reserved',continuationOutcome:result.state,providerAttemptStarted:true,providerAttemptAtMs:clock(),updatedAt:stamp()});return true;});if(!reserved)return false;
 let outbound:string|null=null;try{if(result.state==='pending'){const sent=await provider.send({scope,waId:j.waId,url:result.url,totalPaise:result.totalPaise}) as any;if(sent?.contacts?.length===1&&sent.contacts[0].wa_id===j.waId&&sent.messages?.length===1&&wamid(sent.messages[0].id))outbound=sent.messages[0].id;}else{const sent=await provider.text(j.waId,body);if(wamid(sent))outbound=sent;}}catch{/* external outcome uncertain; never repeat */}
 return db.runTransaction(async tx=>{const stored=(await tx.get(ref)).data(),sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data(),cr=db.doc(conversationPath(j.conversationId)),chat=(await tx.get(cr)).data();if(!stored||stored.state!=='send_reserved'||stored.payloadDigest!==j.payloadDigest)return false;let mr:any=null,existing:any=null;if(outbound){mr=db.doc(conversationPath(j.conversationId)+'/messages/'+hash(scope.phoneNumberId+':'+outbound));existing=await tx.get(mr);}
  const accepted=!!outbound&&!existing?.exists;tx.update(ref,{state:accepted?'completed':'send_unknown',continuationOutcome:result.state,...(accepted?{outboundWamid:outbound}:{}),updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:accepted?'ended':'send_unknown',pendingJobId:null,waiting:null,...(accepted&&result.state==='closed_unpaid'?{continuationMenuAfterClose:true,reusableAddress:{reference:j.pendingChoice.reference,fingerprint:j.pendingChoice.fingerprint}}:{}),updatedAt:stamp()});if(accepted&&mr)tx.create(mr,{wamid:outbound,direction:'outbound',type:result.state==='pending'?'interactive':'text',content:result.state==='pending'?{type:'interactive',text:'Your earlier payment link · Pay Now'}:{type:'text',text:body},status:'sent',phoneNumberId:scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(clock()),visualWorkflowJobId:id,createdAt:stamp()});if(accepted&&chat&&(!(chat.lastMessageAt instanceof Timestamp)||chat.lastMessageAt.toMillis()<=clock()))tx.update(cr,{lastMessageAt:Timestamp.fromMillis(clock()),lastMessagePreview:result.state==='pending'?'Your earlier payment link · Pay Now':body.slice(0,180),lastMessageDirection:'outbound',updatedAt:stamp()});logTransition(db,tx,j,accepted?'ended':'send_unknown',accepted?'payment_'+result.state:'provider_acceptance_unknown',{attempt:true,accepted});return accepted;
 });
}
export async function dispatchVisualCheckoutJob(db:Firestore,id:string,scope:Scope,provider?:CheckoutProvider,clock:()=>number=Date.now,keyId?:string){
 if((!visualCheckoutRuntimeAvailable(db)&&!visualCheckoutCustomerRuntimeAvailable(db))||!hex(id)||!scopeOk(scope))return false;
 const auth=registeredOwnerAuth();if(!auth)return false;const ref=db.doc(jobPath(id));
 const preflight=async(tx:Transaction,now:number)=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.internalCapability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||j.state!=='queued'||j.jobId!==id||!same(j.scope,scope)||!hex(j.conversationId)||!wa(j.waId)||!hex(j.messageId)||!validVisualCheckoutConfirmation(j.checkoutConfirmation))return null;
   const current=await activeGraph(db,tx,scope,now,auth,j.waId),sessionRef=db.doc(sessionPath(j.conversationId)),session=(await tx.get(sessionRef)).data();
   if(!current||current.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||(current.customerProof?(!keyId||hash('owner-inr1-key-v1:'+keyId)!==current.customerProof.keyBindingDigest):!current.ownerVerified)||!session||session.state!=='awaiting_checkout'||session.pendingJobId!==id||session.lastInboundId!==j.messageId||session.controlRevision!==j.controlRevision||session.runtimeDigest!==j.runtimeDigest||session.hops!==j.ordinal||current.head.digest!==j.digest||current.head.runtimeDigest!==j.runtimeDigest||current.head.epoch!==j.epoch||current.head.workflowId!==j.workflowId||current.head.version!==j.version)return null;
   const step=planVisualSegment(current.graph,j.entry,{windowOpen:now-j.eventAtMs<DAY,sessionHops:j.baseHops,startedAtMs:j.startedAtMs,expiresAtMs:j.expiresAtMs,now},current),c=j.checkoutConfirmation as VisualCheckoutConfirmation;
   if(!step?.checkoutCommit||step.outbound||digest(step)!==digest(j.step)||step.checkoutCommit.nodeId!==j.nodeId||step.hops+j.baseHops!==j.ordinal||visualJobId(j as Identity,j.messageId,j.ordinal)!==id||c.messageId!==j.messageId||c.eventAtMs!==j.eventAtMs||c.controlRevision!==j.controlRevision||c.graphDigest!==j.digest||c.runtimeDigest!==j.runtimeDigest||c.workflowId!==j.workflowId||c.version!==j.version||c.epoch!==j.epoch||c.runId!==j.runId||c.conversationId!==j.conversationId||c.waId!==j.waId||!same(c.scope,scope)||digest(['visual-checkout-confirm-v1',c,step.checkoutCommit])!==j.payloadDigest||!await durableAttemptProven(db,tx,j))return null;
  return {j,sessionRef,step,c};
 };
 let reserved:{reference:string;state:string}|null=null;
 try{
  // For a true new number no canonical customer is written during preview.
  // Adoption happens only after the exact signed confirmation. Its atomic
  // receipt is written in the same existing outbox transaction; no provider
  // access, order or second queue in this phase. A subsequent transaction
  // must reverify all current evidence and exact canonical quoted terms.
  const stage=await db.runTransaction(async tx=>{
   const now=clock(),ready=await preflight(tx,now);if(!ready)return false;
   const {j,step,c}=ready,mode=step.checkoutCommit!.paymentMode;if(mode==='prepaid'&&!provider)return false;
   const context=await inspectVisualCheckoutSignedContext(db,tx,c,now,mode,auth);
   if(context.identityKind==='verified_existing')return j.adoptionReceiptId===undefined;
   const expected=visualCheckoutAdoptionId(c);
   if(j.adoptionReceiptId!==undefined)return j.adoptionReceiptId===expected;
   const result=await adoptVisualCheckoutCustomerInTransaction(db,tx,c,now,mode,auth);
   if(result.receiptId!==expected)throw Error('Adoption receipt mismatch.');
   tx.update(ref,{adoptionReceiptId:result.receiptId,updatedAt:stamp()});
   return true;
  });
  if(stage)reserved=await db.runTransaction(async tx=>{
   const now=clock(),ready=await preflight(tx,now);if(!ready)return null;
   const {j,sessionRef,step,c}=ready,mode=step.checkoutCommit!.paymentMode;
   const context=await inspectVisualCheckoutSignedContext(db,tx,c,now,mode,auth);
   if(context.identityKind==='new_unclaimed'?j.adoptionReceiptId!==visualCheckoutAdoptionId(c):j.adoptionReceiptId!==undefined)return null;
   if(mode==='cod'){
    const order=await rehearseVisualFullCodConfirmation(db,tx,c,now,auth);
    tx.update(ref,{state:'completed',checkoutOutcome:'unpaid_cod_order',checkoutOrderId:order.orderId,updatedAt:stamp()});tx.update(sessionRef,{state:'ended',pendingJobId:null,waiting:null,updatedAt:stamp()});logTransition(db,tx,j,'ended','unpaid_cod_order');return null;
   }
   if(!provider)return null;
   const intent=await reserveVisualCheckoutInTransaction(db,tx,c,now,auth);tx.update(ref,{checkoutReference:intent.reference,updatedAt:stamp()});return intent;
  });
 }catch{reserved=null;}
 if(reserved&&provider){
  let result:string;try{result=await rehearseVisualCheckoutPipeline(db,reserved.reference,provider,auth,clock,keyId);}catch{result='held';}
  await db.runTransaction(async tx=>{const j=(await tx.get(ref)).data();if(!j||j.state!=='queued'||j.checkoutReference!==reserved!.reference)return;const sr=db.doc(sessionPath(j.conversationId)),s=(await tx.get(sr)).data();
   const completed=result==='sent',state=completed?'completed':'held',reason=completed?'payment_link_sent':['create_unknown','send_unknown'].includes(result)?result:'checkout_review_required';
   tx.update(ref,{state,checkoutOutcome:reason,updatedAt:stamp()});if(s?.pendingJobId===id)tx.update(sr,{state:completed?'ended':'held',pendingJobId:null,waiting:null,updatedAt:stamp()});logTransition(db,tx,j,completed?'ended':'held',reason);
  });
  return result==='sent';
 }
 // Freeze exact pending job if preflight was refused; no second send/attempt.
 await db.runTransaction(async tx=>{const j=(await tx.get(ref)).data();if(!j||j.state!=='queued'||j.internalCapability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||j.jobId!==id||!same(j.scope,scope)||!hex(j.conversationId))return;const sr=db.doc(sessionPath(j.conversationId)),s=(await tx.get(sr)).data();
  tx.update(ref,{state:'held',checkoutOutcome:'checkout_review_required',updatedAt:stamp()});if(s?.pendingJobId===id)tx.update(sr,{state:'held',pendingJobId:null,waiting:null,updatedAt:stamp()});logTransition(db,tx,j,'held','checkout_review_required');
 });
 return false;
}
export async function dispatchVisualSignedReply(db:Firestore,id:string,scope:Scope,sender:(a:SealedVisualAttempt)=>Promise<string>,clock:()=>number=Date.now,media?:MediaDispatch,address?:AddressDispatch){
 if(!VISUAL_OWNER_PILOT_RELEASE_ENABLED&&!visualCheckoutCustomerRuntimeAvailable(db))return false;const auth=registeredOwnerAuth();if(!auth)return false;
 return dispatchCore(db,id,scope,sender,clock,media,auth,address);
}
async function dispatchCore(db:Firestore,id:string,scope:Scope,sender:(a:SealedVisualAttempt)=>Promise<string>,clock:()=>number,media?:MediaDispatch,ownerAuth?:PrivateOwnerAuthReader,address?:AddressDispatch){
 await refreshCheckoutQuoteAfterLeadProfile(db,id,scope,clock(),ownerAuth);
 const reserved=await reserveCore(db,id,scope,clock(),!!media,ownerAuth);if(!reserved)return false;
 let a:SealedVisualAttempt;
 if('mediaBinding' in reserved){
  if(!media)return false;
  let bytes:Uint8Array;try{bytes=(await readPinnedWorkflowVideo(db,scope,reserved.mediaBinding,media.reader)).bytes;}catch{await holdMedia(db,reserved,'media_asset_changed');return false;}
  if(!await preflightMediaUpload(db,reserved,clock(),ownerAuth))return false;
  let uploaded:{id:string;bindingDigest:string};try{uploaded=await media.upload(reserved.mediaBinding,bytes);}catch{await holdMedia(db,reserved,'media_upload_unknown');return false;}
  try{await readPinnedWorkflowVideo(db,scope,reserved.mediaBinding,media.reader);}catch{await holdMedia(db,reserved,'media_asset_changed');return false;}
  const final=await finalizeMediaMessage(db,reserved,uploaded,clock(),ownerAuth);if(!final){await holdMedia(db,reserved,'media_upload_unverified');return false;}a=final;
 }else{a=reserved;if(a.step.outbound?.action==='address'){const binding=a.step.outbound.addressBinding,config=a.step.outbound.addressConfig;try{if(!binding||!config||!address)throw Error('No native form binding');const verified=await address.verify(config,binding);if(digest(verified)!==digest(binding))throw Error('Native form changed');}catch{await holdAddress(db,a);return false;}}if(!await preflightCore(db,a,clock(),ownerAuth))return false;}
 let outbound:unknown=null;try{outbound=await sender(a);}catch{/* Uncertain provider attempt, never retry. */}
 await finishCore(db,a,outbound,clock(),ownerAuth);return true;
}
/** Raw callback arrives only inside the existing authenticated webhook.
 * Unknown attempts require exact opaque attempt token, recipient and line.
 * No WAMID inference from recipient or timestamps alone. */
async function reconcileCore(db:Firestore,tx:Transaction,accountId:unknown,line:string,status:Row,now:number,ownerAuth?:PrivateOwnerAuthReader){
 if(typeof accountId!=='string')return false;
 const scope={accountId,phoneNumberId:line},opaque=status?.biz_opaque_callback_data,w=status?.id,recipient=status?.recipient_id,state=status?.status,t=status?.timestamp;
 if(!scopeOk(scope)||!wamid(w)||!wa(recipient)||!['sent','delivered','read','failed'].includes(state)||typeof t!=='string'||!/^\d{10}$/.test(t)||!pos(now))return false;
 const at=Number(t)*1000;if(at>now)return false;
 let attemptId:string,knownOnly=false;
 if(opaque===undefined||opaque===null||opaque===''){
  const binding=(await tx.get(db.doc(bindingPath(line,w)))).data();if(!binding||binding.schema!==2||binding.mode!==VISUAL_ADAPTER_MODE||!same(binding.scope,scope)||binding.outboundWamid!==w||binding.waIdHash!==hash(recipient)||!hex(binding.attemptId))return false;
  attemptId=binding.attemptId;knownOnly=true;
 }else{if(typeof opaque!=='string'||!opaque.startsWith(VISUAL_CALLBACK_PREFIX)||!hex(opaque.slice(VISUAL_CALLBACK_PREFIX.length)))return false;attemptId=opaque.slice(VISUAL_CALLBACK_PREFIX.length);}
 const p=(await tx.get(db.doc(attemptPath(attemptId)))).data();
 if(!p||!hex(p.jobId)||!same(p.scope,scope)||p.waIdHash!==hash(recipient)||knownOnly&&(p.state!=='accepted'||p.outboundWamid!==w)||!pos(p.providerAttemptAtMs)||at<Math.floor(p.providerAttemptAtMs/1000)*1000)return false;
 const j=(await tx.get(db.doc(jobPath(p.jobId)))).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||!same(j.scope,scope)||j.waId!==recipient||j.attemptId!==attemptId||knownOnly&&(j.state!=='accepted'||j.outboundWamid!==w))return false;
 const a=makeSealed(j,attemptId);if(!a||!attemptMatches(a,j,p))return false;
 return settleCore(db,tx,a,j,p,w,now,'signed_callback',state,at,ownerAuth);
}
export async function captureVisualSignedProviderStatus(db:Firestore,tx:Transaction,accountId:unknown,line:string,status:Row,now:number=Date.now()){
 if(!VISUAL_OWNER_PILOT_RELEASE_ENABLED&&!visualCheckoutCustomerRuntimeAvailable(db))return false;const auth=registeredOwnerAuth();if(!auth)return false;
 return reconcileCore(db,tx,accountId,line,status,now,auth);
}
/** Exact isolated emulator entry; no dependency injection into production.
 * Signature verifier matches Meta HMAC and raw bytes. Real registered webhook
 * must still use its existing validSignature before inspectSignedVisualInbound. */
export function visualRuntimeEmulatorHarness(db:Firestore,ownerAuth?:PrivateOwnerAuthReader){
 const project='demo-visual-signed-planner',app=getApps().find(a=>a.name==='visual-signed-test'&&a.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18565')throw Error('Isolated runtime emulator only.');
 return {inspectSigned:async(tx:Transaction,raw:Buffer,signature:string,secret:string,scope:Scope,claimedByOther:boolean,now:number,allowMedia=false)=>{
  if(!validSignature(raw,signature,secret))return null;
  let p:Row;try{p=JSON.parse(raw.toString('utf8'));}catch{return null;}
  const entry=p?.entry?.[0],change=entry?.changes?.[0],v=change?.value,m=v?.messages?.[0];if(p?.object!=='whatsapp_business_account'||!Array.isArray(p.entry)||p.entry.length!==1||!Array.isArray(entry?.changes)||entry.changes.length!==1||change?.field!=='messages'||v?.messaging_product!=='whatsapp'||!Array.isArray(v.messages)||v.messages.length!==1||!m)return null;
  const cid=hash(scope.phoneNumberId+':'+m.from),messageId=hash(scope.phoneNumberId+':'+m.id),conversation=(await tx.get(db.doc(conversationPath(cid)))).data(),existing=await tx.get(db.doc(conversationPath(cid)+'/messages/'+messageId));if(existing.exists)return null;
  return inspectCore(db,tx,{scope,accountId:entry.id,phoneNumberId:v.metadata?.phone_number_id,waId:m.from,wamid:m.id,messageId,conversationId:cid,message:m,conversation,claimedByOther,now},allowMedia,ownerAuth);
 },reserve:(id:string,s:Scope,now:number)=>reserveCore(db,id,s,now,false,ownerAuth),preflight:(a:SealedVisualAttempt,now:number)=>preflightCore(db,a,now,ownerAuth),finish:(a:SealedVisualAttempt,w:unknown,now:number)=>finishCore(db,a,w,now,ownerAuth),dispatch:(id:string,s:Scope,sender:(a:SealedVisualAttempt)=>Promise<string>,clock:()=>number,media?:MediaDispatch,address?:AddressDispatch)=>dispatchCore(db,id,s,sender,clock,media,ownerAuth,address),reconcileSigned:async(tx:Transaction,raw:Buffer,signature:string,secret:string,now:number)=>{
  if(!validSignature(raw,signature,secret))return false;let p:Row;try{p=JSON.parse(raw.toString('utf8'));}catch{return false;}
  const e=p?.entry?.[0],c=e?.changes?.[0],v=c?.value,status=v?.statuses?.[0];if(p?.object!=='whatsapp_business_account'||!Array.isArray(p.entry)||p.entry.length!==1||!Array.isArray(e?.changes)||e.changes.length!==1||c?.field!=='messages'||v?.messaging_product!=='whatsapp'||!Array.isArray(v.statuses)||v.statuses.length!==1||!status)return false;
  return reconcileCore(db,tx,e.id,v.metadata?.phone_number_id,status,now,ownerAuth);
 }};
}
