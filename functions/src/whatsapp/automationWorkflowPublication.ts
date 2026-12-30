/** Offline publication foundation. Configuration review only; never imported by inbound or provider workers.
 * No transport, activation, scheduling, or customer access. Publication is an immutable
 * review snapshot, not a runnable version. The future worker must enforce each limit again. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {parseGraph,validateGraph,type WorkflowGraph,type WorkflowNode} from './automationWorkflowModel.js';

export const VISUAL_RUNTIME_LIMITS=Object.freeze({nodes:32,edges:80,hopsPerSignedEvent:8,hopsPerSession:32,sessionAgeSeconds:86400,outboundPerSignedEvent:1});
export const VISUAL_RUNTIME_CAPABILITY='visual_text_buttons_v1';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&!v.includes('{{')&&!v.includes('}}');
const boundary=(n:WorkflowNode)=>n.data.kind==='whatsapp.interactive';
const outbound=(n:WorkflowNode)=>boundary(n)||n.data.kind==='whatsapp.reply_text';

export function reviewVisualRuntime(input:unknown):{graph:WorkflowGraph|null;issues:string[];executionEnabled:false}{
 const graph=parseGraph(input);
 if(!graph)return {graph:null,issues:['Invalid workflow graph.'],executionEnabled:false};
 // Authoring permits cycles only through a fresh interactive reply boundary.
 const issues=validateGraph(graph).map(x=>x.startsWith('Cycle without a fresh interactive reply: ')?x.replace('Cycle without a fresh interactive reply:', 'Automatic cycle at'):x);
 const byId=new Map(graph.nodes.map(n=>[n.id,n]));
 for(const n of graph.nodes){
  const c=n.data.config as any;
  switch(n.data.kind){
   case 'whatsapp.inbound':
    if(!['any','keyword','exact'].includes(c.match)||c.match!=='any'&&!text(c.value))issues.push(n.id+': unsupported incoming match.');
    break;
   case 'whatsapp.reply_text':
    if(!text(c.body))issues.push(n.id+': only literal text is supported.');
    break;
   case 'whatsapp.interactive':
    // Both authoring formats, if recognized by parseGraph. No media, list, product,
    // header/footer or dynamic expansion yet; these remain authoring-only.
    if(!text(c.body)||c.productId!==''||c.header?.kind!=='none'||c.header.mediaId!==''||
       (c.format!==undefined&&(c.format!=='buttons'||c.footer!==''||c.header.text!==''||c.listButton!==''||c.sections.length!==0))||
       !Array.isArray(c.buttons)||c.buttons.length<1||c.buttons.length>3||
       c.buttons.some((b:any)=>!text(b.title))||
       new Set(c.buttons.map((b:any)=>b.title.trim().toLowerCase())).size!==c.buttons.length)
      issues.push(n.id+': only literal text with one to three unique reply buttons is supported.');
    break;
   case 'compare':
    if(!['conversation.windowOpen','reply.choice'].includes(c.field)||c.op!=='eq'||(c.field==='reply.choice'&&!text(c.value)))
      issues.push(n.id+': unsupported runtime condition.');
    break;
   case 'end':case 'handoff':break; // handoff is only a terminal stop, not staff assignment.
   default:issues.push(n.id+': action is authoring-only: '+n.data.kind);
  }
 }
 if(issues.length)return {graph,issues:[...new Set(issues)],executionEnabled:false};
 // Removing outgoing interactive ports removes only edges that must require a
 // new signed user reply. Every remaining cycle is an automatic loop.
 const successors=(n:WorkflowNode)=>boundary(n)?[]:graph.edges.filter(e=>e.source===n.id).map(e=>byId.get(e.target)!);
 const stack=new Set<string>(),memo=new Map<string,{hops:number;sends:number}>();
 function segment(n:WorkflowNode):{hops:number;sends:number}{
  if(stack.has(n.id)){issues.push('Automatic cycle at '+n.id);return {hops:Infinity,sends:Infinity};}
  const prior=memo.get(n.id);if(prior)return prior;
  stack.add(n.id);const next=successors(n).map(segment);stack.delete(n.id);
  const value={hops:1+Math.max(0,...next.map(v=>v.hops)),sends:Number(outbound(n))+Math.max(0,...next.map(v=>v.sends))};memo.set(n.id,value);return value;
 }
 // Check every possible resume segment, not just the initial trigger.
 for(const n of graph.nodes){
  const p=segment(n);
  if(p.hops>VISUAL_RUNTIME_LIMITS.hopsPerSignedEvent)issues.push('Signed-event hop limit exceeded at '+n.id);
  if(p.sends>VISUAL_RUNTIME_LIMITS.outboundPerSignedEvent)issues.push('More than one outbound action per signed event at '+n.id);
 }
 return {graph,issues:[...new Set(issues)],executionEnabled:false};
}

type Scope={accountId:string;phoneNumberId:string};
const held=(message:string)=>new HttpsError('failed-precondition',message);
const denied=()=>new HttpsError('permission-denied','Verified owner required.');
const invalid=()=>new HttpsError('invalid-argument','Invalid publication request.');
type PublishRequest={workflowId:string;requestId:string;expectedRevision:number;expectedDigest:string;expectedPublicationVersion:number};
/**
 * Configuration-only transaction helper. Requires exact authenticated server scope and role.
 * Never activates or creates queue records.
 */
export async function publishVisualWorkflowReview(db:Firestore,uid:string,role:string,scope:Scope,input:PublishRequest){
 if(!uid||uid.includes('/')||uid.length>128||!['owner','super_admin'].includes(role))throw denied();
 if(scope.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))throw held('Account scope requires review.');
 if(!input||Object.keys(input).length!==5||!uuid(input.workflowId)||!uuid(input.requestId)||
    !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>999999||
    !/^[0-9a-f]{64}$/.test(input.expectedDigest)||!Number.isSafeInteger(input.expectedPublicationVersion)||
    input.expectedPublicationVersion<0||input.expectedPublicationVersion>=999999)throw invalid();
 const scopeKey=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const ref=db.collection('automationWorkflows').doc(input.workflowId),actor=db.doc('users/'+uid);
 const publicationNumber=input.expectedPublicationVersion+1;
 const version=ref.collection('versions').doc('published-'+publicationNumber);
 const draft=ref.collection('versions').doc('draft-'+input.expectedRevision);
 const receipt=ref.collection('receipts').doc(hash([uid,input.requestId]));
 const fingerprint=hash(['visual-publication-review-v1',scopeKey,input.workflowId,input.expectedRevision,input.expectedDigest,input.expectedPublicationVersion,VISUAL_RUNTIME_CAPABILITY]);
 return db.runTransaction(async tx=>{
  const [a,r,d,p,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(draft),tx.get(version),tx.get(receipt)]);
  if(a.get('status')!=='active'||a.get('role')!==role)throw denied();
  if(!r.exists||r.get('scopeKey')!==scopeKey||r.get('scope.accountId')!==scope.accountId||r.get('scope.phoneNumberId')!==scope.phoneNumberId||
     r.get('activationState')!=='off'||r.get('activeVersion')!==null||(!Number.isSafeInteger(r.get('activationEpoch'))||r.get('activationEpoch')<0||r.get('activationEpoch')>=1000000)||r.get('archived')===true||r.get('deletionLocked')===true)throw held('Draft scope or runtime state changed.');
  const safeVersion=()=>p.exists&&p.get('kind')==='published_review'&&p.get('scopeKey')===scopeKey&&p.get('sourceDraftRevision')===input.expectedRevision&&p.get('publicationVersion')===publicationNumber&&p.get('digest')===input.expectedDigest&&p.get('capability')===VISUAL_RUNTIME_CAPABILITY&&p.get('executionEnabled')===false&&hash(p.get('graph'))===input.expectedDigest;
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint||!safeVersion())throw held('Publication receipt integrity needs review.');return {id:ref.id,draftRevision:input.expectedRevision,publicationVersion:publicationNumber,executionEnabled:false as const,replayed:true};}
  if(p.exists||r.get('publishedDraftRevision')===input.expectedRevision||r.get('publicationVersion')!==input.expectedPublicationVersion||r.get('draftRevision')!==input.expectedRevision||r.get('draftDigest')!==input.expectedDigest||
     !d.exists||d.get('kind')!=='draft_snapshot'||d.get('scopeKey')!==scopeKey||d.get('revision')!==input.expectedRevision||
     d.get('publicationEnabled')!==false||d.get('executionEnabled')!==false||d.get('digest')!==input.expectedDigest||
     hash(d.get('graph'))!==input.expectedDigest||hash(r.get('draftGraph'))!==input.expectedDigest)throw held('Draft changed or integrity needs review.');
  const reviewed=reviewVisualRuntime(d.get('graph'));
  if(!reviewed.graph||reviewed.issues.length||hash(reviewed.graph)!==input.expectedDigest)throw held('Runtime capability validation failed.');
  const stamp=FieldValue.serverTimestamp();
  // Deliberately do not set activeVersion, activationEpoch or any active runtime pointer.
  // No revision field here: legacy draft history orders only draft snapshot revisions.
  tx.create(version,{schemaVersion:1,kind:'published_review',scopeKey,sourceDraftRevision:input.expectedRevision,publicationVersion:publicationNumber,
    graph:reviewed.graph,digest:input.expectedDigest,capability:VISUAL_RUNTIME_CAPABILITY,limits:VISUAL_RUNTIME_LIMITS,publicationEnabled:false,executionEnabled:false,createdAt:stamp,createdBy:uid});
  tx.update(ref,{publicationVersion:publicationNumber,publishedDraftRevision:input.expectedRevision,publishedDigest:input.expectedDigest,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{fingerprint,publicationVersion:publicationNumber,createdAt:stamp,actorUid:uid});
  return {id:ref.id,draftRevision:input.expectedRevision,publicationVersion:publicationNumber,executionEnabled:false as const,replayed:false};
 });
}

/** Read-only exact revision review; next explicit request must CAS the returned digest. */
export async function reviewVisualWorkflowPublication(db:Firestore,uid:string,role:string,scope:Scope,workflowId:string,expectedRevision:number){
 if(!uid||uid.includes('/')||uid.length>128||!['owner','super_admin'].includes(role))throw denied();
 if(scope.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))throw held('Account scope requires review.');
 if(!uuid(workflowId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1||expectedRevision>999999)throw invalid();
 const scopeKey=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),ref=db.collection('automationWorkflows').doc(workflowId);
 return db.runTransaction(async tx=>{
  const [a,r,d]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('versions').doc('draft-'+expectedRevision))]);
  if(a.get('status')!=='active'||a.get('role')!==role)throw denied();
  const publicationVersion=r.get('publicationVersion'),digest=r.get('draftDigest');
  if(!r.exists||r.get('scopeKey')!==scopeKey||r.get('scope.accountId')!==scope.accountId||r.get('scope.phoneNumberId')!==scope.phoneNumberId||
     r.get('activationState')!=='off'||(!Number.isSafeInteger(r.get('activationEpoch'))||r.get('activationEpoch')<0||r.get('activationEpoch')>=1000000)||r.get('activeVersion')!==null||r.get('archived')===true||r.get('deletionLocked')===true||
     r.get('draftRevision')!==expectedRevision||!Number.isSafeInteger(publicationVersion)||publicationVersion<0||publicationVersion>=999999||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest)||
     !d.exists||d.get('kind')!=='draft_snapshot'||d.get('scopeKey')!==scopeKey||d.get('revision')!==expectedRevision||
     d.get('executionEnabled')!==false||d.get('publicationEnabled')!==false||d.get('digest')!==digest||hash(d.get('graph'))!==digest||hash(r.get('draftGraph'))!==digest)
      throw held('Draft scope, revision or integrity changed. Reopen it.');
  const reviewed=reviewVisualRuntime(d.get('graph')),issues=[...reviewed.issues];
  if(r.get('publishedDraftRevision')===expectedRevision)issues.push('This draft revision is already published.');
  return {id:ref.id,draftRevision:expectedRevision,digest,publicationVersion,capability:VISUAL_RUNTIME_CAPABILITY,issues,executionEnabled:false as const};
 });
}
