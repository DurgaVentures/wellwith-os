/** Exact internal CRM visual capability. Reuses the existing signed webhook,
 * linear outbox and worker; this path cannot construct a provider message. */
import {createHash} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readVisualCrmPlan,VISUAL_CRM_RUNTIME_CAPABILITY} from './visualCrmCapability.js';
import {readAutomationControl,automationEventAllowed,automationRevisionAllowed} from './conversationAutomationControl.js';
import {executeVisualCrmNodesInTransaction} from './visualCrmLeadAdapter.js';
import {validSignature} from './whatsappWebhookSignature.js';
import {VISUAL_CRM_INTERNAL_RUNTIME_ENABLED} from './visualCrmRelease.js';
type Scope={accountId:string;phoneNumberId:string};
type Row=Record<string,any>;
const sha=(x:string)=>createHash('sha256').update(x).digest('hex'),hash=(v:unknown)=>sha(JSON.stringify(v));
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<999999;
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const scopeOk=(v:Scope)=>v?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(v.phoneNumberId);
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const key=(s:Scope)=>hash(['automation-authoring-v1',s.accountId,s.phoneNumberId]);
const headPath=(s:Scope)=>'automationWorkflowRuntime/'+key(s);
const convPath=(c:string)=>'whatsappConversations/'+c;
const jobPath=(j:string)=>'whatsappLinearWorkflowOutbox/'+j,claimPath=(m:string)=>'automationVisualWorkflowClaims/'+m;
const runPath=(w:string,r:string)=>'automationWorkflows/'+w+'/runs/'+r;
const stops=(c:string)=>['automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops','whatsappOrderServiceStops','whatsappPrivateGraphPilotStops'].map(p=>p+'/'+c);
const stopText=(v:unknown)=>typeof v==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '));
const types=new Set(['text','image','video','audio','document','sticker','location','contacts']);
const stamp=()=>FieldValue.serverTimestamp(),DAY=86400000,FRESH=300000;
const denied=()=>new HttpsError('permission-denied','Active Super Admin required.');
const held=(message:string)=>new HttpsError('failed-precondition',message);
function exactPublished(root:Row|undefined,p:Row|undefined,scope:Scope,version:number,digest:string){
 if(!root||!same(root.scope,scope)||root.scopeKey!==key(scope)||root.archived===true||root.deletionLocked===true||root.publicationVersion!==version||root.publishedDigest!==digest||root.publishedRuntimeDigest!==undefined||root.publishedDraftRevision!==root.draftRevision||!p||p.kind!=='published_review'||p.schemaVersion!==1||p.scopeKey!==key(scope)||p.publicationVersion!==version||p.sourceDraftRevision!==root.publishedDraftRevision||p.digest!==digest||p.capability!==VISUAL_CRM_RUNTIME_CAPABILITY||p.executionEnabled!==false||p.publicationEnabled!==false||p.runtimeDigest!==undefined||p.videoAssets!==undefined||hash(p.graph)!==digest)return null;
 return readVisualCrmPlan(p.graph);
}
async function legacyOff(db:Firestore,tx:Transaction){
 const [crm,ctwa]=await Promise.all([tx.get(db.doc('whatsappWorkflowRuntime/crmLead')),tx.get(db.doc('whatsappWorkflowRuntime/adInquiryEvidence'))]);
 return crm.exists&&crm.get('enabled')===false&&ctwa.get('enabled')===false&&ctwa.get('prepaidEnabled')===false;
}
type Command={action:'activateCrmWorkflow'|'stopCrmWorkflow';workflowId:string;requestId:string;expectedVersion:number;expectedDigest:string;expectedEpoch:number;confirmed:true};
async function control(db:Firestore,actor:string,role:string,scope:Scope,i:Command,now:number,allow:boolean){
 if(role!=='super_admin'||!uid(actor))throw denied();
 const exact=['action','workflowId','requestId','expectedVersion','expectedDigest','expectedEpoch','confirmed'];
 if(!scopeOk(scope)||!i||Object.keys(i).length!==exact.length||!exact.every(k=>Object.hasOwn(i,k))||!['activateCrmWorkflow','stopCrmWorkflow'].includes(i.action)||!uuid(i.workflowId)||!uuid(i.requestId)||!epoch(i.expectedEpoch)||!pos(i.expectedVersion)||!hex(i.expectedDigest)||i.confirmed!==true||!pos(now))throw new HttpsError('invalid-argument','Exact internal CRM workflow review required.');
 if(i.action==='activateCrmWorkflow'&&!allow)throw held('Internal CRM visual release is OFF.');
 const ref=db.doc('automationWorkflows/'+i.workflowId),head=db.doc(headPath(scope)),receipt=ref.collection('receipts').doc(hash([actor,i.requestId]));
 const fingerprint=hash(['visual-crm-control-v1',actor,scope.accountId,scope.phoneNumberId,i.action,i.workflowId,i.expectedVersion,i.expectedDigest,i.expectedEpoch]);
 return db.runTransaction(async tx=>{
  const [u,r,h,p,prior]=await Promise.all([tx.get(db.doc('users/'+actor)),tx.get(ref),tx.get(head),tx.get(ref.collection('versions').doc('published-'+i.expectedVersion)),tx.get(receipt)]),root=r.data(),old=h.data();
  if(u.get('status')!=='active'||u.get('role')!=='super_admin')throw denied();
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw held('Request ID already used.');return {...prior.get('result'),replayed:true};}
  if(!exactPublished(root,p.data(),scope,i.expectedVersion,i.expectedDigest)||(old?.epoch??0)!==i.expectedEpoch||i.expectedEpoch>=999998)throw held('Published CRM configuration or line changed; review again.');
  if(old&&(!same(old.scope,scope)||old.schema!==1||old.mode!=='visual_graph_v1'||typeof old.enabled!=='boolean'))throw held('Line runtime state needs review.');
  const enabled=i.action==='activateCrmWorkflow';
  if(enabled){
   if(old?.enabled===true||root!.activationState!=='off'||root!.activeVersion!==null||!await legacyOff(db,tx))throw held('Stop conflicting CRM, ordering or visual runtime first.');
   const slot=(await tx.get(db.doc('whatsappOwnerSignedChallengeSlots/'+hash(['owner-signed-challenge-v1',scope.accountId,scope.phoneNumberId])))).data();
   if(slot&&(!pos(slot.expiresAtMs)||slot.expiresAtMs>now))throw held('An owner verification/test is still pending.');
  }else if(!old||old.enabled!==true||old.executionScope!=='crm_internal_only'||old.workflowId!==i.workflowId||old.version!==i.expectedVersion||old.digest!==i.expectedDigest||root!.activationState!=='active'||root!.activeVersion!==i.expectedVersion||root!.activationEpoch!==i.expectedEpoch)throw held('No exact active CRM-only workflow.');
  const nextEpoch=i.expectedEpoch+1;
  tx.set(head,{schema:1,mode:'visual_graph_v1',scope,workflowId:i.workflowId,version:i.expectedVersion,digest:i.expectedDigest,epoch:nextEpoch,enabled,executionScope:'crm_internal_only',...(enabled?{activatedBy:actor,enabledAtMs:now}:{disabledBy:actor,disabledAtMs:now}),updatedAt:stamp()});
  tx.update(ref,{activationEpoch:nextEpoch,activationState:enabled?'active':'off',activeVersion:enabled?i.expectedVersion:null,updatedAt:stamp(),updatedBy:actor});
  const result={workflowId:i.workflowId,epoch:nextEpoch,crmExecutionEnabled:enabled,runtimeEnabled:false,storedState:enabled?'configured_active':'off'};
  tx.create(receipt,{fingerprint,result,createdAt:stamp(),actorUid:actor});return {...result,replayed:false};
 });
}
export const manageVisualCrmRuntime=(db:Firestore,actor:string,role:string,s:Scope,i:Command)=>control(db,actor,role,s,i,Date.now(),VISUAL_CRM_INTERNAL_RUNTIME_ENABLED);
async function active(db:Firestore,tx:Transaction,scope:Scope,now:number){
 if(!scopeOk(scope)||!pos(now))return null;
 const h=(await tx.get(db.doc(headPath(scope)))).data();
 if(!h||h.schema!==1||h.mode!=='visual_graph_v1'||h.executionScope!=='crm_internal_only'||h.enabled!==true||!same(h.scope,scope)||!uuid(h.workflowId)||!pos(h.version)||!pos(h.epoch)||!hex(h.digest)||!uid(h.activatedBy)||!pos(h.enabledAtMs)||h.enabledAtMs>now)return null;
 const ref=db.doc('automationWorkflows/'+h.workflowId);
 const [r,p,u,off]=await Promise.all([tx.get(ref),tx.get(ref.collection('versions').doc('published-'+h.version)),tx.get(db.doc('users/'+h.activatedBy)),legacyOff(db,tx)]),root=r.data(),plan=exactPublished(root,p.data(),scope,h.version,h.digest);
 if(!plan||!off||u.get('status')!=='active'||u.get('role')!=='super_admin'||root?.activationState!=='active'||root.activeVersion!==h.version||root.activationEpoch!==h.epoch)return null;
 return {head:h,plan};
}
type Ingress={scope:Scope;accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:Row;claimedByOther:boolean;now:number};
type CrmPlan={claimId:string;writes:Array<{path:string;data:Row}>};
const jobIdentity=(h:Row,scope:Scope,m:string)=>hash(['visual-crm-job-v1',key(scope),h.workflowId,h.version,h.epoch,m]);
async function inspect(db:Firestore,tx:Transaction,i:Ingress):Promise<CrmPlan|null>{
 const {scope,waId,wamid:w,conversationId:cid,messageId:mid,message,now}=i;
 if(!scopeOk(scope)||i.accountId!==scope.accountId||i.phoneNumberId!==scope.phoneNumberId||!wa(waId)||!wamid(w)||mid!==sha(scope.phoneNumberId+':'+w)||cid!==sha(scope.phoneNumberId+':'+waId)||message?.from!==waId||message.id!==w||!types.has(message.type)||i.claimedByOther||typeof message.timestamp!=='string'||!/^\d{10}$/.test(message.timestamp)||!pos(now))return null;
 const at=Number(message.timestamp)*1000;if(at>now||now-at>FRESH)return null;
 const current=await active(db,tx,scope,now);if(!current||at<=current.head.enabledAtMs)return null;
 const h=current.head,plan=current.plan,id=jobIdentity(h,scope,mid),runId=hash(['visual-crm-run-v1',id]);
 const [control,prior,job,...stopRows]=await Promise.all([readAutomationControl(db,tx,cid),tx.get(db.doc(claimPath(mid))),tx.get(db.doc(jobPath(id))),...stops(cid).map(p=>tx.get(db.doc(p)))]);
 if(!automationEventAllowed(control,at)||prior.exists||job.exists)return null;
 if(message.type==='text'&&stopText(message.text?.body)){
  if(stopRows[0].exists)return null;
  return {claimId:mid,writes:[{path:stops(cid)[0],data:{schema:1,scope,conversationId:cid,messageId:mid,stop:true,createdAt:stamp()}},{path:claimPath(mid),data:{schema:2,mode:'visual_graph_v1',internalCapability:VISUAL_CRM_RUNTIME_CAPABILITY,scope,conversationId:cid,messageId:mid,waIdHash:sha(waId),eventAtMs:at,source:'signed_whatsapp_webhook',state:'stop',createdAt:stamp()}}]};
 }
 if(stopRows.some(x=>x.exists))return null;
 const common={schema:2,mode:'visual_graph_v1',internalCapability:VISUAL_CRM_RUNTIME_CAPABILITY,scope,workflowId:h.workflowId,version:h.version,epoch:h.epoch,digest:h.digest,runId,jobId:id,messageId:mid,conversationId:cid,waIdHash:sha(waId),eventAtMs:at,controlRevision:control.revision,state:'queued'};
 return {claimId:mid,writes:[{path:claimPath(mid),data:{...common,source:'signed_whatsapp_webhook',createdAt:stamp()}},{path:jobPath(id),data:{...common,waId,actorUid:h.activatedBy,assignNodeId:plan.assignNodeId,followUpNodeId:plan.followUpNodeId,followUpMinutes:60,createdAt:stamp()}},{path:runPath(h.workflowId,runId),data:{schema:1,scopeKey:key(scope),workflowId:h.workflowId,version:h.version,epoch:h.epoch,nodeId:plan.assignNodeId,state:'queued',reason:null,events:1,attempts:0,accepted:0,createdAt:stamp(),updatedAt:stamp()}}]};
}
export async function inspectSignedVisualCrmInbound(db:Firestore,tx:Transaction,i:Ingress){if(!VISUAL_CRM_INTERNAL_RUNTIME_ENABLED)return null;return inspect(db,tx,i);}
export function writeSignedVisualCrmInbound(db:Firestore,tx:Transaction,p:CrmPlan){for(const w of p.writes)tx.create(db.doc(w.path),w.data);}
async function execute(db:Firestore,id:string,scope:Scope,now:number){
 if(!hex(id)||!scopeOk(scope)||!pos(now))return false;
 const ref=db.doc(jobPath(id));
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!=='visual_graph_v1'||j.internalCapability!==VISUAL_CRM_RUNTIME_CAPABILITY||j.state!=='queued'||!same(j.scope,scope)||j.jobId!==id||!wa(j.waId)||!hex(j.messageId)||!hex(j.conversationId)||!uuid(j.workflowId)||!hex(j.runId)||!pos(j.version)||!pos(j.epoch)||j.conversationId!==sha(scope.phoneNumberId+':'+j.waId))return false;
  const [current,control,claim,conv,msg,run,...stopRows]=await Promise.all([active(db,tx,scope,now),readAutomationControl(db,tx,j.conversationId),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(convPath(j.conversationId))),tx.get(db.doc(convPath(j.conversationId)+'/messages/'+j.messageId)),tx.get(db.doc(runPath(j.workflowId,j.runId))),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]);
  const q=claim.data(),c=conv.data(),m=msg.data(),h=current?.head,p=current?.plan;
  if(!run.exists||run.get('schema')!==1||run.get('scopeKey')!==key(scope)||run.get('workflowId')!==j.workflowId||run.get('version')!==j.version||run.get('epoch')!==j.epoch||run.get('state')!=='queued')return false;
  const allowed=!!h&&!!p&&h.workflowId===j.workflowId&&h.version===j.version&&h.epoch===j.epoch&&h.digest===j.digest&&h.activatedBy===j.actorUid&&jobIdentity(h,scope,j.messageId)===id&&j.runId===hash(['visual-crm-run-v1',id])&&p.assignNodeId===j.assignNodeId&&p.followUpNodeId===j.followUpNodeId&&j.followUpMinutes===60&&pos(j.eventAtMs)&&now>=j.eventAtMs&&now-j.eventAtMs<DAY&&j.eventAtMs>h.enabledAtMs&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(r=>r.exists)&&q?.schema===2&&q.mode==='visual_graph_v1'&&q.internalCapability===VISUAL_CRM_RUNTIME_CAPABILITY&&q.source==='signed_whatsapp_webhook'&&q.state==='queued'&&same(q.scope,scope)&&q.workflowId===j.workflowId&&q.version===j.version&&q.epoch===j.epoch&&q.digest===j.digest&&q.runId===j.runId&&q.jobId===id&&q.messageId===j.messageId&&q.conversationId===j.conversationId&&q.waIdHash===sha(j.waId)&&q.eventAtMs===j.eventAtMs&&q.controlRevision===j.controlRevision&&m?.direction==='inbound'&&m.visualCrmEvidenceId===j.messageId&&m.visualWorkflowClaimId===j.messageId&&!m.automationSuppressed&&m.waId===j.waId&&m.phoneNumberId===scope.phoneNumberId&&wamid(m.wamid)&&sha(scope.phoneNumberId+':'+m.wamid)===j.messageId&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===j.eventAtMs&&types.has(m.type)&&!(m.type==='text'&&stopText(m.content?.text))&&['adInquiryEvidenceId','orderServiceConsentEvidenceId','ownerSignedChallengeId','ownerPaymentPilotEvidenceId','privateGraphPilotEvidenceId','privateGraphPilotHeldEvidenceId','linearWorkflowEvidenceId','visualOwnerPilotEvidenceId'].every(k=>m[k]===undefined)&&c?.waId===j.waId&&c.phoneNumberId===scope.phoneNumberId&&c.lastInboundAt instanceof Timestamp&&c.lastInboundAt.toMillis()>=j.eventAtMs;
  const finish=(state:'held'|'ended',result:string)=>{tx.update(ref,{state:state==='ended'?'completed':'held',result,updatedAt:stamp()});if(claim.exists)tx.update(claim.ref,{state,result,updatedAt:stamp()});tx.update(db.doc(runPath(j.workflowId,j.runId)),{state,reason:state==='held'?'crm_internal_held':null,internalOutcome:result,nodeId:state==='ended'&&p?p.endNodeId:j.assignNodeId,updatedAt:stamp()});};
  if(!allowed){finish('held','signed_context_changed');return false;}
  const result=await executeVisualCrmNodesInTransaction(db,tx,{workflowId:j.workflowId,version:j.version,epoch:j.epoch,runId:j.runId,assignNodeId:j.assignNodeId,followUpNodeId:j.followUpNodeId,conversationId:j.conversationId,messageId:j.messageId,waId:j.waId,phoneNumberId:scope.phoneNumberId,actorUid:j.actorUid,eventAtMs:j.eventAtMs,followUpMinutes:60});
  const outcome=String(result.result),known=['created_assigned','created_unassigned','existing_lead','already_processed','processed','ignored','unsupported_mobile','identity_review_required','sequence_review_required'].includes(outcome)?outcome:'ignored';const completed=['created_assigned','created_unassigned','existing_lead','already_processed','processed'].includes(known);finish(completed?'ended':'held',known);return completed;
 });
}
export async function dispatchVisualCrmInternal(db:Firestore,id:string,scope:Scope){if(!VISUAL_CRM_INTERNAL_RUNTIME_ENABLED)return false;return execute(db,id,scope,Date.now());}
/** Isolated emulator only, no production dependency injection. */
export function visualCrmRuntimeEmulatorHarness(db:Firestore){
 const project='demo-visual-crm-internal',app=getApps().find(x=>x.name==='visual-crm-internal-test'&&x.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18595')throw held('Isolated CRM runtime emulator only.');
 return {control:(actor:string,role:string,s:Scope,i:Command,now:number)=>control(db,actor,role,s,i,now,true),inspectSigned:async(tx:Transaction,raw:Buffer,signature:string,secret:string,scope:Scope,claimedByOther:boolean,now:number)=>{
  if(!validSignature(raw,signature,secret))return null;let p:Row;try{p=JSON.parse(raw.toString('utf8'));}catch{return null;}
  const e=p?.entry?.[0],c=e?.changes?.[0],v=c?.value,m=v?.messages?.[0];if(p?.object!=='whatsapp_business_account'||p.entry?.length!==1||e.changes?.length!==1||c.field!=='messages'||v.messaging_product!=='whatsapp'||v.messages?.length!==1||!m)return null;
  return inspect(db,tx,{scope,accountId:e.id,phoneNumberId:v.metadata?.phone_number_id,waId:m.from,wamid:m.id,conversationId:sha(scope.phoneNumberId+':'+m.from),messageId:sha(scope.phoneNumberId+':'+m.id),message:m,claimedByOther,now});
 },execute:(id:string,s:Scope,now:number)=>execute(db,id,s,now)};
}
