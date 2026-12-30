/** Disconnected graph-runtime foundation. This is not a registered Function.
 * The production entry is hard OFF. Every durable rehearsal helper additionally
 * requires the exact isolated Auth-less Firestore emulator app. No provider
 * POST/GET, message send, CRM write, order, stock, payment or graph execution. */
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {validateGraphDraft,type GraphDraft,type GraphTemplate} from './workflowGraphModel.js';
import {reviewGraphStaticReplyBranch} from './workflowGraphReplyPlan.js';
export const WHATSAPP_GRAPH_SIGNED_RUNTIME_ENABLED=false;
const project='demo-wa-graph-runtime',appName='workflow-graph-runtime-test',host='127.0.0.1:18561';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const digest=(v:unknown)=>hash(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['__proto__','constructor','prototype','source'].includes(v);
const providerId=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,39}$/.test(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const payloadId=(v:unknown):v is string=>typeof v==='string'&&/^wg1_[a-f0-9]{32}$/.test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const fail=(m:string):never=>{throw Error(m);};
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Choice={index:number;payload:string};
type Version={schema:1;mode:'synthetic_preview';graphId:string;version:number;versionId:string;epoch:number;actorUid:string;scope:Scope;graph:GraphDraft;graphDigest:string;catalogueId:string;catalogueDigest:string;choices:Choice[];reviewedAtMs:number};
const collection={heads:'whatsappGraphRuntimeHeads',versions:'whatsappGraphRuntimeVersions',catalogue:'whatsappGraphTemplateProofs',reservations:'whatsappGraphOutboundReservations',bindings:'whatsappGraphOutboundBindings',evidence:'whatsappGraphSignedEvidence',events:'whatsappGraphInboundReceipts',stops:'whatsappGraphStops',cursor:'whatsappGraphInboundCursor'} as const;
function demoOnly(db:Firestore){
 const app=getApps().find(a=>a.name===appName&&a.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!==host)fail('Only the isolated graph emulator rehearsal is allowed.');
}
const scopeOkay=(s:Scope)=>!!s&&providerId(s.accountId)&&providerId(s.phoneNumberId);
const sameScope=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const validActor=(a:Row|undefined)=>a?.status==='active'&&['owner','super_admin'].includes(a.role);
const stamp=()=>FieldValue.serverTimestamp();
const conversationId=(line:string,recipient:string)=>hash(line+':'+recipient);
const messageId=(line:string,context:string)=>hash(line+':'+context);
const versionId=(graph:string,v:number)=>digest(['graph-version-v1',graph,v]);
const proofKey=(s:Scope,t:GraphTemplate,d:string)=>digest(['graph-catalogue-v1',s.accountId,s.phoneNumberId,t.id,t.language,d]);
function verifyCatalogue(proof:Row|undefined,s:Scope,template:GraphTemplate,now:number,expectedId:string){
 return !!proof&&proof.schema===1&&proof.mode==='synthetic_preview'&&proof.source==='synthetic_catalogue_fixture'&&proof.status==='APPROVED'&&sameScope(proof,s)&&hex(proof.componentDigest)&&
  proofKey(s,template,proof.componentDigest)===expectedId&&JSON.stringify(proof.template)===JSON.stringify(template)&&int(proof.checkedAtMs)&&proof.checkedAtMs<=now&&now-proof.checkedAtMs<=300000;
}
export function syntheticCatalogueId(s:Scope,t:GraphTemplate,componentDigest:string){if(!scopeOkay(s)||!hex(componentDigest))fail('Invalid catalogue scope.');return proofKey(s,t,componentDigest);}
function validVersion(v:Row|undefined):v is Version{
 if(!v||v.schema!==1||v.mode!=='synthetic_preview'||!id(v.graphId)||!int(v.version)||v.versionId!==versionId(v.graphId,v.version)||!int(v.epoch)||!id(v.actorUid)||!scopeOkay(v.scope)||!int(v.reviewedAtMs)||!hex(v.catalogueId)||!hex(v.catalogueDigest)||!validateGraphDraft(v.graph,'owner').ok||v.graph.id!==v.graphId||v.graphDigest!==digest(v.graph)||!Array.isArray(v.choices))return false;
 const t=v.graph.template!,replies=t.buttons.filter((b:GraphTemplate['buttons'][number])=>b.kind==='reply');
 return v.choices.length===replies.length&&v.choices.every((c:Row,i:number)=>c?.index===replies[i].index&&payloadId(c.payload))&&new Set(v.choices.map((c:Choice)=>c.payload)).size===replies.length;
}
function headCurrent(h:Row|undefined,v:Version){return !!h&&h.schema===1&&h.mode==='synthetic_preview'&&h.state==='synthetic_ready'&&h.graphId===v.graphId&&h.version===v.version&&h.versionId===v.versionId&&h.epoch===v.epoch;}
async function stopReads(db:Firestore,tx:Transaction,conversation:string){
 return Promise.all([tx.get(db.doc(collection.stops+'/'+conversation)),tx.get(db.doc('whatsappAdStops/'+conversation)),tx.get(db.doc('whatsappInvoiceStops/'+conversation))]);
}
/** Production placeholder never reads storage or invokes a provider. */
export async function captureGraphRuntimeDisabled(){return {state:'release_disabled',executionEnabled:false};}
/** Prepare immutable reviewed test revision; it is never a live graph.
 * Exact replay returns the original server-generated payloads. A new version
 * requires a paused head, keeping previous bindings invalid. */
export async function stageSyntheticGraphVersion(db:Firestore,input:{graph:GraphDraft;actorUid:string;scope:Scope;catalogueId:string;expectedVersion:number;now:number}){
 demoOnly(db);
 const {actorUid,catalogueId,expectedVersion,now}=input;const graph=JSON.parse(JSON.stringify(input.graph)) as GraphDraft,scope={...input.scope};
 if(!scopeOkay(scope)||!id(actorUid)||!hex(catalogueId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=1000||!int(now)||!validateGraphDraft(graph,'owner').ok||!graph.template)fail('Invalid graph review.');
 const template=graph.template!,gDigest=digest(graph),v=expectedVersion+1,vId=versionId(graph.id,v);
 const choices=template.buttons.filter(b=>b.kind==='reply').map(b=>({index:b.index,payload:'wg1_'+randomBytes(16).toString('hex')}));
 return db.runTransaction(async tx=>{
  const headRef=db.doc(collection.heads+'/'+graph.id),verRef=db.doc(collection.versions+'/'+vId);
  const [actor,head,old,cat]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(headRef),tx.get(verRef),tx.get(db.doc(collection.catalogue+'/'+catalogueId))]);
  if(!validActor(actor.data())||!verifyCatalogue(cat.data(),scope,template,now,catalogueId))return fail('Graph actor or catalogue requires review.');
  const h=head.data(),existing=old.data();
  if(old.exists){
   if(validVersion(existing)&&headCurrent(h,existing)&&existing.actorUid===actorUid&&existing.graphDigest===gDigest&&sameScope(existing.scope,scope)&&existing.catalogueId===catalogueId)return {versionId:vId,version:v,choices:existing.choices,replayed:true};
   return fail('Graph version changed; no new review applied.');
  }
  if(h&&(!int(h.epoch)||h.version!==expectedVersion||h.state!=='paused')||!h&&expectedVersion!==0)return fail('Pause the exact previous test revision first.');
  const epoch=h?h.epoch+1:1,record:Version={schema:1,mode:'synthetic_preview',graphId:graph.id,version:v,versionId:vId,epoch,actorUid,scope,graph,graphDigest:gDigest,catalogueId,catalogueDigest:cat.data()!.componentDigest,choices,reviewedAtMs:now};
  tx.create(verRef,{...record,createdAt:stamp()});tx.set(headRef,{schema:1,mode:'synthetic_preview',state:'synthetic_ready',graphId:graph.id,version:v,versionId:vId,epoch,updatedAt:stamp()});
  return {versionId:vId,version:v,choices,replayed:false};
 });
}
export async function pauseSyntheticGraph(db:Firestore,actorUid:string,graphId:string,expectedVersion:number){
 demoOnly(db);if(!id(actorUid)||!id(graphId)||!int(expectedVersion))return fail('Invalid pause review.');
 return db.runTransaction(async tx=>{const ref=db.doc(collection.heads+'/'+graphId),[actor,head]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(ref)]),h=head.data();
  if(!validActor(actor.data())||!h||h.mode!=='synthetic_preview'||h.version!==expectedVersion||!int(h.epoch))return fail('Exact graph pause review required.');
  if(h.state==='paused')return {state:'paused',replayed:true};
  if(h.state!=='synthetic_ready')return fail('Unknown graph state.');
  tx.update(ref,{state:'paused',epoch:h.epoch+1,pausedBy:actorUid,updatedAt:stamp()});return {state:'paused',replayed:false};
 });
}
/** Reserve exact template quick-reply parameter components ONLY. No header,
 * body, media, consent or complete provider request inferred. */
export async function reserveSyntheticGraphOutbound(db:Firestore,input:{actorUid:string;graphId:string;version:number;recipient:string;requestId:string;now:number}){
 demoOnly(db);const {actorUid,graphId,version,recipient,requestId,now}=input;
 if(!id(actorUid)||!id(graphId)||!int(version)||!wa(recipient)||!id(requestId)||!int(now))return fail('Invalid reservation.');
 const vId=versionId(graphId,version),reservationId=digest(['graph-outbound-v1',vId,requestId]),ref=db.doc(collection.reservations+'/'+reservationId);
 return db.runTransaction(async tx=>{
  const [actor,head,ver,old]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(db.doc(collection.heads+'/'+graphId)),tx.get(db.doc(collection.versions+'/'+vId)),tx.get(ref)]);
  const v=ver.data();if(!validActor(actor.data())||!validVersion(v)||v.actorUid!==actorUid||!headCurrent(head.data(),v))return fail('Graph version is not current.');
  const c=conversationId(v.scope.phoneNumberId,recipient),[cat,...stops]=await Promise.all([tx.get(db.doc(collection.catalogue+'/'+v.catalogueId)),...await stopReads(db,tx,c)]);
  if(stops.some(x=>x.exists)||!verifyCatalogue(cat.data(),v.scope,v.graph.template!,now,v.catalogueId)||cat.data()?.componentDigest!==v.catalogueDigest)return fail('Stop or catalogue review holds this reservation.');
  const existing=old.data();if(old.exists){if(existing?.versionId!==vId||existing.recipient!==recipient||existing.actorUid!==actorUid||existing.requestId!==requestId)return fail('Reservation conflict.');return {reservationId,state:String(existing.state),replayed:true,components:[]};}
  tx.create(ref,{schema:1,mode:'synthetic_preview',state:'reserved',actorUid,graphId,versionId:vId,version,epoch:v.epoch,recipient,conversationId:c,requestId,scope:v.scope,graphDigest:v.graphDigest,catalogueDigest:v.catalogueDigest,createdAtMs:now,createdAt:stamp()});
  return {reservationId,state:'reserved',replayed:false,components:v.choices.map(b=>({type:'button',sub_type:'quick_reply',index:String(b.index),parameters:[{type:'payload',payload:b.payload}]}))};
 });
}
function acceptedWamid(response:unknown,recipient:string){
 const r=response as Row;
 if(!r||r.messaging_product!=='whatsapp'||!Array.isArray(r.contacts)||r.contacts.length!==1||r.contacts[0]?.wa_id!==recipient||!Array.isArray(r.messages)||r.messages.length!==1||!wamid(r.messages[0]?.id))return null;
 return r.messages[0].id as string;
}
/** Mock provider accepted response only. Existing ordinary template messages
 * without a prior graph reservation cannot form a valid binding. */
export async function recordSyntheticGraphAccepted(db:Firestore,reservationId:string,response:unknown,now:number){
 demoOnly(db);if(!hex(reservationId)||!int(now))return fail('Invalid reservation receipt.');
 return db.runTransaction(async tx=>{
  const ref=db.doc(collection.reservations+'/'+reservationId),snap=await tx.get(ref),r=snap.data();
  if(!r||r.schema!==1||r.mode!=='synthetic_preview'||!wa(r.recipient)||!scopeOkay(r.scope)||r.conversationId!==conversationId(r.scope.phoneNumberId,r.recipient)||!hex(r.versionId)||!int(r.createdAtMs)||now<r.createdAtMs||now-r.createdAtMs>300000)return fail('Reservation not verified.');
  const outbound=acceptedWamid(response,r.recipient);
  if(r.state==='accepted')return {state:outbound&&outbound===r.outboundWamid?'accepted':'held',replayed:true};
  if(r.state!=='reserved')return {state:'uncertain',replayed:true};
  const v=(await tx.get(db.doc(collection.versions+'/'+r.versionId))).data();
  if(!validVersion(v)||!sameScope(v.scope,r.scope)||v.graphDigest!==r.graphDigest||v.catalogueDigest!==r.catalogueDigest||v.epoch!==r.epoch||v.actorUid!==r.actorUid)return fail('Reservation version mismatch.');
  if(!outbound){tx.update(ref,{state:'uncertain',finishedAt:stamp()});return {state:'uncertain',replayed:false};}
  const bindId=messageId(r.scope.phoneNumberId,outbound),bindRef=db.doc(collection.bindings+'/'+bindId),message=db.doc('whatsappConversations/'+r.conversationId+'/messages/'+bindId),[binding,existingMessage]=await Promise.all([tx.get(bindRef),tx.get(message)]);
  if(binding.exists||existingMessage.exists){tx.update(ref,{state:'uncertain',finishedAt:stamp()});return {state:'uncertain',replayed:false};}
  const t=v.graph.template!;
  tx.create(bindRef,{schema:1,mode:'synthetic_preview',state:'accepted',reservationId,graphId:v.graphId,versionId:v.versionId,version:v.version,epoch:v.epoch,scope:v.scope,conversationId:r.conversationId,recipientHash:hash(r.recipient),outboundWamid:outbound,templateId:t.id,templateName:t.name,language:t.language,graphDigest:v.graphDigest,catalogueDigest:v.catalogueDigest,choiceHashes:v.choices.map(c=>({index:c.index,payloadHash:hash(c.payload)})),acceptedAtMs:now,expiresAtMs:now+86400000,createdAt:stamp()});
  tx.create(message,{wamid:outbound,direction:'outbound',type:'template',status:'sent',phoneNumberId:r.scope.phoneNumberId,waId:r.recipient,graphBindingId:bindId,content:{type:'template',name:t.name,language:t.language,templateSnapshot:{templateId:t.id}},createdAt:stamp()});
  tx.update(ref,{state:'accepted',outboundWamid:outbound,finishedAt:stamp()});return {state:'accepted',replayed:false};
 });
}
type Event={kind:'button'|'stop'|'other';scope:Scope;recipient:string;conversationId:string;messageId:string;atMs:number;contextWamid:string;payload:string;bodyDigest:string};
/** Narrow single-message HMAC parser for the isolated rehearsal. Actual
 * webhook integration must invoke the same exact checks on each signed entry;
 * no trusted boolean or browser-provided context accepted. */
function signedEvent(raw:Buffer,signature:string,secret:string,scope:Scope,now:number):Event|null{
 if(!Buffer.isBuffer(raw)||raw.length<1||raw.length>65536||typeof secret!=='string'||secret.length<16||!/^sha256=[a-f0-9]{64}$/i.test(signature)||!scopeOkay(scope)||!int(now))return null;
 const actual=Buffer.from(signature.slice(7).toLowerCase(),'hex'),expected=createHmac('sha256',secret).update(raw).digest();if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null;
 try{const p=JSON.parse(raw.toString('utf8')),en=p?.entry?.[0],change=en?.changes?.[0],value=change?.value,m=value?.messages?.[0];
  if(p.object!=='whatsapp_business_account'||!Array.isArray(p.entry)||p.entry.length!==1||en.id!==scope.accountId||!Array.isArray(en.changes)||en.changes.length!==1||change.field!=='messages'||value?.metadata?.phone_number_id!==scope.phoneNumberId||!Array.isArray(value.messages)||value.messages.length!==1||!wa(m?.from)||!wamid(m?.id)||typeof m.timestamp!=='string'||!/^\d{10}$/.test(m.timestamp))return null;
  const atMs=Number(m.timestamp)*1000;if(!int(atMs)||atMs>now||now-atMs>600000)return null;
  const stop=m.type==='text'&&typeof m.text?.body==='string'&&['stop','unsubscribe','stop messages','stop all','stop invoices'].includes(m.text.body.trim().toLowerCase());
  // Interactive session button replies are not approved-template callbacks.
  const button=m.type==='button'&&payloadId(m.button?.payload)&&wamid(m.context?.id);
  return {kind:stop?'stop':button?'button':'other',scope,recipient:m.from,conversationId:conversationId(scope.phoneNumberId,m.from),messageId:messageId(scope.phoneNumberId,m.id),atMs,contextWamid:button?m.context.id:'',payload:button?m.button.payload:'',bodyDigest:createHash('sha256').update(raw).digest('hex')};
 }catch{return null;}
}
/** Evidence only, never calls simulateGraphDraft or a worker/action. Exact
 * single binding consumption and receipt are atomic. STOP/cursor are updated
 * for the demo stream; a future live intake must scope this to graph-tracked
 * conversations and preserve every signed latest inbound/STOP fence. */
export async function captureSyntheticGraphSignedEvidence(db:Firestore,raw:Buffer,signature:string,secret:string,scope:Scope,now:number){
 demoOnly(db);const e=signedEvent(raw,signature,secret,scope,now);if(!e)return {state:'invalid_signature_or_scope',executionEnabled:false};
 return db.runTransaction(async tx=>{
  const receipt=db.doc(collection.events+'/'+e.messageId),cursor=db.doc(collection.cursor+'/'+e.conversationId),stop=db.doc(collection.stops+'/'+e.conversationId);
  const bindId=e.kind==='button'?messageId(scope.phoneNumberId,e.contextWamid):'',bindRef=bindId?db.doc(collection.bindings+'/'+bindId):null;
  const [prior,current,...stops]=await Promise.all([tx.get(receipt),tx.get(cursor),...await stopReads(db,tx,e.conversationId)]);
  if(prior.exists)return {state:prior.data()?.bodyDigest===e.bodyDigest?'duplicate':'held',executionEnabled:false};
  const old=current.data(),stale=!!old&&(old.atMs>e.atMs||old.atMs===e.atMs&&old.messageId!==e.messageId),tie=!!old&&old.atMs===e.atMs&&old.messageId!==e.messageId;
  const record=(state:string,reasons:string='')=>{tx.create(receipt,{schema:1,mode:'synthetic_preview',messageId:e.messageId,conversationId:e.conversationId,bodyDigest:e.bodyDigest,state,reason:reasons,atMs:e.atMs,createdAt:stamp()});if(!old||old.atMs<e.atMs)tx.set(cursor,{messageId:e.messageId,atMs:e.atMs,ambiguous:false,updatedAt:stamp()});else if(tie)tx.set(cursor,{messageId:old.messageId,atMs:old.atMs,ambiguous:true,updatedAt:stamp()});return {state,executionEnabled:false};};
  if(e.kind==='stop'){tx.set(stop,{messageId:e.messageId,atMs:e.atMs,createdAt:stamp()});return record('stopped');}
  if(e.kind!=='button'||!bindRef)return record('ignored','not_template_quick_reply');
  if(stops.some(x=>x.exists)||stale||old?.ambiguous===true&&old.atMs===e.atMs)return record('held','stop_or_cursor');
  const b=(await tx.get(bindRef)).data();
  if(!b||b.schema!==1||b.mode!=='synthetic_preview'||b.state!=='accepted'||!sameScope(b.scope,scope)||b.conversationId!==e.conversationId||b.recipientHash!==hash(e.recipient)||b.outboundWamid!==e.contextWamid||!hex(b.versionId)||!hex(b.reservationId)||!id(b.graphId)||!int(b.acceptedAtMs)||!int(b.expiresAtMs)||e.atMs<Math.floor(b.acceptedAtMs/1000)*1000||now>b.expiresAtMs||e.atMs>b.expiresAtMs)return record('held','outbound_binding');
  const [ver,head,msg,reservation]=await Promise.all([tx.get(db.doc(collection.versions+'/'+b.versionId)),tx.get(db.doc(collection.heads+'/'+b.graphId)),tx.get(db.doc('whatsappConversations/'+e.conversationId+'/messages/'+bindId)),tx.get(db.doc(collection.reservations+'/'+b.reservationId))]);
  const v=ver.data(),m=msg.data(),r=reservation.data();
  if(!validVersion(v)||!headCurrent(head.data(),v)||v.version!==b.version||v.graphId!==b.graphId||v.epoch!==b.epoch||v.graphDigest!==b.graphDigest||v.catalogueDigest!==b.catalogueDigest||v.graph.template!.id!==b.templateId||v.graph.template!.name!==b.templateName||v.graph.template!.language!==b.language||!m||m.direction!=='outbound'||m.type!=='template'||!['sent','delivered','read'].includes(m.status)||m.wamid!==e.contextWamid||m.phoneNumberId!==scope.phoneNumberId||m.waId!==e.recipient||m.graphBindingId!==bindId||m.content?.name!==b.templateName||m.content?.language!==b.language||m.content?.templateSnapshot?.templateId!==b.templateId||!r||r.mode!=='synthetic_preview'||r.state!=='accepted'||r.outboundWamid!==e.contextWamid||r.recipient!==e.recipient||r.conversationId!==e.conversationId||r.versionId!==v.versionId||r.epoch!==v.epoch||r.graphDigest!==v.graphDigest||r.catalogueDigest!==v.catalogueDigest||!sameScope(r.scope,scope))return record('held','version_or_outbound');
  const [actor,cat]=await Promise.all([tx.get(db.doc('users/'+v.actorUid)),tx.get(db.doc(collection.catalogue+'/'+v.catalogueId))]);
  if(!validActor(actor.data())||!verifyCatalogue(cat.data(),scope,v.graph.template!,now,v.catalogueId)||cat.data()?.componentDigest!==v.catalogueDigest)return record('held','actor_or_catalogue');
  const chosen=v.choices.filter(c=>c.payload===e.payload);
  if(chosen.length!==1||!Array.isArray(b.choiceHashes)||b.choiceHashes.length!==v.choices.length||!v.choices.every(c=>b.choiceHashes.some((x:Row)=>x.index===c.index&&x.payloadHash===hash(c.payload)))||v.graph.template!.buttons[chosen[0].index]?.kind!=='reply')return record('held','payload_or_position');
  // Store the deterministic no-send intent in the same immutable signed evidence.
  // The actual provider action and all live execution remain absent.
  const branch=reviewGraphStaticReplyBranch(v.graph,chosen[0].index,actor.data()?.role);
  const replyPlan=branch.status==='candidate'?{state:'no_send_candidate',plan:branch.plan,digest:digest(['graph-static-reply-intent-v1',v.versionId,v.epoch,v.graphDigest,v.catalogueDigest,e.messageId,bindId,branch.plan])}:{state:'preview_only',reason:branch.reason};
  tx.create(db.doc(collection.evidence+'/'+e.messageId),{replyPlan,schema:1,mode:'synthetic_preview',source:'synthetic_hmac_verified',graphVersionId:v.versionId,graphDigest:v.graphDigest,catalogueDigest:v.catalogueDigest,templateId:b.templateId,language:b.language,replyIndex:chosen[0].index,contextBindingId:bindId,recipientHash:hash(e.recipient),conversationId:e.conversationId,scope,messageId:e.messageId,atMs:e.atMs,executionEnabled:false,createdAt:stamp()});
  tx.update(bindRef,{state:'consumed',consumedMessageId:e.messageId,consumedAt:stamp()});return record('evidence_only');
 });
}
