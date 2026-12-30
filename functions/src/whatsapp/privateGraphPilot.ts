import {readAutomationControl,automationEventAllowed,recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
/** One private Super Admin graph pilot, not customer automation.
 * No client-selected recipient, arbitrary action, CRM, tag or payment effect.
 * Public registration remains hard OFF until explicit protected release. */
import {createHash,randomBytes} from 'node:crypto';
import {getAuth,type Auth} from 'firebase-admin/auth';
import {getApps} from 'firebase-admin/app';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {requirePrivateOwnerBasis,requirePrivateOwnerHistoricalEvidence,requirePrivateOwnerReviewSource,privateOwnerIdentityCurrent,type PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {validatePrivateGraphPublication,GRAPH_PRIVATE_REPLY_PILOT_ENABLED} from './workflowGraphPrivatePilotRehearsal.js';
import {reviewGraphStaticReplyBranch} from './workflowGraphReplyPlan.js';
import {sendCtwaServiceReply} from './ctwaReplyWorker.js';
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Provider={catalogue:(template:Row)=>Promise<Row>;sendTemplate:(payload:Row)=>Promise<unknown>;sendReply:(payload:Row)=>Promise<string>};
const ROOT='whatsappPrivateGraphPilots',REVIEW='whatsappPrivateGraphPilotReviews',RECEIPT='whatsappPrivateGraphPilotReceipts',BIND='whatsappPrivateGraphPilotBindings',OUTBOX='whatsappPrivateGraphPilotOutbox',HELD='whatsappPrivateGraphPilotHeldEvidence',STOP='whatsappPrivateGraphPilotStops';
const ttl=15*60000,reviewTtl=5*60000,fresh=5*60000;
const SERVICE='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN');
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const canonical=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const hash=(x:unknown)=>sha(canonical(x));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,39}$/.test(v);
const uidOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const graphIdOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['__proto__','constructor','prototype','source'].includes(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const phone=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const role=(v:Row|undefined)=>v?.status==='active'&&v.role==='super_admin';
const scopeOk=(s:Scope)=>!!s&&id(s.accountId)&&id(s.phoneNumberId);
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const stamp=()=>FieldValue.serverTimestamp();
const stopText=(m:Row)=>m?.type==='text'&&typeof m.text?.body==='string'&&['stop','unsubscribe','stop all','stop messages','stop invoices'].includes(m.text.body.trim().toLowerCase());
function fail(text:string):never{throw new HttpsError('failed-precondition',text);}
const key=(s:Scope)=>hash(['private-graph-pilot-v1',s.accountId,s.phoneNumberId]);
const headRef=(db:Firestore,g:string)=>db.doc('whatsappGraphConfigurations/'+g);
const pilotRef=(db:Firestore,s:Scope)=>db.doc(ROOT+'/'+key(s));
const convRef=(db:Firestore,s:Scope,to:string)=>db.doc('whatsappConversations/'+sha(s.phoneNumberId+':'+to));
const stopRefs=(db:Firestore,cid:string)=>['whatsappPrivateGraphPilotStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops','whatsappOrderServiceStops'].map(c=>db.doc(c+'/'+cid));
const ownerPilot='whatsappOwnerVerificationPilot/one-live-inr-v1',ownerPayment='whatsappOwnerPaymentVerifications/one-live-inr-v1';
const versionRef=(db:Firestore,g:string,v:number)=>headRef(db,g).collection('versions').doc(String(v));
function stateView(s:Row|undefined,actorUid:string,enabled:boolean,now:number){
 const own=s?.ownerUid===actorUid;
 return {state:own?(s!.paused===true?'paused':s!.expiresAtMs<=now&&['accepted','reserved'].includes(s!.state)?'expired':s!.state):'not_armed',runtimeReleaseEnabled:enabled,graphId:own?s!.graphId:null,version:own?s!.publicationVersion:null,expiresAtMs:own?s!.expiresAtMs:null,ownerPhoneLast4:own&&phone(s!.recipient)?s!.recipient.slice(-4):null,executionScope:'one_verified_owner'};
}
async function publicationSource(db:Firestore,graphId:string,version:number){
 const [h,v]=await Promise.all([headRef(db,graphId).get(),versionRef(db,graphId,version).get()]);const hd=h.data(),vr=v.data();
 if(!hd||!vr||hd.state!=='published_configuration'||hd.publicationVersion!==version||!vr.draft?.template)return fail('Publish the exact graph configuration first.');
 return vr.draft.template as Row;
}
async function loadPublication(db:Firestore,tx:Transaction,graphId:string,version:number,row:Row,scope:Scope,actorUid:string){
 const [h,v]=await Promise.all([tx.get(headRef(db,graphId)),tx.get(versionRef(db,graphId,version))]);const hd=h.data(),vr=v.data();
 if(!hd||!vr)return fail('Published graph changed.');
 try{return {...validatePrivateGraphPublication(hd,vr,row,scope,actorUid),version:vr.publicationVersion as number,epoch:vr.epoch as number,draftDigest:vr.draftDigest as string};}
 catch{return fail('Exact static approved source and all plain reply branches require review.');}
}
async function reviewOwner(db:Firestore,tx:Transaction,actorUid:string,scope:Scope,now:number,auth:PrivateOwnerAuthReader){
 const [user,pSnap,rSnap]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(db.doc(ownerPilot)),tx.get(db.doc(ownerPayment))]);
 if(!role(user.data()))throw new HttpsError('permission-denied','Only the verified active Super Admin may test this graph.');
 const {p,r}=requirePrivateOwnerBasis(actorUid,scope,pSnap.data(),rSnap.data()),conv=convRef(db,scope,p.recipient),msgs=conv.collection('messages');
 const [receipt,keyword,confirm,accepted,c,history,staff,...stops]=await Promise.all([tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+r.reference)),tx.get(msgs.doc(p.keywordMessageId)),tx.get(msgs.doc(p.confirmMessageId)),tx.get(msgs.doc(sha(scope.phoneNumberId+':'+p.confirmWamid))),tx.get(conv),tx.get(msgs.limit(101)),tx.get(db.collection('users').select('phone','mobile','status','role').limit(1001)),...stopRefs(db,conv.id).map(x=>tx.get(x))]);
 const rec=requirePrivateOwnerHistoricalEvidence(p,r,receipt,keyword,confirm,accepted,scope,now);
 const proof=await requirePrivateOwnerReviewSource({actorUid,scope,now,auth,user,pSnap,rSnap,p,r,receipt,rec,conv:c,history,staff,stop1:stops[1],stop2:stops[2],stop3:stops[3]});
 if(stops.some(s=>s.exists)||c.data()?.lastMessageDirection==='outbound'&&c.data()?.lastMessageAt?.toMillis()>proof.sourceAtMs)return fail('Owner conversation STOP or intervening activity needs review.');
 return {proof:{scope,...proof},recipient:p.recipient as string};
}
async function otherActive(db:Firestore,tx:Transaction,s:Scope,recipient:string,now:number){
 const linear=await tx.get(db.doc('whatsappLinearWorkflowActivations/'+sha(JSON.stringify(['linear-scope-v1',s.accountId,s.phoneNumberId]))));
 const row=linear.data();return !!row&&row.enabled===true&&row.expiresAtMs>now&&row.recipientHash===sha(recipient);
}
async function ownerCurrent(db:Firestore,tx:Transaction,st:Row,auth?:PrivateOwnerAuthReader){
 const scope=st.scope as Scope,to=st.recipient as string,a=st.ownerProof;
 if(!a||hash(a)!==st.ownerProofDigest||!phone(to)||!uidOk(a.ownerUid)||a.ownerUid!==st.ownerUid||!same(a.scope,scope)||typeof a.receiptReference!=='string'||!hex(a.payMessageId)||!hex(a.sourceMessageId)||!/^wwt_[a-f0-9]{30}$/.test(a.receiptReference))return false;
 const msg=convRef(db,scope,to).collection('messages');
 const [actorSnap,p,r,receipt,payMessage,source,staff]=await Promise.all([tx.get(db.doc('users/'+a.ownerUid)),tx.get(db.doc(ownerPilot)),tx.get(db.doc(ownerPayment)),tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+a.receiptReference)),tx.get(msg.doc(a.payMessageId)),tx.get(msg.doc(a.sourceMessageId)),tx.get(db.collection('users').select('phone','mobile','status','role').limit(1001))]);
 return privateOwnerIdentityCurrent({a,actorSnap,scope,recipient:to,auth,p,r,receipt,payMessage,source,staff});
}
function acceptedWamid(response:unknown,to:string){
 const r=response as Row;return r?.messaging_product==='whatsapp'&&Array.isArray(r.contacts)&&r.contacts.length===1&&r.contacts[0]?.wa_id===to&&Array.isArray(r.messages)&&r.messages.length===1&&wamid(r.messages[0]?.id)?r.messages[0].id as string:null;
}
function active(st:Row|undefined,scope:Scope,now:number){
 return !!st&&st.schema===1&&st.mode==='one_verified_owner_static_graph'&&same(st.scope,scope)&&phone(st.recipient)&&uidOk(st.ownerUid)&&graphIdOk(st.graphId)&&int(st.publicationVersion)&&int(st.epoch)&&hex(st.reservationId)&&hex(st.ownerProofDigest)&&hex(st.draftDigest)&&hex(st.componentDigest)&&hex(st.proofDigest)&&int(st.reservedAtMs)&&int(st.expiresAtMs)&&st.expiresAtMs>now&&st.expiresAtMs-st.reservedAtMs===ttl&&st.paused!==true;
}
function publicationMatches(p:Awaited<ReturnType<typeof loadPublication>>,st:Row){return p.version===st.publicationVersion&&p.epoch===st.epoch&&p.draftDigest===st.draftDigest&&p.componentDigest===st.componentDigest&&p.proofDigest===st.proofDigest;}
async function publicationCurrent(db:Firestore,tx:Transaction,st:Row){
 const [h,v]=await Promise.all([tx.get(headRef(db,st.graphId)),tx.get(versionRef(db,st.graphId,st.publicationVersion))]),a=h.data(),b=v.data();
 return !!a&&!!b&&a.state==='published_configuration'&&a.publicationVersion===st.publicationVersion&&a.epoch===st.epoch&&a.publishedDraftDigest===st.draftDigest&&a.draftDigest===st.draftDigest&&!!a.draft&&hash(a.draft)===st.draftDigest&&b.publicationVersion===st.publicationVersion&&b.epoch===st.epoch&&b.draftDigest===st.draftDigest&&!!b.draft&&hash(b.draft)===st.draftDigest&&b.proof?.digest===st.proofDigest&&b.publishedBy===st.ownerUid?b.draft:null;
}
/** Explicit review/send, one scope slot. No transport call inside a retryable transaction. */
async function manageCore(db:Firestore,actorUid:string,scope:Scope,input:Row,provider:Provider,auth:PrivateOwnerAuthReader,clock:()=>number,enabled:boolean){
 if(!uidOk(actorUid)||!scopeOk(scope))throw new HttpsError('unauthenticated','Exact signed Super Admin required.');
 const action=input?.action,keys=action==='status'?['action']:['pause','recover'].includes(action)?['action','requestId']:action==='review'?['action','graphId','version','requestId']:['action','graphId','version','requestId','reviewToken','confirmed'];
 if(!['status','pause','review','send','recover'].includes(action)||!exact(input,keys)||action!=='status'&&!uidOk(input.requestId)||['review','send'].includes(action)&&(!graphIdOk(input.graphId)||!int(input.version))||action==='send'&&(!hex(input.reviewToken)||input.confirmed!==true))throw new HttpsError('invalid-argument','Invalid private graph pilot action.');
 const user=db.doc('users/'+actorUid),pilot=pilotRef(db,scope);
 if(!role((await user.get()).data()))throw new HttpsError('permission-denied','Only verified active Super Admin may test this graph.');
 if(action==='status')return db.runTransaction(async tx=>{const [u,p]=await Promise.all([tx.get(user),tx.get(pilot)]);if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin.');return stateView(p.data(),actorUid,enabled,clock());});
 const request=db.doc(RECEIPT+'/'+hash([key(scope),actorUid,input.requestId])),bodyHash=hash(input);
 if(action==='recover')return db.runTransaction(async tx=>{
  const [u,r,p]=await Promise.all([tx.get(user),tx.get(request),tx.get(pilot)]);if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin.');
  if(!r.exists)return {state:'not_reserved',runtimeReleaseEnabled:enabled,executionScope:'one_verified_owner'};
  const data=r.data()!;if(data.kind==='send')return {...(p.data()?.reservationId===data.reservationId?stateView(p.data(),actorUid,enabled,clock()):{state:'superseded_review_required',runtimeReleaseEnabled:enabled,executionScope:'one_verified_owner'}),replayed:true};
  if(data.kind==='pause')return {...data.result,replayed:true};return fail('Exact send or pause request required.');
 });

 const prior=await db.runTransaction(async tx=>{const [u,r,p]=await Promise.all([tx.get(user),tx.get(request),tx.get(pilot)]);if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin.');if(!r.exists)return null;if(r.data()?.bodyHash!==bodyHash)return fail('Request already used.');return action==='send'?{...(p.data()?.reservationId===r.data()?.reservationId?stateView(p.data(),actorUid,enabled,clock()):{state:'superseded_review_required',runtimeReleaseEnabled:enabled,executionScope:'one_verified_owner'}),replayed:true}:{...r.data()!.result,replayed:true};});if(prior)return prior;
 if(action==='pause')return db.runTransaction(async tx=>{const [u,p,r]=await Promise.all([tx.get(user),tx.get(pilot),tx.get(request)]);if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin.');if(r.exists){if(r.data()?.bodyHash!==bodyHash)return fail('Request already used.');return {...r.data()!.result,replayed:true};}if(!p.exists||p.data()?.ownerUid!==actorUid)return fail('No exact owner graph test to pause.');const result={...stateView(p.data(),actorUid,enabled,clock()),state:'paused'};tx.update(pilot,{paused:true,pausedAt:stamp()});tx.create(request,{kind:'pause',bodyHash,result,createdAt:stamp()});return result;});
 if(!enabled)return fail('Private graph execution release is OFF.');
 const template=await publicationSource(db,input.graphId,input.version),catalogue=await provider.catalogue(template);
 const token=randomBytes(32).toString('hex'),nonce=randomBytes(32).toString('hex');
 const reserved=await db.runTransaction(async tx=>{
  const [u,old,r]=await Promise.all([tx.get(user),tx.get(pilot),tx.get(request)]);if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin.');
  if(r.exists){if(r.data()?.bodyHash!==bodyHash)return fail('Request already used.');return {result:action==='send'?{...(old.data()?.reservationId===r.data()?.reservationId?stateView(old.data(),actorUid,enabled,clock()):{state:'superseded_review_required',runtimeReleaseEnabled:enabled,executionScope:'one_verified_owner'}),replayed:true}:{...r.data()!.result,replayed:true},send:false};}
  const now=clock(),p=await loadPublication(db,tx,input.graphId,input.version,catalogue,scope,actorUid),o=await reviewOwner(db,tx,actorUid,scope,now,auth);
  if(await otherActive(db,tx,scope,o.recipient,now))return fail('Pause the active private keyword pilot first.');
  const former=old.data(),versionLock=db.doc(RECEIPT+'/'+hash(['one-version',key(scope),actorUid,input.graphId,input.version])),lock=await tx.get(versionLock);
  if(lock.exists||former&&(!['complete','held'].includes(former.state)&&former.paused!==true||['issuing','reply_sending'].includes(former.state)&&former.expiresAtMs>now))return fail('This version or another private graph test is already reserved. Pause before a new reviewed version.');
  const reviewProof={owner:o.proof,graphId:input.graphId,version:p.version,epoch:p.epoch,draftDigest:p.draftDigest,proofDigest:p.proofDigest,componentDigest:p.componentDigest},reviewHash=hash(reviewProof);
  if(action==='review'){
   const result={state:'review',runtimeReleaseEnabled:enabled,graphId:input.graphId,version:p.version,ownerPhoneLast4:o.recipient.slice(-4),expiresAtMs:now+reviewTtl,reviewToken:token,templateName:p.graph.template!.name,body:catalogue.components[0].text,branches:p.graph.template!.buttons.map(b=>({label:b.label,reply:(reviewGraphStaticReplyBranch(p.graph,b.index,'super_admin') as any).plan.text})),executionScope:'one_verified_owner'};
   tx.create(db.doc(REVIEW+'/'+sha(token)),{schema:1,actorUid,scope,reviewHash,expiresAtMs:now+reviewTtl,createdAt:stamp()});tx.create(request,{kind:'review',bodyHash,result,createdAt:stamp()});return {result,send:false};
  }
  const reviewRef=db.doc(REVIEW+'/'+sha(input.reviewToken)),rv=(await tx.get(reviewRef)).data();
  if(!rv||rv.actorUid!==actorUid||!same(rv.scope,scope)||rv.reviewHash!==reviewHash||rv.expiresAtMs<now||rv.usedAtMs)return fail('Exact private graph review changed or expired.');
  const choices=p.graph.template!.buttons.map(b=>({index:b.index,payload:'wg1_'+sha(nonce+':'+b.index).slice(0,32)})),reservationId=hash([key(scope),actorUid,input.graphId,input.version,nonce]);
  const st={schema:1,mode:'one_verified_owner_static_graph',state:'issuing',scope,ownerUid:actorUid,recipient:o.recipient,ownerProof:o.proof,ownerProofDigest:hash(o.proof),graphId:input.graphId,publicationVersion:p.version,epoch:p.epoch,draftDigest:p.draftDigest,componentDigest:p.componentDigest,proofDigest:p.proofDigest,templateId:p.graph.template!.id,templateName:p.graph.template!.name,language:p.graph.template!.language,choices,reservationId,reservedAtMs:now,expiresAtMs:now+ttl,paused:false,createdAt:stamp()};
  tx.set(pilot,st);tx.create(versionLock,{schema:1,reservationId,actorUid,graphId:input.graphId,version:p.version,createdAt:stamp()});tx.update(reviewRef,{usedAtMs:now});tx.create(request,{kind:'send',bodyHash,reservationId,createdAt:stamp()});return {result:stateView(st,actorUid,enabled,now),send:true,st};
 });
 if(!reserved.send||!reserved.st)return reserved.result;
 const st=reserved.st;
 // A fresh transaction immediately before provider send; a pause/identity or
 // publication change consumes the reservation without a send.
 const owns=await db.runTransaction(async tx=>{
  const old=await tx.get(pilot),cur=old.data(),now=clock(),conv=convRef(db,scope,st.recipient),[c,...stops]=await Promise.all([tx.get(conv),...stopRefs(db,conv.id).map(x=>tx.get(x))]);
  if(!active(cur,scope,now)||cur!.reservationId!==st.reservationId||cur!.state!=='issuing'||stops.some(x=>x.exists)||c.data()?.ctwaTracked===true||c.data()?.lastInboundAt?.toMillis()!==st.ownerProof.sourceAtMs||c.data()?.lastMessageDirection==='outbound'&&c.data()?.lastMessageAt?.toMillis()>st.ownerProof.sourceAtMs||!await publicationCurrent(db,tx,st)||!await ownerCurrent(db,tx,st,auth)||await otherActive(db,tx,scope,st.recipient,now)){if(cur?.reservationId===st.reservationId&&cur.state==='issuing')tx.update(pilot,{state:'held',finishedAt:stamp()});return false;}return true;
 });
 if(!owns)return stateView((await pilot.get()).data(),actorUid,enabled,clock());
 let outbound:string|null=null;
 try{outbound=acceptedWamid(await provider.sendTemplate({messaging_product:'whatsapp',to:st.recipient,type:'template',template:{name:st.templateName,language:{code:st.language},components:st.choices.map(c=>({type:'button',sub_type:'quick_reply',index:String(c.index),parameters:[{type:'payload',payload:c.payload}]}))}}),st.recipient);}catch{ /* unknown acceptance is never retried */ }
 await db.runTransaction(async tx=>{
  const old=await tx.get(pilot),cur=old.data();if(cur?.reservationId!==st.reservationId||cur.state!=='issuing')return;
  if(!outbound){tx.update(pilot,{state:'uncertain',finishedAt:stamp()});return;}
  const conv=convRef(db,scope,st.recipient),binding=db.doc(BIND+'/'+sha(scope.phoneNumberId+':'+outbound)),msg=conv.collection('messages').doc(binding.id),[c,b,m]=await Promise.all([tx.get(conv),tx.get(binding),tx.get(msg)]);
  if(b.exists||m.exists){tx.update(pilot,{state:'uncertain',finishedAt:stamp()});return;}
  const now=clock();tx.create(binding,{schema:1,scope,reservationId:st.reservationId,recipientHash:sha(st.recipient),outboundWamid:outbound,choices:st.choices.map(c=>({index:c.index,payloadHash:sha(c.payload)})),acceptedAtMs:now,expiresAtMs:st.expiresAtMs,createdAt:stamp()});
  tx.create(msg,{wamid:outbound,direction:'outbound',type:'template',status:'sent',phoneNumberId:scope.phoneNumberId,waId:st.recipient,privateGraphPilotBindingId:binding.id,content:{type:'template',name:st.templateName,language:st.language,templateSnapshot:{templateId:st.templateId},text:catalogue.components[0].text},messageAt:Timestamp.fromMillis(now),createdAt:stamp()});
  if(!c.exists||!c.data()?.lastMessageAt||c.data()!.lastMessageAt.toMillis()<=now)tx.set(conv,{phoneNumberId:scope.phoneNumberId,waId:st.recipient,lastMessageAt:Timestamp.fromMillis(now),lastMessageDirection:'outbound',lastMessagePreview:String(catalogue.components[0].text).slice(0,180),updatedAt:stamp()},{merge:true});
  tx.update(pilot,{state:cur.earlyHeld===true?'held':'accepted',bindingId:binding.id,outboundWamid:outbound,acceptedAtMs:now,finishedAt:stamp()});
 });
 return stateView((await pilot.get()).data(),actorUid,enabled,clock());
}
export type GraphInbound={scope:Scope;accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:Row;conversation:Row|undefined;now:number;claimedByOther:boolean;automationAllowed?:boolean};
type InboundPlan={kind:'private'|'private_held'|'stop';messageId:string;claim?:Row;pilotPath?:string;stopPath?:string;heldEvidence?:Row};
async function inspectCore(db:Firestore,tx:Transaction,i:GraphInbound,auth:PrivateOwnerAuthReader):Promise<InboundPlan|null>{
 const {scope,accountId,phoneNumberId,waId,wamid:wid,messageId,conversationId,message:m,now}=i;
 if(!scopeOk(scope)||accountId!==scope.accountId||phoneNumberId!==scope.phoneNumberId||!phone(waId)||m.from!==waId||!wamid(wid)||m.id!==wid||messageId!==sha(phoneNumberId+':'+wid)||conversationId!==sha(phoneNumberId+':'+waId)||typeof m.timestamp!=='string'||!/^\d{10}$/.test(m.timestamp))return null;
 const at=Number(m.timestamp)*1000;if(!int(at)||at>now)return null;
 const pilot=pilotRef(db,scope);
 if(stopText(m)){
  const [p,s]=await Promise.all([tx.get(pilot),tx.get(db.doc(STOP+'/'+conversationId))]);
  if(!p.exists||p.data()?.recipient!==waId||!same(p.data()?.scope,scope)||s.exists)return null;
  return {kind:'stop',messageId,stopPath:s.ref.path};
 }
 if(i.claimedByOther||i.conversation?.ctwaTracked===true||m.referral!=null||m.type!=='button'||!wamid(m.context?.id)||typeof m.button?.payload!=='string'||!/^wg1_[a-f0-9]{32}$/.test(m.button.payload))return null;
 const bId=sha(phoneNumberId+':'+m.context.id),binding=(await tx.get(db.doc(BIND+'/'+bId))).data(),choice=Array.isArray(binding?.choices)?binding!.choices.filter((c:Row)=>c?.payloadHash===sha(m.button.payload)):null;
 // A signed owner reply can arrive before the accepted WAMID transaction, or
 // after an uncertain provider result. Exact reserved nonce proof only
 // suppresses accidental CRM routing; it MUST NOT establish a binding/claim.
 if(!binding){
  const st=(await tx.get(pilot)).data(),proven=Array.isArray(st?.choices)?st!.choices.filter((c:Row)=>c?.payload===m.button.payload):[];
  if(i.claimedByOther||!active(st?{...st,paused:false}:st,scope,now)||!['issuing','uncertain'].includes(st!.state)||st!.recipient!==waId||proven.length!==1||at<Math.floor(st!.reservedAtMs/1000)*1000||now-at>fresh||i.conversation?.ctwaTracked===true||await otherActive(db,tx,scope,waId,now)||!await ownerCurrent(db,tx,st!,auth))return null;
  const evidence=db.doc(HELD+'/'+messageId);if((await tx.get(evidence)).exists)return null;
  return {kind:'private_held',messageId,pilotPath:pilot.path,heldEvidence:{schema:1,scope,reservationId:st!.reservationId,messageId,recipientHash:sha(waId),contextHash:sha(m.context.id),payloadHash:sha(m.button.payload),eventAtMs:at,reason:'accepted_binding_not_verified',createdAt:stamp()}};
 }

 // Only the exact current reservation and verified owner may receive a
 // private marker, even when the reply is already consumed or paused.
 if(binding.schema!==1||!same(binding.scope,scope)||binding.recipientHash!==sha(waId)||binding.outboundWamid!==m.context.id||!Array.isArray(choice)||choice.length!==1||!int(binding.acceptedAtMs)||!int(binding.expiresAtMs)||at<Math.floor(binding.acceptedAtMs/1000)*1000||now-at>fresh)return null;
 const current=(await tx.get(pilot)).data();
 if(!active(current?{...current,paused:false}:current,scope,now)||current!.reservationId!==binding.reservationId||current!.bindingId!==bId||current!.recipient!==waId||current!.expiresAtMs!==binding.expiresAtMs||current!.outboundWamid!==binding.outboundWamid)return null;
 const st=current!,conv=convRef(db,scope,waId),out=await tx.get(conv.collection('messages').doc(bId)),stops=await Promise.all(stopRefs(db,conv.id).map(x=>tx.get(x)));
 if(out.data()?.privateGraphPilotBindingId!==bId||out.data()?.wamid!==binding.outboundWamid||out.data()?.direction!=='outbound'||out.data()?.waId!==waId||out.data()?.phoneNumberId!==phoneNumberId||await otherActive(db,tx,scope,waId,now)||!await ownerCurrent(db,tx,st,auth))return null;
 const held:InboundPlan={kind:'private',messageId};
 if(st.paused===true||st.state!=='accepted'||stops.some(x=>x.exists)||!(i.conversation?.lastInboundAt instanceof Timestamp)||i.conversation!.lastInboundAt.toMillis()>=at)return held;
 const graph=await publicationCurrent(db,tx,st!);if(!graph)return held;
 const automation=await readAutomationControl(db,tx,conversationId);if(i.automationAllowed===false||!automationEventAllowed(automation,at,st.reservedAtMs))return held;
 const plan=reviewGraphStaticReplyBranch(graph,choice[0].index,'super_admin');if(plan.status!=='candidate'||plan.plan.tag!==null)return held;
 const claimId=hash(['graph-one-reply',binding.reservationId]),claim=await tx.get(db.doc(OUTBOX+'/'+claimId));if(claim.exists)return held;
 return {...held,pilotPath:pilot.path,claim:{schema:1,state:'queued',claimId,reservationId:binding.reservationId,bindingId:bId,messageId,eventAtMs:at,conversationId,replyIndex:choice[0].index,replyDigest:hash(plan.plan),scope,createdAt:stamp()}};
}
export async function inspectSignedPrivateGraphInbound(db:Firestore,tx:Transaction,i:GraphInbound){
 if(!GRAPH_PRIVATE_REPLY_PILOT_ENABLED||i.scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID)return null;return inspectCore(db,tx,i,getAuth());
}
export function writeSignedPrivateGraphInbound(db:Firestore,tx:Transaction,p:InboundPlan){
 if(p.kind==='stop'&&p.stopPath)tx.create(db.doc(p.stopPath),{schema:1,messageId:p.messageId,createdAt:stamp()});
 if(p.kind==='private_held'&&p.heldEvidence&&p.pilotPath){tx.create(db.doc(HELD+'/'+p.messageId),p.heldEvidence);tx.update(db.doc(p.pilotPath),{earlyHeld:true,earlyHeldAt:stamp()});}
 if(p.kind==='private'&&p.claim&&p.pilotPath){tx.create(db.doc(OUTBOX+'/'+p.claim.claimId),p.claim);tx.update(db.doc(p.pilotPath),{state:'claimed',claimId:p.claim.claimId,claimedAt:stamp()});}
}
async function dispatchCore(db:Firestore,jobId:string,scope:Scope,provider:Provider,auth:PrivateOwnerAuthReader,clock:()=>number){
 if(!hex(jobId))return false;const pilot=pilotRef(db,scope),job=db.doc(OUTBOX+'/'+jobId),start=(await pilot.get()).data();
 if(!start||!active(start,scope,clock())||start.state!=='claimed'||start.claimId!==jobId)return false;
 let row:Row;try{row=await provider.catalogue(await publicationSource(db,start.graphId,start.publicationVersion));}catch{await db.runTransaction(async tx=>{const [p,j]=await Promise.all([tx.get(pilot),tx.get(job)]);if(p.data()?.reservationId===start.reservationId&&p.data()?.state==='claimed'&&j.data()?.state==='queued'){tx.update(job,{state:'held',finishedAt:stamp()});tx.update(pilot,{state:'held',finishedAt:stamp()});}});return false;}
 const lease=await db.runTransaction(async tx=>{
  const [p,j]=await Promise.all([tx.get(pilot),tx.get(job)]),st=p.data(),q=j.data(),now=clock();
  if(!active(st,scope,now)||st!.state!=='claimed'||st!.claimId!==jobId||!q||q.state!=='queued'||q.reservationId!==st!.reservationId||q.bindingId!==st!.bindingId||!same(q.scope,scope)||!hex(q.messageId)||!hex(q.bindingId)||!int(q.eventAtMs)||now<q.eventAtMs||now-q.eventAtMs>fresh)return null;
  const conv=convRef(db,scope,st!.recipient),[c,m,b,hist,...stops]=await Promise.all([tx.get(conv),tx.get(conv.collection('messages').doc(q.messageId)),tx.get(db.doc(BIND+'/'+q.bindingId)),tx.get(conv.collection('messages').limit(101)),...stopRefs(db,conv.id).map(x=>tx.get(x))]);
  const automation=await readAutomationControl(db,tx,q.conversationId);
  const md=m.data(),bd=b.data(),cd=c.data(),matches=hist.docs.filter(x=>x.data().direction==='inbound'&&x.data().messageAt instanceof Timestamp&&x.data().messageAt.toMillis()===q.eventAtMs);
  let body:string|null=null;
  if(automationEventAllowed(automation,q.eventAtMs)&&stops.every(x=>!x.exists)&&hist.size<=100&&hist.docs.every(x=>{const d=x.data();return d.messageAt instanceof Timestamp&&['inbound','outbound'].includes(d.direction)&&(x.id===q.messageId||x.id===q.bindingId||d.messageAt.toMillis()<=st!.ownerProof.sourceAtMs);})&&matches.length===1&&matches[0].id===q.messageId&&cd?.ctwaTracked!==true&&cd?.lastInboundAt?.toMillis()===q.eventAtMs&&cd?.lastMessageDirection==='inbound'&&cd?.lastMessageAt?.toMillis()===q.eventAtMs&&md?.privateGraphPilotEvidenceId===q.messageId&&md.direction==='inbound'&&md.type==='button'&&md.waId===st!.recipient&&md.phoneNumberId===scope.phoneNumberId&&wamid(md.wamid)&&sha(scope.phoneNumberId+':'+md.wamid)===q.messageId&&bd?.reservationId===st!.reservationId&&Array.isArray(bd?.choices)&&bd!.choices.some((x:Row)=>x.index===q.replyIndex&&x.payloadHash===sha(String(md.content?.payload??'')))&&!await otherActive(db,tx,scope,st!.recipient,now)&&await ownerCurrent(db,tx,st!,auth)){
   try{const current=await loadPublication(db,tx,st!.graphId,st!.publicationVersion,row,scope,st!.ownerUid),plan=reviewGraphStaticReplyBranch(current.graph,q.replyIndex,'super_admin');if(publicationMatches(current,st!)&&plan.status==='candidate'&&plan.plan.tag===null&&hash(plan.plan)===q.replyDigest)body=plan.plan.text;}catch{ /* review-required */ }
  }
  if(!body){tx.update(job,{state:'held',finishedAt:stamp()});tx.update(pilot,{state:'held',finishedAt:stamp()});return null;}
  tx.update(job,{state:'sending',automationClaimRevision:automation.revision,leasedAt:stamp()});tx.update(pilot,{state:'reply_sending'});return {to:st!.recipient,body,reservationId:st!.reservationId,conversationId:q.conversationId,eventAtMs:q.eventAtMs,automationRevision:automation.revision};
 });
 if(!lease)return false;
 if(!await recheckAutomationBeforeProvider(db,lease.conversationId,lease.automationRevision,lease.eventAtMs)){await db.runTransaction(async tx=>{const [p,j]=await Promise.all([tx.get(pilot),tx.get(job)]);if(p.get('reservationId')===lease.reservationId&&p.get('state')==='reply_sending'&&j.get('state')==='sending'){tx.update(job,{state:'held',holdReason:'conversation_automation_paused',finishedAt:stamp()});tx.update(pilot,{state:'held',finishedAt:stamp()});}});return false;}
 let outbound:string|null=null;try{const x=await provider.sendReply({messaging_product:'whatsapp',recipient_type:'individual',to:lease.to,type:'text',text:{body:lease.body,preview_url:false}});if(wamid(x))outbound=x;}catch{ /* no repeat after uncertain provider response */ }
 await db.runTransaction(async tx=>{
  const [p,j]=await Promise.all([tx.get(pilot),tx.get(job)]),st=p.data(),q=j.data();if(st?.reservationId!==lease.reservationId||st?.state!=='reply_sending'||q?.state!=='sending')return;
  if(!outbound){tx.update(job,{state:'uncertain',finishedAt:stamp()});tx.update(pilot,{state:'uncertain',finishedAt:stamp()});return;}
  const conv=convRef(db,scope,lease.to),msg=conv.collection('messages').doc(sha(scope.phoneNumberId+':'+outbound)),[c,m]=await Promise.all([tx.get(conv),tx.get(msg)]);
  if(m.exists){tx.update(job,{state:'uncertain',finishedAt:stamp()});tx.update(pilot,{state:'uncertain',finishedAt:stamp()});return;}
  const now=clock();tx.create(msg,{wamid:outbound,direction:'outbound',type:'text',status:'sent',phoneNumberId:scope.phoneNumberId,waId:lease.to,privateGraphPilotReplyId:jobId,content:{type:'text',text:lease.body},messageAt:Timestamp.fromMillis(now),createdAt:stamp()});
  if(c.exists&&(!c.data()?.lastMessageAt||c.data()!.lastMessageAt.toMillis()<=now))tx.update(conv,{lastMessageAt:Timestamp.fromMillis(now),lastMessageDirection:'outbound',lastMessagePreview:lease.body.slice(0,180),updatedAt:stamp()});
  tx.update(job,{state:'complete',finishedAt:stamp()});tx.update(pilot,{state:'complete',finishedAt:stamp()});
 });return !!outbound;
}
async function boundedJson(response:Response){
 if(!response.ok||!response.body)return fail('Provider response requires review.');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>192000){await reader.cancel();return fail('Provider response requires review.');}chunks.push(r.value);}}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function providerAdapter(scope:Scope,token:string,fetcher:typeof fetch=fetch):Provider{
 return {catalogue:async template=>{
  if(!scopeOk(scope)||!token)return fail('Configured WhatsApp line requires review.');
  const url=new URL('https://graph.facebook.com/v27.0/'+scope.accountId+'/message_templates');url.searchParams.set('name',template.name);url.searchParams.set('fields','id,name,status,language,category,sub_category,components');url.searchParams.set('limit','100');
  const response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)}),result=await boundedJson(response);
  if(!Array.isArray(result.data)||result.data.length>100||result.paging?.next)return fail('Current template catalogue incomplete.');
  const rows=result.data.filter((r:Row)=>r.name===template.name&&r.language===template.language);if(rows.length!==1||String(rows[0]?.id)!==template.id)return fail('Exact approved source requires review.');return rows[0];
 },sendTemplate:async payload=>boundedJson(await fetcher('https://graph.facebook.com/v27.0/'+scope.phoneNumberId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(7000)})),sendReply:payload=>sendCtwaServiceReply(scope.phoneNumberId,payload,token,fetcher)};
}
export const manageWhatsAppPrivateGraphPilot=onCall({region:'asia-south1',cors:callableCors,serviceAccount:SERVICE,secrets:[PHONE,TOKEN],timeoutSeconds:90},async r=>{
 if(!r.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');
 const scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:PHONE.value().trim()};
 return manageCore(getFirestore(),r.auth.uid,scope,r.data,providerAdapter(scope,TOKEN.value()),getAuth(),Date.now,GRAPH_PRIVATE_REPLY_PILOT_ENABLED);
});
export const dispatchQueuedPrivateGraphReply=onDocumentCreated({document:OUTBOX+'/{jobId}',region:'asia-south1',serviceAccount:SERVICE,secrets:[PHONE,TOKEN],timeoutSeconds:60,retry:true,maxInstances:2},async e=>{
 if(!GRAPH_PRIVATE_REPLY_PILOT_ENABLED)return;
 const scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:PHONE.value().trim()};await dispatchCore(getFirestore(),e.params.jobId,scope,providerAdapter(scope,TOKEN.value()),getAuth(),Date.now);
});
/** No production bypass. The test-only adapter is exact demo project/host. */
export function privateGraphPilotEmulatorHarness(db:Firestore,auth:Pick<Auth,'getUser'|'getUserByPhoneNumber'>,provider:Provider){
 const app=getApps().find(a=>a.name==='private-graph-pilot-test'&&a.options.projectId==='demo-wa-private-graph-pilot');
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!=='demo-wa-private-graph-pilot'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18566'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:18966')return fail('Isolated private graph pilot emulator only.');
 return {manage:(actorUid:string,scope:Scope,input:Row,clock:()=>number,enabled=true)=>manageCore(db,actorUid,scope,input,provider,auth,clock,enabled),inspect:(tx:Transaction,input:GraphInbound)=>inspectCore(db,tx,input,auth),dispatch:(jobId:string,scope:Scope,clock:()=>number)=>dispatchCore(db,jobId,scope,provider,auth,clock)};
}
