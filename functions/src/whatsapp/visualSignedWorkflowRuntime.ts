/** Visual signed planning / reservation foundation. Real provider routing is
 * not included. Production compile switch stays hard OFF. The only queue
 * and acceptance store reused are the existing linear runtime collections. */
import {createHash} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {readAutomationControl,automationEventAllowed,automationRevisionAllowed} from './conversationAutomationControl.js';
import {reviewVisualRuntime,VISUAL_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {VISUAL_ADAPTER_MODE,buildVisualServicePayload,resolveVisualReply,visualJobId,type Identity,type SignedIngress,type WaitIdentity} from './visualSignedReplyAdapter.js';
import {matchVisualText,planVisualSegment} from './visualSignedSegmentPlan.js';
import {validSignature} from './whatsappWebhookSignature.js';

export const VISUAL_SIGNED_PLANNING_ENABLED=false;
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Input=SignedIngress&{conversation:Row|undefined;claimedByOther:boolean};
type Plan={claimId:string;writes:Array<{path:string;data:Row;create:boolean}>};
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
const jobPath=(j:string)=>'whatsappLinearWorkflowOutbox/'+j,bindingPath=(line:string,w:string)=>'whatsappLinearWorkflowAccepted/'+hash(line+':'+w);
const conversationPath=(c:string)=>'whatsappConversations/'+c;
const stops=(c:string)=>['automationVisualWorkflowStops/','whatsappLinearWorkflowStops/','whatsappAdStops/','whatsappInvoiceStops/'].map(p=>p+c);
const stamp=()=>FieldValue.serverTimestamp(),DAY=86400000,FRESH=300000;
const stopText=(t:unknown)=>typeof t==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(t.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '));
function checkIngress(i:Input){
 return scopeOk(i.scope)&&i.accountId===i.scope.accountId&&i.phoneNumberId===i.scope.phoneNumberId&&wa(i.waId)&&wamid(i.wamid)&&i.messageId===hash(i.phoneNumberId+':'+i.wamid)&&i.conversationId===hash(i.phoneNumberId+':'+i.waId)&&i.message?.from===i.waId&&i.message.id===i.wamid&&typeof i.message.timestamp==='string'&&/^\d{10}$/.test(i.message.timestamp)&&pos(i.now)&&Number(i.message.timestamp)*1000<=i.now&&i.now-Number(i.message.timestamp)*1000<=FRESH;
}
/** No settings writer is implemented. The only way to exercise an active head
 * in this change is the restricted, emulator-only test harness below. */
async function activeGraph(db:Firestore,tx:Transaction,scope:Scope,now:number){
 const h=(await tx.get(db.doc('automationWorkflowRuntime/'+scopeKey(scope)))).data();
 if(!h||h.schema!==1||h.mode!==VISUAL_ADAPTER_MODE||h.enabled!==true||!same(h.scope,scope)||!uuid(h.workflowId)||!pos(h.version)||!pos(h.epoch)||!hex(h.digest)||!pos(h.enabledAtMs)||h.enabledAtMs>now)return null;
 const ref=db.doc('automationWorkflows/'+h.workflowId),[r,p]=await Promise.all([tx.get(ref),tx.get(ref.collection('versions').doc('published-'+h.version))]);
 const root=r.data(),v=p.data();
 if(!root||root.scopeKey!==scopeKey(scope)||!same(root.scope,scope)||root.archived===true||root.deletionLocked===true||root.activationState!=='active'||root.activeVersion!==h.version||root.activationEpoch!==h.epoch||root.publicationVersion!==h.version||root.publishedDigest!==h.digest||!v||v.schemaVersion!==1||v.kind!=='published_review'||v.scopeKey!==scopeKey(scope)||v.publicationVersion!==h.version||v.sourceDraftRevision!==root.publishedDraftRevision||v.digest!==h.digest||v.capability!==VISUAL_RUNTIME_CAPABILITY||v.executionEnabled!==false||v.publicationEnabled!==false||!uid(v.createdBy))return null;
 const actor=(await tx.get(db.doc('users/'+v.createdBy))).data();if(actor?.status!=='active'||!['owner','super_admin'].includes(actor.role))return null;
 const reviewed=reviewVisualRuntime(v.graph);if(!reviewed.graph||reviewed.issues.length||digest(reviewed.graph)!==h.digest)return null;
 return {head:h,graph:reviewed.graph,scopeKey:scopeKey(scope)};
}
const identity=(h:Row,i:Input,runId:string,nodeId:string):Identity=>({scope:i.scope,workflowId:h.workflowId,version:h.version,epoch:h.epoch,runId,nodeId,conversationId:i.conversationId,waIdHash:hash(i.waId)});
const sameSession=(c:Row,h:Row,i:Input)=>same(c.scope,i.scope)&&c.workflowId===h.workflowId&&c.version===h.version&&c.epoch===h.epoch&&c.conversationId===i.conversationId&&c.waIdHash===hash(i.waId)&&hex(c.runId)&&pos(c.startedAtMs)&&pos(c.expiresAtMs)&&c.expiresAtMs<=c.startedAtMs+DAY&&pos(c.lastInboundAtMs)&&hex(c.lastInboundId);
async function inspectCore(db:Firestore,tx:Transaction,i:Input):Promise<Plan|null>{
 if(!checkIngress(i))return null;
 const at=Number(i.message.timestamp)*1000,cid=i.conversationId;
 const [prior,session,...stopRows]=await Promise.all([tx.get(db.doc(claimPath(i.messageId))),tx.get(db.doc(sessionPath(cid))),...stops(cid).map(p=>tx.get(db.doc(p)))]);
 if(prior.exists)return null;
 const current=await activeGraph(db,tx,i.scope,i.now);if(!current)return null;
 const h=current.head,c=session.data(),writes:Plan['writes']=[],add=(path:string,data:Row,create=true)=>writes.push({path,data,create});
 const baseEvidence={schema:2,mode:VISUAL_ADAPTER_MODE,source:'signed_whatsapp_webhook',scope:i.scope,conversationId:cid,waIdHash:hash(i.waId),messageId:i.messageId,eventAtMs:at,createdAt:stamp()};
 if(i.message.type==='text'&&stopText((i.message as Row).text?.body)){
  if(!stopRows[0].exists)add(stops(cid)[0],{...baseEvidence,stop:true});
  if(c&&sameSession(c,h,i))add(sessionPath(cid),{...c,state:'held',holdReason:'signed_stop',waiting:null,updatedAt:stamp()},false);
  add(claimPath(i.messageId),{...baseEvidence,state:'stop'});return {claimId:i.messageId,writes};
 }
 const control=await readAutomationControl(db,tx,cid);
 if(i.claimedByOther||i.conversation?.ctwaTracked||stopRows.some(r=>r.exists)||!automationEventAllowed(control,at)||at<=h.enabledAtMs||i.message.context!==undefined&&i.message.context===null)return null;
 const priorAt=i.conversation?.lastInboundAt;
 if(i.conversation&&(!(priorAt instanceof Timestamp)||priorAt.toMillis()>=at))return null;
 let entry:{mode:'initial'}|{mode:'reply';nodeId:string;sourceHandle:string}={mode:'initial'},startedAtMs=at,expiresAtMs=at+DAY,hops=0,runId=digest([VISUAL_ADAPTER_MODE,cid,h.version,h.epoch,i.messageId]);
 if(c){
  if(!sameSession(c,h,i)||at<=c.lastInboundAtMs||c.state==='awaiting_send'||c.state==='held'||c.state==='send_unknown')return null;
  if(c.state==='waiting_reply'){
   if(c.controlRevision!==control.revision||!automationEventAllowed(control,at,c.waiting?.acceptedAtMs)||!c.waiting||!wamid(c.waiting.outboundWamid))return null;
   const [b,m]=await Promise.all([tx.get(db.doc(bindingPath(i.phoneNumberId,c.waiting.outboundWamid))),tx.get(db.doc(conversationPath(cid)+'/messages/'+hash(i.phoneNumberId+':'+c.waiting.outboundWamid)))]);
   const binding=b.data(),out=m.data();
   if(!binding||binding.schema!==2||binding.mode!==VISUAL_ADAPTER_MODE||!out||out.direction!=='outbound'||out.wamid!==c.waiting.outboundWamid||out.waId!==i.waId||out.phoneNumberId!==i.phoneNumberId||out.visualWorkflowJobId!==c.waiting.jobId||!['sent','delivered','read'].includes(out.status))return null;
   const chosen=resolveVisualReply(i,c as any,binding as any,identity(h,i,c.runId,c.nodeId));if(!chosen)return null;
   entry={mode:'reply',nodeId:c.nodeId,sourceHandle:chosen.sourceHandle};startedAtMs=c.startedAtMs;expiresAtMs=c.expiresAtMs;hops=c.hops;runId=c.runId;
  }else if(c.state!=='ended')return null;
 }
 if(entry.mode==='initial'&&(i.message.type!=='text'||i.message.context!==undefined||(i.message as Row).referral!==undefined||!matchVisualText(current.graph,(i.message as Row).text?.body)))return null;
 const step=planVisualSegment(current.graph,entry,{windowOpen:true,sessionHops:hops,startedAtMs,expiresAtMs,now:i.now});if(!step)return null;
 const ordinal=hops+step.hops,ident=identity(h,i,runId,step.outbound?.nodeId??current.graph.nodes.find(n=>n.type==='trigger')!.id);
 const cursor={...ident,schema:2,mode:VISUAL_ADAPTER_MODE,digest:h.digest,controlRevision:control.revision,lastInboundId:i.messageId,lastInboundAtMs:at,startedAtMs,expiresAtMs,hops:ordinal,waiting:null,updatedAt:stamp()};
 if(!step.outbound){add(sessionPath(cid),{...cursor,state:'ended',terminal:step.terminal},false);add(claimPath(i.messageId),{...baseEvidence,state:'terminal',runId,entry,terminal:step.terminal});return {claimId:i.messageId,writes};}
 const id=visualJobId(ident,i.messageId,ordinal),old=await tx.get(db.doc(jobPath(id)));if(old.exists)return null;
 const built=buildVisualServicePayload(i.waId,step.outbound.body,step.outbound.buttons);
 const payloadDigest=digest([built.payload,built.choices,step]);
 add(jobPath(id),{...ident,schema:2,mode:VISUAL_ADAPTER_MODE,state:'queued',digest:h.digest,jobId:id,waId:i.waId,messageId:i.messageId,eventAtMs:at,entry,ordinal,baseHops:hops,startedAtMs,expiresAtMs,controlRevision:control.revision,step,payload:built.payload,choices:built.choices,payloadDigest,createdAt:stamp()});
 add(sessionPath(cid),{...cursor,state:'awaiting_send',pendingJobId:id},false);
 const sourceEvidence=entry.mode==='initial'?{kind:'text',textDigest:hash(String((i.message as Row).text?.body))}:{kind:'button',contextWamid:i.message.context?.id,nonceHash:hash(String(i.message.interactive?.button_reply?.id))};
 add(claimPath(i.messageId),{...baseEvidence,state:'queued',jobId:id,runId,entry,payloadDigest,sourceEvidence});
 return {claimId:i.messageId,writes};
}
export async function inspectSignedVisualInbound(db:Firestore,tx:Transaction,i:Input){
 if(!VISUAL_SIGNED_PLANNING_ENABLED)return null;
 return inspectCore(db,tx,i);
}
export function writeSignedVisualInbound(db:Firestore,tx:Transaction,p:Plan){for(const w of p.writes){if(w.create)tx.create(db.doc(w.path),w.data);else tx.set(db.doc(w.path),w.data);}}
/** Reservation/acceptance logic for synthetic emulator only. Future real
 * dispatcher must reuse this transaction and perform final send-time guard. */
async function reserveCore(db:Firestore,id:string,scope:Scope,now:number){
 if(!hex(id)||!scopeOk(scope)||!pos(now))return null;
 const ref=db.doc(jobPath(id));
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='queued'||!same(j.scope,scope)||j.jobId!==id||!wa(j.waId)||!hex(j.messageId)||!hex(j.conversationId)||j.conversationId!==hash(scope.phoneNumberId+':'+j.waId)||!hex(j.payloadDigest))return null;
  const current=await activeGraph(db,tx,scope,now),[sess,claim,conv,msg,...stopRows]=await Promise.all([tx.get(db.doc(sessionPath(j.conversationId))),tx.get(db.doc(claimPath(j.messageId))),tx.get(db.doc(conversationPath(j.conversationId))),tx.get(db.doc(conversationPath(j.conversationId)+'/messages/'+j.messageId)),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]);
  const c=sess.data(),q=claim.data(),cd=conv.data(),m=msg.data(),control=await readAutomationControl(db,tx,j.conversationId);
  const step=current&&planVisualSegment(current.graph,j.entry,{windowOpen:now-j.eventAtMs<DAY,sessionHops:j.baseHops,startedAtMs:j.startedAtMs,expiresAtMs:j.expiresAtMs,now});
  let good=!!current&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&
    now>=j.eventAtMs&&now-j.eventAtMs<DAY&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists)&&
    !!c&&c.state==='awaiting_send'&&c.pendingJobId===id&&c.runId===j.runId&&c.lastInboundId===j.messageId&&c.hops===j.ordinal&&c.controlRevision===j.controlRevision&&
    q?.source==='signed_whatsapp_webhook'&&q.mode===VISUAL_ADAPTER_MODE&&q.state==='queued'&&q.jobId===id&&q.runId===j.runId&&q.messageId===j.messageId&&q.conversationId===j.conversationId&&digest(q.entry)===digest(j.entry)&&q.payloadDigest===j.payloadDigest&&q.eventAtMs===j.eventAtMs&&q.waIdHash===hash(j.waId)&&same(q.scope,scope)&&
    m?.visualWorkflowClaimId===j.messageId&&m.direction==='inbound'&&m.waId===j.waId&&m.phoneNumberId===scope.phoneNumberId&&wamid(m.wamid)&&hash(scope.phoneNumberId+':'+m.wamid)===j.messageId&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===j.eventAtMs&&!m.adInquiryEvidenceId&&!m.ownerPaymentPilotEvidenceId&&!m.privateGraphPilotEvidenceId&&
    cd?.waId===j.waId&&cd.phoneNumberId===scope.phoneNumberId&&!cd.ctwaTracked&&cd.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&
    !!step?.outbound&&digest(step)===digest(j.step)&&step.hops+j.baseHops===j.ordinal&&digest([j.payload,j.choices,j.step])===j.payloadDigest;
  if(good&&j.entry.mode==='initial')good=q?.sourceEvidence?.kind==='text'&&m?.type==='text'&&typeof m.content?.text==='string'&&hash(m.content.text)===q.sourceEvidence.textDigest&&matchVisualText(current!.graph,m.content.text);
  if(good&&j.entry.mode==='reply'){
   const proof=q?.sourceEvidence;
   if(proof?.kind!=='button'||!wamid(proof.contextWamid)||!hex(proof.nonceHash)||m?.type!=='interactive'||typeof m.content?.replyId!=='string'||hash(m.content.replyId)!==proof.nonceHash)good=false;
   else{const prior=(await tx.get(db.doc(bindingPath(scope.phoneNumberId,proof.contextWamid)))).data();good=!!prior&&prior.schema===2&&prior.mode===VISUAL_ADAPTER_MODE&&same(prior.scope,scope)&&prior.runId===j.runId&&prior.workflowId===j.workflowId&&prior.version===j.version&&prior.epoch===j.epoch&&prior.nodeId===j.entry.nodeId&&prior.conversationId===j.conversationId&&prior.waIdHash===hash(j.waId)&&Array.isArray(prior.choices)&&prior.choices.some((x:Row)=>x.nonceHash===proof.nonceHash&&'button:'+x.choiceId===j.entry.sourceHandle);}
  }
  if(good)try{good=visualJobId(j as Identity,j.messageId,j.ordinal)===id;const p=j.payload;if(step!.outbound!.action==='text'){good=good&&digest(buildVisualServicePayload(j.waId,step!.outbound!.body).payload)===digest(p)&&Array.isArray(j.choices)&&j.choices.length===0;}else{const nonce=Array.isArray(p?.interactive?.action?.buttons)?p.interactive.action.buttons.map((b:Row)=>typeof b.reply?.id==='string'?b.reply.id.slice(4):''):[];let index=0;const built=buildVisualServicePayload(j.waId,step!.outbound!.body,step!.outbound!.buttons,()=>nonce[index++]);good=good&&digest(built.payload)===digest(p)&&digest(built.choices)===digest(j.choices);}}catch{good=false;}
  if(!good){tx.update(ref,{state:'held',holdReason:'signed_context_changed',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(db.doc(sessionPath(j.conversationId)),{state:'held',holdReason:'signed_context_changed',updatedAt:stamp()});return null;}
  tx.update(ref,{state:'send_reserved',reservedAtMs:now,updatedAt:stamp()});return {jobId:id,payload:j.payload,conversationId:j.conversationId,controlRevision:j.controlRevision,eventAtMs:j.eventAtMs};
 });
}
async function finishCore(db:Firestore,id:string,scope:Scope,outbound:unknown,now:number){
 if(!hex(id)||!scopeOk(scope)||!pos(now))return false;
 const ref=db.doc(jobPath(id));return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='send_reserved'||j.providerAttemptStarted!==true||!same(j.scope,scope)||!pos(j.reservedAtMs)||now<j.reservedAtMs)return false;
  const sr=db.doc(sessionPath(j.conversationId)),c=(await tx.get(sr)).data();
  if(!wamid(outbound)){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:'send_unknown',waiting:null,updatedAt:stamp()});return false;}
  const path=conversationPath(j.conversationId),mr=db.doc(path+'/messages/'+hash(scope.phoneNumberId+':'+outbound)),br=db.doc(bindingPath(scope.phoneNumberId,outbound));
  const [m,b,conv,...stopRows]=await Promise.all([tx.get(mr),tx.get(br),tx.get(db.doc(path)),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]),current=await activeGraph(db,tx,scope,now),control=await readAutomationControl(db,tx,j.conversationId);
  if(m.exists||b.exists||!conv.exists){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:'send_unknown',waiting:null,updatedAt:stamp()});return false;}
  const cd=conv.data(),canWait=!!current&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists)&&cd?.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&now<j.expiresAtMs&&c?.pendingJobId===id&&c.state==='awaiting_send';
  const binding:WaitIdentity={scope,workflowId:j.workflowId,version:j.version,epoch:j.epoch,runId:j.runId,nodeId:j.nodeId,conversationId:j.conversationId,waIdHash:j.waIdHash,jobId:id,outboundWamid:outbound,acceptedAtMs:now,choices:j.choices};
  tx.create(br,{...binding,schema:2,mode:VISUAL_ADAPTER_MODE,createdAt:stamp()});
  const isButtons=j.step.outbound.action==='buttons',content=isButtons?{type:'interactive',text:j.step.outbound.body,interactiveButtons:j.payload.interactive.action.buttons.map((b:Row)=>({id:b.reply.id,title:b.reply.title}))}:{type:'text',text:j.step.outbound.body};
  tx.create(mr,{wamid:outbound,direction:'outbound',type:isButtons?'interactive':'text',content,status:'sent',phoneNumberId:scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(now),visualWorkflowJobId:id,createdAt:stamp()});
  if(!(cd?.lastMessageAt instanceof Timestamp)||cd.lastMessageAt.toMillis()<=now)tx.update(db.doc(path),{lastMessageAt:Timestamp.fromMillis(now),lastMessagePreview:j.step.outbound.body.slice(0,180),lastMessageDirection:'outbound',updatedAt:stamp()});
  if(c?.pendingJobId===id)tx.update(sr,{state:canWait?(isButtons?'waiting_reply':'ended'):'held',waiting:canWait&&isButtons?binding:null,pendingJobId:null,updatedAt:stamp()});
  tx.update(ref,{state:'accepted',outboundWamid:outbound,updatedAt:stamp()});return true;
 });
}
/** Last transaction immediately before a future single provider attempt.
 * It is distinct from reservation because staff may pause/stop in between.
 * No send follows in this release. */
async function preflightCore(db:Firestore,id:string,scope:Scope,now:number){
 if(!hex(id)||!scopeOk(scope)||!pos(now))return false;
 const ref=db.doc(jobPath(id));return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.schema!==2||j.mode!==VISUAL_ADAPTER_MODE||j.state!=='send_reserved'||!same(j.scope,scope)||!pos(j.reservedAtMs)||now<j.reservedAtMs||j.providerAttemptStarted===true)return false;
  const sr=db.doc(sessionPath(j.conversationId)),[sess,conv,...stopRows]=await Promise.all([tx.get(sr),tx.get(db.doc(conversationPath(j.conversationId))),...stops(j.conversationId).map(p=>tx.get(db.doc(p)))]);
  const c=sess.data(),cd=conv.data(),current=await activeGraph(db,tx,scope,now),control=await readAutomationControl(db,tx,j.conversationId);
  const allowed=!!current&&current.head.workflowId===j.workflowId&&current.head.version===j.version&&current.head.epoch===j.epoch&&current.head.digest===j.digest&&c?.pendingJobId===id&&c.state==='awaiting_send'&&c.lastInboundId===j.messageId&&cd?.lastInboundAt instanceof Timestamp&&cd.lastInboundAt.toMillis()===j.eventAtMs&&now-j.eventAtMs<DAY&&now<j.expiresAtMs&&automationRevisionAllowed(control,j.controlRevision,j.eventAtMs)&&!stopRows.some(x=>x.exists);
  if(!allowed){tx.update(ref,{state:'held',holdReason:'send_time_control_changed',updatedAt:stamp()});if(c?.pendingJobId===id)tx.update(sr,{state:'held',holdReason:'send_time_control_changed',waiting:null,updatedAt:stamp()});return false;}
  tx.update(ref,{providerAttemptStarted:true,providerAttemptAtMs:now,updatedAt:stamp()});return true;
 });
}
/** Exact isolated emulator entry; no dependency injection into production.
 * Signature verifier matches Meta HMAC and raw bytes. Real registered webhook
 * must still use its existing validSignature before inspectSignedVisualInbound. */
export function visualRuntimeEmulatorHarness(db:Firestore){
 const project='demo-visual-signed-planner',app=getApps().find(a=>a.name==='visual-signed-test'&&a.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18565')throw Error('Isolated runtime emulator only.');
 return {inspectSigned:async(tx:Transaction,raw:Buffer,signature:string,secret:string,scope:Scope,claimedByOther:boolean,now:number)=>{
  if(!validSignature(raw,signature,secret))return null;
  let p:Row;try{p=JSON.parse(raw.toString('utf8'));}catch{return null;}
  const entry=p?.entry?.[0],change=entry?.changes?.[0],v=change?.value,m=v?.messages?.[0];if(p?.object!=='whatsapp_business_account'||!Array.isArray(p.entry)||p.entry.length!==1||!Array.isArray(entry?.changes)||entry.changes.length!==1||change?.field!=='messages'||v?.messaging_product!=='whatsapp'||!Array.isArray(v.messages)||v.messages.length!==1||!m)return null;
  const cid=hash(scope.phoneNumberId+':'+m.from),messageId=hash(scope.phoneNumberId+':'+m.id),conversation=(await tx.get(db.doc(conversationPath(cid)))).data(),existing=await tx.get(db.doc(conversationPath(cid)+'/messages/'+messageId));if(existing.exists)return null;
  return inspectCore(db,tx,{scope,accountId:entry.id,phoneNumberId:v.metadata?.phone_number_id,waId:m.from,wamid:m.id,messageId,conversationId:cid,message:m,conversation,claimedByOther,now});
 },reserve:(id:string,s:Scope,now:number)=>reserveCore(db,id,s,now),preflight:(id:string,s:Scope,now:number)=>preflightCore(db,id,s,now),finish:(id:string,s:Scope,w:unknown,now:number)=>finishCore(db,id,s,w,now)};
}
