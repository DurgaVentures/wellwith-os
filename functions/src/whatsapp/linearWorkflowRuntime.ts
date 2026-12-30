import {readAutomationControl,automationEventAllowed,recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
/** Protected linear keyword runtime. Configuration publication is available
 * only through exact owner review; private execution remains OFF by default
 * and requires independently verified version-bound owner activation.
 * Only one explicitly reviewed test recipient. */
import {createHash,randomBytes} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {getAuth,type Auth} from 'firebase-admin/auth';
import {linearOwnerProofCurrent} from './linearOwnerPilotActivation.js';
import {LINEAR_KEYWORD_EXECUTION_ENABLED,LINEAR_OWNER_PILOT_ACTIVATION_ENABLED} from './linearKeywordRelease.js';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {readLinearDefinition} from './linearWorkflowRuntimeRehearsal.js';
export {LINEAR_KEYWORD_EXECUTION_ENABLED} from './linearKeywordRelease.js';
const PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),REGION='asia-south1',SERVICE='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
type Row=Record<string,any>;
export type LinearScope={accountId:string;phoneNumberId:string};
type Definition=NonNullable<ReturnType<typeof readLinearDefinition>>;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex'),hash=(s:unknown)=>sha(JSON.stringify(s));
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[1-9]\d{0,39}$/.test(s);
const uid=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const phone=(s:unknown):s is string=>typeof s==='string'&&/^91[6-9]\d{9}$/.test(s);
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(s);
const positive=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>0;
const nonnegative=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>=0&&s<1000000;
const role=(x:Row|undefined)=>x?.status==='active'&&['owner','super_admin'].includes(x.role);
const exact=(x:Row,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const scopeOk=(s:LinearScope)=>!!s&&id(s.accountId)&&id(s.phoneNumberId);
const same=(a:Row|undefined,b:LinearScope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const scopeKey=(s:LinearScope)=>hash(['linear-scope-v1',s.accountId,s.phoneNumberId]);
const vId=(s:LinearScope,v:number)=>hash(['linear-version-v1',scopeKey(s),v]);
const cId=(line:string,wa:string)=>sha(line+':'+wa),mId=(line:string,w:string)=>sha(line+':'+w);
const norm=(s:string)=>s.trim().toLocaleLowerCase('en-IN');
const stop=(s:string)=>['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(norm(s));
const reserved=(s:string)=>stop(s)||/^ww owner inr1 test\b/i.test(s)||/^ww_test_/i.test(s);
const stamp=()=>FieldValue.serverTimestamp(),DAY=86400000,FRESH=300000;
const heads='whatsappLinearWorkflowHeads',versions='whatsappLinearWorkflowVersions',reviews='whatsappLinearWorkflowReviews',receipts='whatsappLinearWorkflowReceipts',activations='whatsappLinearWorkflowActivations',evidence='whatsappLinearWorkflowEvidence',cursors='whatsappLinearWorkflowCursors',stops='whatsappLinearWorkflowStops',claims='whatsappLinearWorkflowClaims',jobs='whatsappLinearWorkflowOutbox',bindings='whatsappLinearWorkflowAccepted';
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
function validDraft(row:Row|undefined,revision:number):Definition|null{
 const d=readLinearDefinition(row?.definition);return d&&row?.status==='draft'&&row.executionEnabled===false&&row.revision===revision&&row.fingerprint===hash(d)?d:null;
}
function validVersion(v:Row|undefined,s:LinearScope){
 return !!v&&v.schema===1&&same(v.scope,s)&&positive(v.version)&&positive(v.epoch)&&uid(v.actorUid)&&uuid(v.draftId)&&positive(v.draftRevision)&&v.serviceReplyReviewed===true&&v.executionEnabled===false&&!!readLinearDefinition(v.definition)&&v.definition.requireConsent===false&&v.fingerprint===hash(readLinearDefinition(v.definition));
}
function current(h:Row|undefined,v:Row|undefined,s:LinearScope){
 return !!h&&validVersion(v,s)&&h.schema===1&&same(h.scope,s)&&h.state==='published_configuration'&&h.version===v!.version&&h.epoch===v!.epoch&&h.versionId===vId(s,v!.version)&&h.executionEnabled===false;
}
function publicHead(h:Row|undefined){
 return {state:h?.state??'unpublished',version:h?.version??0,epoch:h?.epoch??0,draftId:h?.draftId??null,draftRevision:h?.draftRevision??null,executionEnabled:false,activationRequired:true};
}
/** Real configuration-only callable core. No provider request, activation or
 * customer data. Status and exact owner-reviewed immutable version. */
export async function manageLinearWorkflowConfiguration(db:Firestore,actorUid:string,scope:LinearScope,input:Row,clock:()=>number=Date.now){
 if(!uid(actorUid))throw new HttpsError('unauthenticated','Sign in first.');
 if(!scopeOk(scope))return fail('Configured WhatsApp line needs review.');
 const action=input?.action,user=db.doc('users/'+actorUid),head=db.doc(heads+'/'+scopeKey(scope));
 if(!role((await user.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 const keys=action==='status'?['action']:['action','requestId','expectedVersion',...(action==='review'?['draftId','draftRevision']:action==='publish'?['reviewToken','confirmedServiceReply']:[])];
 if(!['status','review','publish','pause'].includes(action)||!exact(input,keys)||action!=='status'&&(!uuid(input.requestId)||!nonnegative(input.expectedVersion)))throw new HttpsError('invalid-argument','Invalid workflow configuration request.');
 if(action==='review'&&(!uuid(input.draftId)||!positive(input.draftRevision)))throw new HttpsError('invalid-argument','Choose an exact saved workflow revision.');
 if(action==='publish'&&(!hex(input.reviewToken)||input.confirmedServiceReply!==true))throw new HttpsError('invalid-argument','Confirm the reviewed solicited service reply.');
 if(action==='status')return db.runTransaction(async tx=>{const [a,h]=await Promise.all([tx.get(user),tx.get(head)]);if(!role(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');return publicHead(h.data());});
 const bodyHash=hash(input),receipt=db.doc(receipts+'/'+hash([scopeKey(scope),actorUid,input.requestId])),token=randomBytes(32).toString('hex'),now=clock();
 return db.runTransaction(async tx=>{
  const [a,h,r]=await Promise.all([tx.get(user),tx.get(head),tx.get(receipt)]),old=h.data();
  if(!role(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
  if(r.exists){if(r.data()?.bodyHash!==bodyHash)return fail('Request conflict.');return {...r.data()!.result,replayed:true};}
  if((old?.version??0)!==input.expectedVersion||old&&(!same(old.scope,scope)||!positive(old.epoch)||!['published_configuration','paused'].includes(old.state)))return fail('Workflow changed; refresh.');
  let result:Row;
  if(action==='review'){
   if(old?.state==='published_configuration')return fail('Pause the current configuration before reviewing a new version.');
   const original=await tx.get(db.doc('whatsappWorkflowDrafts/'+input.draftId)),definition=validDraft(original.data(),input.draftRevision);
   if(!definition)return fail('Exact saved keyword workflow is unsupported or changed.');
   if(definition.requireConsent)return fail('Verified consent for this service reply is not available. Keep it in preview.');
   const reviewRef=db.doc(reviews+'/'+hash(token));tx.create(reviewRef,{schema:1,uid:actorUid,scope,expectedVersion:input.expectedVersion,expectedEpoch:old?.epoch??0,draftId:input.draftId,draftRevision:input.draftRevision,fingerprint:hash(definition),expiresAtMs:now+FRESH,createdAt:stamp()});
   result={...publicHead(old),reviewToken:token,expiresAtMs:now+FRESH,reviewedDraftId:input.draftId,reviewedDraftRevision:input.draftRevision,definition};
  }else if(action==='publish'){
   if(old?.state==='published_configuration')return fail('Pause the current configuration first.');
   const reviewRef=db.doc(reviews+'/'+hash(input.reviewToken)),review=(await tx.get(reviewRef)).data();
   if(!review||review.uid!==actorUid||!same(review.scope,scope)||review.expectedVersion!==input.expectedVersion||review.expectedEpoch!==(old?.epoch??0)||!uuid(review.draftId)||!positive(review.draftRevision)||!positive(review.expiresAtMs)||review.expiresAtMs<now||review.usedAtMs)return fail('Review expired or changed.');
   const original=await tx.get(db.doc('whatsappWorkflowDrafts/'+review.draftId)),definition=validDraft(original.data(),review.draftRevision);
   if(!definition||definition.requireConsent||hash(definition)!==review.fingerprint)return fail('Original draft changed; review again.');
   const version=input.expectedVersion+1,epoch=(old?.epoch??0)+1,versionId=vId(scope,version);
   if(!nonnegative(version)||!nonnegative(epoch))return fail('Version limit reached.');
   const v={schema:1,scope,version,epoch,actorUid,draftId:review.draftId,draftRevision:review.draftRevision,fingerprint:review.fingerprint,definition,serviceReplyReviewed:true,executionEnabled:false,publishedAt:stamp()};
   tx.create(db.doc(versions+'/'+versionId),v);tx.update(reviewRef,{usedAtMs:now});
   const next={schema:1,scope,state:'published_configuration',version,epoch,versionId,draftId:v.draftId,draftRevision:v.draftRevision,executionEnabled:false,updatedBy:actorUid,updatedAt:stamp()};tx.set(head,next);result=publicHead(next);
  }else{
   if(!old||old.state!=='published_configuration'||!nonnegative(old.epoch+1))return fail('No exact configuration to pause.');
   const next={...old,state:'paused',epoch:old.epoch+1,updatedBy:actorUid,updatedAt:stamp()};tx.set(head,next);result=publicHead(next);
  }
  tx.create(receipt,{schema:1,actorUid,scope,bodyHash,result,createdAt:stamp()});return {...result,replayed:false};
 });
}
export const manageWhatsAppLinearWorkflow=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE,secrets:[PHONE]},async r=>{
 if(!r.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');
 return manageLinearWorkflowConfiguration(getFirestore(),r.auth.uid,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:PHONE.value().trim()},r.data);
});
/** Activation is deliberately not writable here. Separate protected owner test
 * must prove provider scope, exact reviewed published version, one recipient,
 * and fresh signed enrollment; no old publication auto-activates after deploy. */
function activationValid(a:Row|undefined,h:Row|undefined,v:Row|undefined,s:LinearScope,recipient:string,now:number){
 return current(h,v,s)&&!!a&&a.schema===2&&a.enabled===true&&a.mode==='single_verified_owner_keyword_pilot_v1'&&same(a.scope,s)&&a.version===v!.version&&a.epoch===v!.epoch&&a.fingerprint===v!.fingerprint&&a.ownerUid===v!.actorUid&&hex(a.providerProofDigest)&&a.recipientHash===sha(recipient)&&positive(a.enabledAtMs)&&positive(a.expiresAtMs)&&a.enabledAtMs<=now&&a.expiresAtMs>now&&a.expiresAtMs-a.enabledAtMs<=15*60000&&hex(a.ownerRevision)&&hex(a.pilotRevision)&&hex(a.paymentRevision)&&hex(a.receiptRevision)&&hex(a.sourceMessageId)&&positive(a.sourceAtMs);
}
export type LinearInbound={scope:LinearScope;accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:Row;conversation:Row|undefined;claimedByOther:boolean;now:number};
type Plan={writes:Array<{path:string;data:Row;create:boolean}>;evidenceId:string|null};
function inboundValid(i:LinearInbound){
 return scopeOk(i.scope)&&i.accountId===i.scope.accountId&&i.phoneNumberId===i.scope.phoneNumberId&&phone(i.waId)&&wamid(i.wamid)&&i.messageId===mId(i.phoneNumberId,i.wamid)&&i.conversationId===cId(i.phoneNumberId,i.waId)&&i.message?.from===i.waId&&i.message.id===i.wamid&&typeof i.message.timestamp==='string'&&/^\d{10}$/.test(i.message.timestamp)&&positive(i.now)&&Number(i.message.timestamp)*1000<=i.now;
}
/** Internal read phase in existing HMAC-authenticated first insert. All writes
 * deferred until existing invoice consent reads complete. */
async function inspectCore(db:Firestore,tx:Transaction,i:LinearInbound):Promise<Plan|null>{
 if(!inboundValid(i))return null;
 const {scope,waId,messageId,conversationId,message,conversation,now}=i,epochMs=Number(message.timestamp)*1000;
 const text=message.type==='text'&&typeof message.text?.body==='string'&&message.text.body.length<=4096?message.text.body:'';
 const withdrawal=message.type==='text'&&stop(text);
 const a=await tx.get(db.doc(activations+'/'+scopeKey(scope))),act=a.data();
 if(!act||act.schema!==2||act.mode!=='single_verified_owner_keyword_pilot_v1'||!same(act.scope,scope)||act.recipientHash!==sha(waId))return null;
 const [h,p,s1,s2,s3,prior]=await Promise.all([tx.get(db.doc(heads+'/'+scopeKey(scope))),tx.get(db.doc(cursors+'/'+conversationId)),tx.get(db.doc(stops+'/'+conversationId)),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId)),tx.get(db.doc(evidence+'/'+messageId))]);
 if(prior.exists)return null;
 const head=h.data(),cursor=p.data(),prev=conversation?.lastInboundAt;
 // Do not collect evidence or cursor data for unrelated recipients. Keep STOP
 // for the one reviewed recipient even while its publication is paused.

 const newer=!cursor||positive(cursor.atMs)&&epochMs>cursor.atMs,tied=!!cursor&&cursor.atMs===epochMs&&cursor.messageId!==messageId;
 const w:Plan['writes']=[];let queued=false;
 const add=(path:string,data:Row,create=true)=>w.push({path,data,create});
 const automation=await readAutomationControl(db,tx,conversationId);
 if(automationEventAllowed(automation,epochMs)&&!withdrawal&&!s1.exists&&!s2.exists&&!s3.exists&&!i.claimedByOther&&!conversation?.ctwaTracked&&message.referral===undefined&&message.context===undefined&&message.type==='text'&&!reserved(text)&&text&&newer&&(!prev||prev instanceof Timestamp&&prev.toMillis()<epochMs)&&now-epochMs<=FRESH&&head&&positive(head.version)){
  const v=(await tx.get(db.doc(versions+'/'+vId(scope,head.version)))).data();
  if(activationValid(act,head,v,scope,waId,now)&&epochMs>=act!.enabledAtMs&&norm(text)===norm(v!.definition.trigger.match)){
   const claimId=hash([scopeKey(scope),head.version,conversationId]),jobId=hash(['linear-job-v1',scopeKey(scope),head.version,messageId]);
   const [actor,draft,claim,job]=await Promise.all([tx.get(db.doc('users/'+v!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+v!.draftId)),tx.get(db.doc(claims+'/'+claimId)),tx.get(db.doc(jobs+'/'+jobId))]);
   if(role(actor.data())&&validDraft(draft.data(),v!.draftRevision)&&draft.data()!.fingerprint===v!.fingerprint&&!claim.exists&&!job.exists&&await linearOwnerProofCurrent(db,tx,act!,actor,scope,waId)){
    add(jobs+'/'+jobId,{schema:1,state:'queued',scope,version:head.version,epoch:head.epoch,versionId:head.versionId,fingerprint:v!.fingerprint,activationDigest:act!.providerProofDigest,waId,conversationId,messageId,eventAtMs:epochMs,body:v!.definition.steps[0].value,tag:v!.definition.steps[1]?.value??null,createdAt:stamp()});
    add(claims+'/'+claimId,{jobId,scope,version:head.version,conversationId,createdAt:stamp()});queued=true;
   }
  }
 }
 if(withdrawal&&!s1.exists)add(stops+'/'+conversationId,{schema:1,scope,messageId,eventAtMs:epochMs,createdAt:stamp()});
 if(newer||tied)add(cursors+'/'+conversationId,{schema:1,scope,messageId,atMs:epochMs,ambiguous:tied,updatedAt:stamp()},false);
 add(evidence+'/'+messageId,{schema:1,source:'signed_whatsapp_webhook',scope,messageId,conversationId,waIdHash:sha(waId),eventAtMs:epochMs,kind:withdrawal?'stop':String(message.type??'unknown').slice(0,40),queued,createdAt:stamp()});
 return {writes:w,evidenceId:messageId};
}
/** A diagnostic CTWA result records a hold only, not an active reply claim.
 * Preserve actual CTWA tracking and the existing owner-payment pilot precedence. */
export function linearInboundClaimedByOther(ownerPilot:unknown,ctwa:{kind:string}|null):boolean{return !!ownerPilot||ctwa?.kind==='tracked';}
export async function inspectSignedLinearInbound(db:Firestore,tx:Transaction,i:LinearInbound){
 if(!LINEAR_KEYWORD_EXECUTION_ENABLED||!LINEAR_OWNER_PILOT_ACTIVATION_ENABLED||i.scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID)return null;
 return inspectCore(db,tx,i);
}
export function writeSignedLinearInbound(db:Firestore,tx:Transaction,p:Plan){
 for(const w of p.writes)if(w.create)tx.create(db.doc(w.path),w.data);else tx.set(db.doc(w.path),w.data);
}
type Sender=(payload:Row)=>Promise<string>;
type OwnerAuthReader=Pick<Auth,'getUser'|'getUserByPhoneNumber'>;
async function claimCore(db:Firestore,jobId:string,now:number,scope:LinearScope,auth:OwnerAuthReader){
 if(!hex(jobId)||!positive(now)||!scopeOk(scope))return null;
 const ref=db.doc(jobs+'/'+jobId);
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();
  if(!j||j.schema!==1||j.state!=='queued'||!same(j.scope,scope)||!phone(j.waId)||!hex(j.versionId)||!hex(j.messageId)||!hex(j.conversationId)||!positive(j.version)||j.conversationId!==cId(scope.phoneNumberId,j.waId)||jobId!==hash(['linear-job-v1',scopeKey(scope),j.version,j.messageId]))return null;
  const conv=db.doc('whatsappConversations/'+j.conversationId);
  const [head,a,v,c,m,e,p,s1,s2,s3]=await Promise.all([tx.get(db.doc(heads+'/'+scopeKey(scope))),tx.get(db.doc(activations+'/'+scopeKey(scope))),tx.get(db.doc(versions+'/'+j.versionId)),tx.get(conv),tx.get(conv.collection('messages').doc(j.messageId)),tx.get(db.doc(evidence+'/'+j.messageId)),tx.get(db.doc(cursors+'/'+j.conversationId)),tx.get(db.doc(stops+'/'+j.conversationId)),tx.get(db.doc('whatsappAdStops/'+j.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+j.conversationId))]);
  const h=head.data(),act=a.data(),version=v.data(),cd=c.data(),md=m.data(),ed=e.data(),cursor=p.data();
  const automation=await readAutomationControl(db,tx,j.conversationId);
  let good=automationEventAllowed(automation,j.eventAtMs)&&activationValid(act,h,version,scope,j.waId,now)&&j.version===h?.version&&j.epoch===h?.epoch&&j.fingerprint===version?.fingerprint&&j.activationDigest===act?.providerProofDigest&&j.body===version?.definition.steps[0].value&&j.tag===(version?.definition.steps[1]?.value??null)&&ed?.source==='signed_whatsapp_webhook'&&ed.queued===true&&same(ed.scope,scope)&&ed.messageId===j.messageId&&ed.conversationId===j.conversationId&&ed.eventAtMs===j.eventAtMs&&ed.waIdHash===sha(j.waId)&&md?.linearWorkflowEvidenceId===j.messageId&&md.direction==='inbound'&&md.phoneNumberId===scope.phoneNumberId&&md.waId===j.waId&&wamid(md.wamid)&&mId(scope.phoneNumberId,md.wamid)===j.messageId&&md.type==='text'&&!md.adInquiryEvidenceId&&!md.ownerPaymentPilotEvidenceId&&typeof md.content?.text==='string'&&norm(md.content.text)===norm(version?.definition.trigger.match??'')&&md.messageAt instanceof Timestamp&&md.messageAt.toMillis()===j.eventAtMs&&same(cursor?.scope,scope)&&cursor?.messageId===j.messageId&&cursor?.atMs===j.eventAtMs&&cursor?.ambiguous===false&&cd?.phoneNumberId===scope.phoneNumberId&&cd?.waId===j.waId&&!cd.ctwaTracked&&cd.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&now>=j.eventAtMs&&now-j.eventAtMs<DAY&&!s1.exists&&!s2.exists&&!s3.exists;
  if(good){const [actor,draft]=await Promise.all([tx.get(db.doc('users/'+version!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+version!.draftId))]);good=role(actor.data())&&!!validDraft(draft.data(),version!.draftRevision)&&draft.data()!.fingerprint===version!.fingerprint&&await linearOwnerProofCurrent(db,tx,act!,actor,scope,j.waId,auth);}
  if(!good){tx.update(ref,{state:'held',updatedAt:stamp()});return null;}
  tx.update(ref,{state:'send_reserved',automationClaimRevision:automation.revision,reservedAtMs:now,updatedAt:stamp()});
  return {payload:{messaging_product:'whatsapp',recipient_type:'individual',to:j.waId,type:'text',text:{body:j.body,preview_url:false}},conversationId:j.conversationId,eventAtMs:j.eventAtMs,automationRevision:automation.revision};
 });
}
async function finishCore(db:Firestore,jobId:string,outbound:string|null,now:number,scope:LinearScope,auth:OwnerAuthReader){
 const ref=db.doc(jobs+'/'+jobId);
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.state!=='send_reserved'||!same(j.scope,scope)||!positive(j.reservedAtMs)||now<j.reservedAtMs)return;
  if(!wamid(outbound)){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});return;}
  const conv=db.doc('whatsappConversations/'+j.conversationId),message=conv.collection('messages').doc(mId(scope.phoneNumberId,outbound)),binding=db.doc(bindings+'/'+mId(scope.phoneNumberId,outbound));
  const [old,b,c,h,a,v,s1,s2,s3]=await Promise.all([tx.get(message),tx.get(binding),tx.get(conv),tx.get(db.doc(heads+'/'+scopeKey(scope))),tx.get(db.doc(activations+'/'+scopeKey(scope))),tx.get(db.doc(versions+'/'+j.versionId)),tx.get(db.doc(stops+'/'+j.conversationId)),tx.get(db.doc('whatsappAdStops/'+j.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+j.conversationId))]);
  if(old.exists||b.exists){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});return;}
  const cd=c.data(),version=v.data(),head=h.data(),act=a.data();
  const automation=await readAutomationControl(db,tx,j.conversationId);
  let active=automationEventAllowed(automation,j.eventAtMs)&&automation.revision===(j.automationClaimRevision??0)&&activationValid(act,head,version,scope,j.waId,now)&&head?.version===j.version&&head?.epoch===j.epoch&&act?.providerProofDigest===j.activationDigest&&!s1.exists&&!s2.exists&&!s3.exists&&cd?.phoneNumberId===scope.phoneNumberId&&cd?.waId===j.waId&&now-j.eventAtMs<DAY;
  if(active){const [actor,draft]=await Promise.all([tx.get(db.doc('users/'+version!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+version!.draftId))]);active=role(actor.data())&&!!validDraft(draft.data(),version!.draftRevision)&&draft.data()!.fingerprint===version!.fingerprint&&await linearOwnerProofCurrent(db,tx,act!,actor,scope,j.waId,auth);}
  const tags=cd?.tags??[],tagApplied=active&&typeof j.tag==='string'&&Array.isArray(tags)&&tags.every(x=>typeof x==='string')&&tags.length<=20&&(tags.includes(j.tag)||tags.length<20);
  tx.create(binding,{schema:1,jobId,scope,conversationId:j.conversationId,createdAt:stamp()});
  tx.create(message,{wamid:outbound,direction:'outbound',type:'text',content:{type:'text',text:j.body},status:'sent',phoneNumberId:scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(now),linearWorkflowJobId:jobId,createdAt:stamp()});
  if(cd){const latest=!(cd.lastMessageAt instanceof Timestamp)||cd.lastMessageAt.toMillis()<=now;tx.update(conv,{...(tagApplied?{tags:FieldValue.arrayUnion(j.tag)}:{}),...(latest?{lastMessageAt:Timestamp.fromMillis(now),lastMessagePreview:j.body.slice(0,180),lastMessageDirection:'outbound'}:{}),updatedAt:stamp()});}
  tx.update(ref,{state:'accepted',outboundWamid:outbound,tagApplied,updatedAt:stamp()});
 });
}
async function dispatchCore(db:Firestore,jobId:string,scope:LinearScope,sender:Sender,clock:()=>number,auth:OwnerAuthReader){
 const claim=await claimCore(db,jobId,clock(),scope,auth);if(!claim)return false;
 if(!await recheckAutomationBeforeProvider(db,claim.conversationId,claim.automationRevision,claim.eventAtMs)){await db.runTransaction(async tx=>{const ref=db.doc(jobs+'/'+jobId),r=await tx.get(ref);if(r.get('state')==='send_reserved')tx.update(ref,{state:'held',holdReason:'conversation_automation_paused',updatedAt:stamp()});});return false;}
 let outbound:string|null=null;try{outbound=await sender(claim.payload);}catch{/* ambiguous attempt; never retry */}
 await finishCore(db,jobId,outbound,clock(),scope,auth);return true;
}
export async function dispatchLinearKeywordReply(db:Firestore,jobId:string,scope:LinearScope,sender:Sender,clock:()=>number=Date.now){
 if(!LINEAR_KEYWORD_EXECUTION_ENABLED||!LINEAR_OWNER_PILOT_ACTIVATION_ENABLED||scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID)return false;
 return dispatchCore(db,jobId,scope,sender,clock,getAuth());
}
/** Exact isolated integration harness. No live release flag or production
 * bypass: requires named emulator-only project and injected synthetic sender. */
export function linearRuntimeEmulatorHarness(db:Firestore){
 const project='demo-wa-linear-protected',app=getApps().find(a=>a.name==='linear-protected-test'&&a.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18564')return fail('Isolated runtime emulator only.');
 return {inspect:(tx:Transaction,i:LinearInbound)=>inspectCore(db,tx,i),dispatch:(jobId:string,s:LinearScope,sender:Sender,clock:()=>number,auth:OwnerAuthReader)=>dispatchCore(db,jobId,s,sender,clock,auth)};
}
