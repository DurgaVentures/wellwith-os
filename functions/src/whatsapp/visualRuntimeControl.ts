import {readCustomerCheckoutActivationReadiness,CUSTOMER_CHECKOUT_EXECUTION_SCOPE} from './visualCheckoutCustomerExecution.js';
import {visualCheckoutCustomerRuntimeAvailable} from './visualCheckoutCustomerRelease.js';
import {visualAddressRuntimeAvailable} from './visualAddressRelease.js';
/** Owner-only readiness and history reads; transition core is emulator-only.
 * No real activation/deactivation route or provider access in this release. */
import {createHash} from 'node:crypto';
import {getAuth} from 'firebase-admin/auth';
import {issueOwnerSignedChallenge,consumeOwnerSignedChallenge,readOwnerSignedChallengeCurrent,type OwnerSignedProof} from './ownerSignedChallenge.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {visualOwnerProofDigest} from './visualOwnerPilotModel.js';
import {VISUAL_OWNER_PILOT_RELEASE_ENABLED} from './visualOwnerPilotRelease.js';
import {getApps} from 'firebase-admin/app';
import {FieldValue,getFirestore,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {pinVisualCheckoutProduct,sameProductPricePin} from './visualCheckoutProductPrice.js';
import {visualCheckoutRuntimeAvailable} from './visualCheckoutRelease.js';
import {readVisualRuntimeManifest,VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {VISUAL_CRM_RUNTIME_CAPABILITY} from './visualCrmCapability.js';
import {VISUAL_CRM_INTERNAL_RUNTIME_ENABLED} from './visualCrmRelease.js';
import {VISUAL_MEDIA_RUNTIME_ENABLED,VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED,VISUAL_OWNER_ACTIVATION_ENABLED} from './visualRuntimeRelease.js';
type Scope={accountId:string;phoneNumberId:string};
type Row=Record<string,any>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<1000000;
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const scopeOk=(s:Scope)=>s?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(s.phoneNumberId);
const key=(s:Scope)=>hash(['automation-authoring-v1',s.accountId,s.phoneNumberId]);
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const active=(a:Row|undefined,role:string)=>a?.status==='active'&&a.role===role&&['owner','super_admin'].includes(role);
const denied=()=>new HttpsError('permission-denied','Verified active Owner or Super Admin required.');
const held=(m:string)=>new HttpsError('failed-precondition',m);
const invalid=()=>new HttpsError('invalid-argument','Invalid visual runtime review request.');
function check(uid:string,role:string,s:Scope,w:string){
 if(!uid||uid.includes('/')||uid.length>128||!['owner','super_admin'].includes(role))throw denied();
 if(!scopeOk(s)||!uuid(w))throw invalid();
}
async function selected(db:Firestore,tx:Transaction,uid:string,role:string,s:Scope,w:string){
 const ref=db.doc('automationWorkflows/'+w),headRef=db.doc('automationWorkflowRuntime/'+key(s));
 const [a,r,h]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(headRef)]);
 if(!active(a.data(),role))throw denied();const root=r.data(),head=h.data(),v=root?.publicationVersion;
 if(!root||root.scopeKey!==key(s)||!same(root.scope,s)||!integer(v)||v<1||!integer(root.activationEpoch)||root.archived===true||root.deletionLocked===true||!hex(root.publishedDigest)||!integer(root.publishedDraftRevision)||root.publishedDraftRevision<1)throw held('Published configuration unavailable.');
 const pub=(await tx.get(ref.collection('versions').doc('published-'+v))).data(),review=readVisualRuntimeManifest(pub?.graph,pub?.capability,pub?.videoAssets,s,pub?.formAssets,pub?.productPrice);
 if(!pub||pub.kind!=='published_review'||pub.schemaVersion!==1||pub.scopeKey!==key(s)||pub.publicationVersion!==v||pub.sourceDraftRevision!==root.publishedDraftRevision||pub.digest!==root.publishedDigest||![VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY,VISUAL_CRM_RUNTIME_CAPABILITY].includes(pub.capability)||pub.executionEnabled!==false||pub.publicationEnabled!==false||!review||hash(review.graph)!==pub.digest)throw held('Published configuration integrity needs review.');
 if([VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(pub.capability)){if(pub.runtimeDigest!==review.runtimeDigest||root.publishedRuntimeDigest!==review.runtimeDigest)throw held('Published asset pin integrity needs review.');}else if(pub.runtimeDigest!==undefined||root.publishedRuntimeDigest!==undefined)throw held('Unexpected video pin.');
 if(head&&(!same(head.scope,s)||head.schema!==1||head.mode!=='visual_graph_v1'||typeof head.enabled!=='boolean'||!integer(head.epoch)||!uuid(head.workflowId)||!integer(head.version)||head.version<1||!hex(head.digest)))throw held('Line runtime state needs review.');
 const isSelected=!!head&&head.workflowId===w,consistent=root.activationState==='active'?isSelected&&head!.enabled===true&&root.activeVersion===head!.version&&root.activationEpoch===head!.epoch&&root.publicationVersion===head!.version&&root.publishedDigest===head!.digest&&root.publishedRuntimeDigest===head!.runtimeDigest:root.activationState==='off'&&root.activeVersion===null&&!(isSelected&&head!.enabled);
 if(!consistent)throw held('Runtime state changed or needs review.');
 return {ref,headRef,root,head,pub,review,isSelected};
}
/** Exact read-only active visual graph. Reuses the same immutable manifest
 * and line-head consistency proof as runtime status. No credentials, private
 * owner challenge, media bytes or mutable runtime records are returned. */
export async function inspectActiveVisualCanvasTx(db:Firestore,tx:Transaction,uid:string,role:string,s:Scope,w:string){
 check(uid,role,s,w);const {root,head,pub,review,isSelected}=await selected(db,tx,uid,role,s,w);
 if(!isSelected||head?.enabled!==true||root.activationState!=='active'||!integer(head.epoch)||head.epoch<1)throw held('No exact active workflow version. Refresh the list.');
 return {workflowId:w,publicationVersion:root.activeVersion as number,sourceDraftRevision:root.publishedDraftRevision as number,graphDigest:pub.digest as string,activationEpoch:head.epoch as number,graph:review.graph,readOnly:true as const};
}
export async function readActiveVisualCanvas(db:Firestore,uid:string,role:string,s:Scope,w:string){return db.runTransaction(tx=>inspectActiveVisualCanvasTx(db,tx,uid,role,s,w),{readOnly:true});}
const releaseAvailable=()=>VISUAL_OWNER_PILOT_RELEASE_ENABLED;
export async function readVisualRuntimeStatus(db:Firestore,uid:string,role:string,s:Scope,w:string,expectedVersion?:number,expectedDigest?:string,merchantKeyAccess?:()=>string){
 check(uid,role,s,w);if(expectedVersion!==undefined&&(!integer(expectedVersion)||expectedVersion<1||!hex(expectedDigest)))throw invalid();
 return db.runTransaction(async tx=>{
  const {root,head,pub,review,isSelected}=await selected(db,tx,uid,role,s,w);
  if(expectedVersion!==undefined&&(root.publicationVersion!==expectedVersion||pub.digest!==expectedDigest))throw held('Published configuration changed. Reopen review.');
  const reasons:string[]=[],replacementRequired=root.derivedFromWorkflowId!==undefined;
  if(pub.capability===VISUAL_CRM_RUNTIME_CAPABILITY){
   const [legacyCrm,legacyOrder]=await Promise.all([tx.get(db.doc('whatsappWorkflowRuntime/crmLead')),tx.get(db.doc('whatsappWorkflowRuntime/adInquiryEvidence'))]);
   const off=legacyCrm.exists&&legacyCrm.get('enabled')===false&&legacyOrder.get('enabled')===false&&legacyOrder.get('prepaidEnabled')===false;
   const configured=isSelected&&head?.enabled===true&&head.executionScope==='crm_internal_only';
   const activeActor=configured&&(await tx.get(db.doc('users/'+head!.activatedBy))).data();
   const crmExecutionEnabled=VISUAL_CRM_INTERNAL_RUNTIME_ENABLED&&configured&&off&&!!activeActor&&activeActor.status==='active'&&activeActor.role==='super_admin';
   return {workflowId:w,publicationVersion:root.publicationVersion,publishedDraftRevision:root.publishedDraftRevision,publishedDigest:pub.digest,lineEpoch:head?.epoch??0,storedState:isSelected&&head?.enabled?'configured_active':'off',lineOccupied:head?.enabled===true,activeVersion:isSelected&&head?.enabled?head.version:null,runtimeEnabled:false,activationAvailable:false,deactivationAvailable:false,crmExecutionEnabled,crmActivationAvailable:!replacementRequired&&role==='super_admin'&&VISUAL_CRM_INTERNAL_RUNTIME_ENABLED&&off&&head?.enabled!==true&&root.draftRevision===root.publishedDraftRevision,crmDeactivationAvailable:role==='super_admin'&&configured,...(replacementRequired?{replacementRequired:true}:{}),reasons:[...(replacementRequired?['Next-version draft must replace the reviewed active workflow. Generic activation unavailable.']:[]),'Internal CRM only. No customer messages.',...(!off?['Legacy CRM or ordering is not confirmed OFF.']:[]),...(configured&&!crmExecutionEnabled?['Execution held; stop and review current configuration.']:[])]};
  }
  reasons.push(pub.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&!visualCheckoutRuntimeAvailable(db)?'Checkout configuration published; order/payment runtime and owner checkout test are OFF.':'Customer-wide visual runtime is OFF. Only a verified owner-number test is available.');
  const customer=pub.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?await readCustomerCheckoutActivationReadiness(db,tx,s,{...root,id:w},pub,head,uid,role,role==='super_admin'&&visualCheckoutCustomerRuntimeAvailable(db)&&merchantKeyAccess?merchantKeyAccess():'',Date.now()):null;
  if(customer?.customerCheckoutEnabled)reasons.splice(0,reasons.length,'Customer checkout is active: ordinary signed inbound CRM intake, welcome, and exact confirmed orders.');else if(customer?.customerCheckoutActivationAvailable)reasons.splice(0,reasons.length,'Customer checkout ready. Activate only this exact published configuration.');else if(customer?.customerCheckoutStopAvailable)reasons.splice(0,reasons.length,'Customer checkout held. Stop explicitly and review.');
 const productCurrent=!review.productPrice||sameProductPricePin(review.productPrice,await pinVisualCheckoutProduct(db,review.graph,tx));if(!productCurrent)reasons.push('Product Master price or identity changed. Reopen publication review.');
  const available=pub.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?visualCheckoutRuntimeAvailable(db)&&productCurrent:pub.capability!==VISUAL_ADDRESS_RUNTIME_CAPABILITY||visualAddressRuntimeAvailable();const ownerTest=role==='super_admin'&&releaseAvailable()&&available;
  const activeOwnerTest=isSelected&&head?.enabled===true&&head.executionScope==='single_verified_owner'&&hex(head.ownerChallengeId);
  let ownerTestState:'off'|'armed'|'expired'|'held'|'configured'='off';
  if(activeOwnerTest){
   const now=Date.now();
   if(!Number.isSafeInteger(head.expiresAtMs)||head.expiresAtMs<=now)ownerTestState='expired';
   else if(role!=='super_admin')ownerTestState='configured';
   else{const app=getApps().find(a=>a.name==='[DEFAULT]'),p=head.ownerProof as OwnerSignedProof|undefined;let current=false;try{current=!!(releaseAvailable()&&available&&app&&p&&p.ownerUid===head.activatedBy&&p.challengeId===head.ownerChallengeId&&p.recipientHash===head.recipientHash&&p.expiresAtMs===head.expiresAtMs&&visualOwnerProofDigest(p)===head.providerProofDigest&&await readOwnerSignedChallengeCurrent(db,tx,{scope:s,proof:p,now,auth:getAuth(app),purpose:'visual_workflow_pilot'}));}catch{/* held */}ownerTestState=current?'armed':'held';}
  }
  if(!ownerTest)reasons.push('Verified owner-only test is unavailable.');
  if(activeOwnerTest)reasons.push(ownerTestState==='held'?'Own-number test is held: owner verification, STOP/pause or pending send context changed. Stop and review.':'Only the exact verified owner may use this temporary test. Stop it explicitly before another workflow.');
  if(head?.enabled===true&&!isSelected)reasons.push('Another workflow already holds this WhatsApp line. Stop it explicitly before testing.');
  if(replacementRequired)reasons.unshift('Next-version draft must replace the reviewed active workflow. Generic activation unavailable.');
  return {workflowId:w,publicationVersion:root.publicationVersion,publishedDraftRevision:root.publishedDraftRevision,publishedDigest:pub.digest,...(pub.runtimeDigest?{publishedRuntimeDigest:pub.runtimeDigest}:{}),lineEpoch:head?.epoch??0,storedState:isSelected&&head?.enabled?'configured_active':'off',lineOccupied:head?.enabled===true,activeVersion:isSelected&&head?.enabled?head.version:null,runtimeEnabled:false,activationAvailable:false,deactivationAvailable:false,...(customer??{}),...(replacementRequired?{replacementRequired:true,customerCheckoutActivationAvailable:false}:{}),ownerTestAvailable:!replacementRequired&&!customer?.customerCheckoutEnabled&&!customer?.customerCheckoutActivationAvailable&&ownerTest&&head?.enabled!==true&&root.draftRevision===root.publishedDraftRevision,ownerTestStopAvailable:role==='super_admin'&&activeOwnerTest,ownerTestExpiresAtMs:activeOwnerTest?head.expiresAtMs??null:null,ownerTestState,checkoutMerchantReviewAvailable:role==='super_admin'&&pub.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&head?.enabled!==true,reasons};
 });
}
const states=new Set(['queued','send_reserved','sending','waiting_reply','ended','held','send_unknown','accepted']);
const internalOutcomes=new Set(['created_assigned','created_unassigned','existing_lead','already_processed','processed','ignored','unsupported_mobile','identity_review_required','sequence_review_required','signed_context_changed']);
const reasonLabels=new Set(['crm_internal_held','signed_stop','signed_context_changed','send_time_control_changed','attempt_payload_integrity_changed','provider_acceptance_unknown','provider_binding_conflict','signed_provider_failed','runtime_inactive','media_asset_changed','media_upload_context_changed','media_message_context_changed','media_upload_unknown','media_upload_unverified','media_reservation_abandoned','native_form_binding_changed','payment_link_sent','unpaid_cod_order','checkout_review_required','create_unknown','send_unknown','quote_binding_invalid']);
const nodeId=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x);
export async function readVisualRunLogs(db:Firestore,uid:string,role:string,s:Scope,w:string,beforeId:string|null){
 check(uid,role,s,w);if(beforeId!==null&&!hex(beforeId))throw invalid();
 return db.runTransaction(async tx=>{
  const {ref,head}=await selected(db,tx,uid,role,s,w),runs=ref.collection('runs');let query=runs.orderBy('updatedAt','desc');
  if(beforeId){const cursor=await tx.get(runs.doc(beforeId));if(!cursor.exists||cursor.get('scopeKey')!==key(s)||cursor.get('workflowId')!==w)throw held('Run history cursor changed.');query=query.startAfter(cursor);}
  const page=await tx.get(query.limit(51)),docs=page.docs.slice(0,50);
  const rows=docs.map(doc=>{
   const d=doc.data();if(!hex(doc.id)||d.schema!==1||d.scopeKey!==key(s)||d.workflowId!==w||!integer(d.version)||d.version<1||!integer(d.epoch)||d.epoch<1||!states.has(d.state)||!nodeId(d.nodeId)||!integer(d.events)||!integer(d.attempts)||!integer(d.accepted)||d.accepted>d.attempts||millis(d.updatedAt)===null||millis(d.createdAt)===null||d.reason!==null&&!reasonLabels.has(d.reason))throw held('Run log integrity needs review.');
   return {runId:doc.id,publicationVersion:d.version,activationEpoch:d.epoch,state:d.state,lastNodeId:d.nodeId,events:d.events,attempts:d.attempts,accepted:d.accepted,reason:d.reason,...(typeof d.internalOutcome==='string'&&internalOutcomes.has(d.internalOutcome)?{internalOutcome:d.internalOutcome}:{}),startedAtMs:millis(d.createdAt),updatedAtMs:millis(d.updatedAt),currentActivation:head?.enabled===true&&head.workflowId===w&&head.epoch===d.epoch&&(releaseAvailable()&&head.executionScope==='single_verified_owner'&&hex(head.ownerChallengeId)&&Number.isSafeInteger(head.expiresAtMs)&&head.expiresAtMs>Date.now()||VISUAL_CRM_INTERNAL_RUNTIME_ENABLED&&head.executionScope==='crm_internal_only'||visualCheckoutCustomerRuntimeAvailable(db)&&head.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE)};
  });
  return {workflowId:w,rows,nextBeforeId:page.size>50?docs.at(-1)!.id:null,runtimeEnabled:false};
 });
}
type Transition={action:'activate'|'deactivate';workflowId:string;requestId:string;expectedEpoch:number;expectedVersion:number;expectedDigest:string;expectedRuntimeDigest?:string;confirmed:true};
type SyntheticProof={recipientHash:string;providerProofDigest:string;expiresAtMs:number};
/** Strict transition core is intentionally NOT exported or reachable via a
 * registered callable. Its only entry is the isolated named emulator below. */
async function transitionCore(db:Firestore,uid:string,role:string,s:Scope,i:Transition,now:number,proof?:SyntheticProof){
 check(uid,role,s,i.workflowId);if(!['activate','deactivate'].includes(i.action)||i.confirmed!==true||!uuid(i.requestId)||!integer(i.expectedEpoch)||!integer(i.expectedVersion)||i.expectedVersion<1||!hex(i.expectedDigest)||!Number.isSafeInteger(now)||now<=0)throw invalid();
 const fingerprint=hash(['visual-control-v1',key(s),uid,i.action,i.expectedEpoch,i.expectedVersion,i.expectedDigest,i.workflowId,proof??null,...(i.expectedRuntimeDigest?[i.expectedRuntimeDigest]:[])]);
 return db.runTransaction(async tx=>{
  const {ref,headRef,root,head,pub,review,isSelected}=await selected(db,tx,uid,role,s,i.workflowId),receipt=ref.collection('receipts').doc(hash([uid,i.requestId])),prior=await tx.get(receipt);
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw held('Request ID already used.');return {...prior.get('result'),replayed:true};}
  if(root.publicationVersion!==i.expectedVersion||pub.digest!==i.expectedDigest||pub.runtimeDigest!==i.expectedRuntimeDigest||(head?.epoch??0)!==i.expectedEpoch||i.expectedEpoch>=999998)throw held('Line/runtime revision changed. Reopen review.');
  const epoch=i.expectedEpoch+1,enabled=i.action==='activate';
  if(enabled){
   if(head?.enabled===true||root.activationState!=='off'||root.activeVersion!==null||!proof||!hex(proof.recipientHash)||!hex(proof.providerProofDigest)||!Number.isSafeInteger(proof.expiresAtMs)||proof.expiresAtMs<=now||proof.expiresAtMs-now>15*60000)throw held('Exact pilot proof or line availability is missing.');
  }else if(!head?.enabled||!isSelected||root.activationState!=='active'||root.activeVersion!==i.expectedVersion||root.activationEpoch!==i.expectedEpoch)throw held('No exact active configuration to deactivate.');
  const stamp=FieldValue.serverTimestamp();
  const next={schema:1,mode:'visual_graph_v1',scope:s,workflowId:i.workflowId,version:i.expectedVersion,digest:i.expectedDigest,...(pub.runtimeDigest?{runtimeDigest:pub.runtimeDigest}:{}),epoch,enabled,...(enabled?{executionScope:'single_verified_owner',recipientHash:proof!.recipientHash,providerProofDigest:proof!.providerProofDigest,expiresAtMs:proof!.expiresAtMs,activatedBy:uid,enabledAtMs:now}:{disabledAtMs:now,disabledBy:uid}),updatedAt:stamp};
  tx.set(headRef,next);tx.update(ref,{activationEpoch:epoch,activationState:enabled?'active':'off',activeVersion:enabled?i.expectedVersion:null,updatedAt:stamp,updatedBy:uid});
  const result={workflowId:i.workflowId,epoch,storedState:enabled?'configured_active':'off',activeVersion:enabled?i.expectedVersion:null,runtimeEnabled:false};
  tx.create(receipt,{fingerprint,result,createdAt:stamp,actorUid:uid});return {...result,replayed:false};
 });
}
type OwnerTestInput={action:'issueOwnerTest'|'startOwnerTest'|'stopOwnerTest';workflowId:string;requestId:string;expectedEpoch:number;expectedVersion:number;expectedDigest:string;expectedRuntimeDigest?:string;challengeId?:string;confirmed?:true};
function ownerInput(i:OwnerTestInput){
 if(!i||typeof i!=='object'||Array.isArray(i))return false;
 const keys=['action','workflowId','requestId','expectedEpoch','expectedVersion','expectedDigest',...(Object.hasOwn(i,'expectedRuntimeDigest')?['expectedRuntimeDigest']:[]),...(i.action==='startOwnerTest'?['challengeId','confirmed']:i.action==='stopOwnerTest'?['confirmed']:[])];
 return !!i&&['issueOwnerTest','startOwnerTest','stopOwnerTest'].includes(i.action)&&Object.keys(i).length===keys.length&&keys.every(k=>Object.hasOwn(i,k))&&uuid(i.workflowId)&&uuid(i.requestId)&&integer(i.expectedEpoch)&&integer(i.expectedVersion)&&i.expectedVersion>0&&hex(i.expectedDigest)&&(!Object.hasOwn(i,'expectedRuntimeDigest')||hex(i.expectedRuntimeDigest))&&(i.action!=='startOwnerTest'||hex(i.challengeId)&&i.confirmed===true)&&(i.action!=='stopOwnerTest'||i.confirmed===true);
}
async function ownerTestCore(db:Firestore,uid:string,role:string,scope:Scope,i:OwnerTestInput,auth:PrivateOwnerAuthReader,now:number,allow:boolean,allowMedia:boolean){
 if(role!=='super_admin')throw denied();
 if(!ownerInput(i)||!Number.isSafeInteger(now)||now<=0)throw invalid();
 check(uid,role,scope,i.workflowId);
 if(i.action!=='stopOwnerTest'&&!allow)throw held('Owner test release is OFF.');
 const purpose='visual_workflow_pilot' as const;
 const fingerprint=hash(['visual-owner-test-v1',key(scope),uid,i.action,i.workflowId,i.expectedEpoch,i.expectedVersion,i.expectedDigest,i.expectedRuntimeDigest??null,i.challengeId??null]);
 return db.runTransaction(async tx=>{
  const {ref,headRef,root,head,pub,review:manifest,isSelected}=await selected(db,tx,uid,role,scope,i.workflowId);
  const resultRef=ref.collection('receipts').doc(hash([uid,i.requestId])),prior=await tx.get(resultRef);
  if(prior.exists){
   if(prior.get('fingerprint')!==fingerprint)throw held('Request ID already used.');
   if(i.action==='issueOwnerTest')throw held('A verification code was already issued. Wait for expiry if you no longer have the code.');
   return {...prior.get('result'),replayed:true};
  }
  if(pub.capability===VISUAL_CRM_RUNTIME_CAPABILITY)throw held('This is an internal CRM workflow; use its separate Activate or Stop controls.');
  if(root.publicationVersion!==i.expectedVersion||pub.digest!==i.expectedDigest||pub.runtimeDigest!==i.expectedRuntimeDigest||(head?.epoch??0)!==i.expectedEpoch||i.expectedEpoch>=999998)throw held('Exact published configuration or line state changed.');
  if(i.action==='stopOwnerTest'){
   if(!isSelected||head?.enabled!==true||head.executionScope!=='single_verified_owner'||!hex(head.ownerChallengeId)||root.activationState!=='active')throw held('No active owner test to stop.');
   const epoch=i.expectedEpoch+1,stamp=FieldValue.serverTimestamp();
   const cid=head.ownerProof?.conversationId;
   const session=hex(cid)?await tx.get(db.doc('automationVisualWorkflowSessions/'+cid)):null,cur=session?.data();
   if(cur&&cur.workflowId===i.workflowId&&cur.epoch===i.expectedEpoch&&cur.state==='waiting_reply'&&!cur.pendingJobId)tx.update(session!.ref,{state:'held',waiting:null,holdReason:'runtime_inactive',updatedAt:stamp});
   const result={workflowId:i.workflowId,epoch,storedState:'off',ownerTestState:'off',runtimeEnabled:false};
   tx.set(headRef,{schema:1,mode:'visual_graph_v1',scope,workflowId:i.workflowId,version:i.expectedVersion,digest:i.expectedDigest,...(pub.runtimeDigest?{runtimeDigest:pub.runtimeDigest}:{}),epoch,enabled:false,disabledAtMs:now,disabledBy:uid,updatedAt:stamp});
   tx.update(ref,{activationEpoch:epoch,activationState:'off',activeVersion:null,activationOwnerTest:FieldValue.delete(),updatedAt:stamp,updatedBy:uid});
   tx.create(resultRef,{fingerprint,result,createdAt:stamp,actorUid:uid});return {...result,replayed:false};
  }
  if(head?.enabled===true||root.activationState!=='off'||root.activeVersion!==null||root.draftRevision!==root.publishedDraftRevision)throw held('Publish current saved configuration and stop any previous test before starting.');
  if(manifest.productPrice&&!sameProductPricePin(manifest.productPrice,await pinVisualCheckoutProduct(db,manifest.graph,tx)))throw held('Product Master price changed. Reopen publication review.');
  if(pub.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&!visualCheckoutRuntimeAvailable(db))throw held('Verified checkout runtime is OFF.');
  if(pub.capability===VISUAL_ADDRESS_RUNTIME_CAPABILITY&&!visualAddressRuntimeAvailable())throw held('Native address form test runtime is OFF.');
  if([VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(pub.capability)&&!allowMedia)throw held('Video test runtime is OFF.');
  if(i.action==='issueOwnerTest'){
   const previous=(await tx.get(db.doc('whatsappOwnerSignedChallengeSlots/'+hash(['owner-signed-challenge-v1',scope.accountId,scope.phoneNumberId])))).data();
   if(previous?.purpose==='marketing_messages_pilot'&&previous.state==='consumed'){
    if(!hex(previous.challengeId))throw held('Previous owner test needs review.');
    const mm=(await tx.get(db.doc('whatsappMarketingOwnerPilotAttempts/'+hash(['mm-owner-attempt-v1',scope.accountId,scope.phoneNumberId,previous.challengeId])))).data();
    if(!mm||!['accepted','held','rejected','failed'].includes(mm.state))throw held('Previous Marketing Messages owner attempt is pending or unknown. Review it before another test.');
   }
   const issued=await issueOwnerSignedChallenge(db,tx,{scope,actorUid:uid,purpose,now,auth});
   const challengeRef=ref.collection('ownerTestReviews').doc(issued.challengeId);
   // The random challenge code is returned once, never stored as plaintext.
   tx.create(challengeRef,{schema:1,workflowId:i.workflowId,ownerUid:uid,scope,expectedEpoch:i.expectedEpoch,expectedVersion:i.expectedVersion,expectedDigest:i.expectedDigest,...(pub.runtimeDigest?{expectedRuntimeDigest:pub.runtimeDigest}:{}),expiresAtMs:issued.expiresAtMs,createdAt:FieldValue.serverTimestamp()});
   tx.create(resultRef,{fingerprint,challengeId:issued.challengeId,createdAt:FieldValue.serverTimestamp(),actorUid:uid});
   return {...issued,workflowId:i.workflowId,runtimeEnabled:false};
  }
  const challengeRef=ref.collection('ownerTestReviews').doc(i.challengeId!),review=(await tx.get(challengeRef)).data();
  if(!review||review.schema!==1||review.workflowId!==i.workflowId||review.ownerUid!==uid||!same(review.scope,scope)||review.expectedEpoch!==i.expectedEpoch||review.expectedVersion!==i.expectedVersion||review.expectedDigest!==i.expectedDigest||review.expectedRuntimeDigest!==i.expectedRuntimeDigest||review.expiresAtMs<=now||review.usedAtMs!==undefined)throw held('Exact configuration verification expired or changed.');
  const proof:OwnerSignedProof=await consumeOwnerSignedChallenge(db,tx,{scope,actorUid:uid,purpose,now,auth,challengeId:i.challengeId!});
  const epoch=i.expectedEpoch+1,stamp=FieldValue.serverTimestamp();
  const result={workflowId:i.workflowId,epoch,storedState:'configured_active',ownerTestState:'armed',expiresAtMs:proof.expiresAtMs,runtimeEnabled:false};
  tx.set(headRef,{schema:1,mode:'visual_graph_v1',scope,workflowId:i.workflowId,version:i.expectedVersion,digest:i.expectedDigest,...(pub.runtimeDigest?{runtimeDigest:pub.runtimeDigest}:{}),epoch,enabled:true,executionScope:'single_verified_owner',recipientHash:proof.recipientHash,ownerChallengeId:proof.challengeId,ownerProof:proof,providerProofDigest:visualOwnerProofDigest(proof),expiresAtMs:proof.expiresAtMs,activatedBy:uid,enabledAtMs:now,updatedAt:stamp});
  tx.update(ref,{activationEpoch:epoch,activationState:'active',activeVersion:i.expectedVersion,activationOwnerTest:true,updatedAt:stamp,updatedBy:uid});
  tx.update(challengeRef,{usedAtMs:now,updatedAt:stamp});
  tx.create(resultRef,{fingerprint,result,createdAt:stamp,actorUid:uid});return {...result,replayed:false};
 });
}
export function manageVisualOwnerTest(db:Firestore,uid:string,role:string,scope:Scope,input:OwnerTestInput,auth:PrivateOwnerAuthReader){
 return ownerTestCore(db,uid,role,scope,input,auth,Date.now(),releaseAvailable(),releaseAvailable());
}
export function visualRuntimeControlEmulatorHarness(db:Firestore){
 const project=process.env.GCLOUD_PROJECT,config=project==='demo-visual-runtime-control'?{name:'visual-runtime-control-test',host:'127.0.0.1:18566'}:project==='demo-visual-signed-planner'?{name:'visual-signed-test',host:'127.0.0.1:18565'}:null,app=config&&getApps().find(a=>a.name===config.name&&a.options.projectId===project);
 if(!config||!app||getFirestore(app)!==db||process.env.FIRESTORE_EMULATOR_HOST!==config.host)throw held('Isolated runtime-control emulator only.');
 return {ownerTest:(uid:string,role:string,s:Scope,i:OwnerTestInput,now:number,auth:PrivateOwnerAuthReader)=>ownerTestCore(db,uid,role,s,i,auth,now,true,true),transition:(uid:string,role:string,s:Scope,i:Transition,now:number,proof?:SyntheticProof)=>transitionCore(db,uid,role,s,i,now,proof)};
}
