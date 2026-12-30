/** Disconnected, demo-only linear keyword workflow rehearsal. Reuses the
 * existing saved draft ID/revision/fingerprint and WhatsApp inbound identity.
 * No registered trigger/callable, live configuration, enrollment or provider. */
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {FieldValue,Timestamp,getFirestore,type Firestore} from 'firebase-admin/firestore';
export const WHATSAPP_LINEAR_WORKFLOW_EXECUTION_ENABLED=false;
const PROJECT='demo-wa-linear-runtime',HOST='127.0.0.1:18563',APP='linear-workflow-runtime-test',DAY=86400000,FRESH=300000;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const digest=(s:unknown)=>hash(JSON.stringify(s));
const id=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,39}$/.test(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const phone=(x:unknown):x is string=>typeof x==='string'&&/^91[6-9]\d{9}$/.test(x);
const wamid=(x:unknown):x is string=>typeof x==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(x);
const integer=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const role=(r:Row|undefined)=>r?.status==='active'&&['owner','super_admin'].includes(r.role);
const stamp=()=>FieldValue.serverTimestamp();
const exact=(x:Row,ks:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Definition={name:string;trigger:{kind:'keyword';match:string;template:''};requireConsent:boolean;steps:Array<{kind:'reply_text'|'add_tag';value:string;language:''}>};
const clean=(s:unknown,max:number)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
const normalized=(s:string)=>s.trim().toLocaleLowerCase('en-IN');
const stop=(s:string)=>['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(normalized(s));
const reserved=(s:string)=>/^ww owner inr1 test\b/i.test(s)||/^ww_test_/i.test(s)||stop(s);
const scopeOk=(s:Scope)=>!!s&&id(s.accountId)&&id(s.phoneNumberId);
const scopeKey=(s:Scope)=>digest(['linear-workflow-demo-v1',s.accountId,s.phoneNumberId]);
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const cId=(line:string,waId:string)=>hash(line+':'+waId),mId=(line:string,w:string)=>hash(line+':'+w);
const fail=(s:string):never=>{throw Error(s);};
function demo(db:Firestore){
 const a=getApps().find(a=>a.name===APP&&a.options.projectId===PROJECT);
 if(!a||getFirestore(a)!==db||process.env.GCLOUD_PROJECT!==PROJECT||process.env.FIRESTORE_EMULATOR_HOST!==HOST)fail('Isolated linear rehearsal only.');
}
export function readLinearDefinition(raw:unknown):Definition|null{
 const d=raw as Row;
 if(!exact(d,['name','trigger','requireConsent','steps'])||!clean(d.name,80)||typeof d.requireConsent!=='boolean'||!exact(d.trigger,['kind','match','template'])||d.trigger.kind!=='keyword'||!clean(d.trigger.match,256)||reserved(d.trigger.match)||d.trigger.template!==''||!Array.isArray(d.steps)||d.steps.length<1||d.steps.length>2)return null;
 const a=d.steps[0],b=d.steps[1];
 if(!exact(a,['kind','value','language'])||a.kind!=='reply_text'||!clean(a.value,1024)||a.language!==''||/[{}]/.test(a.value))return null;
 if(b&&(!exact(b,['kind','value','language'])||b.kind!=='add_tag'||typeof b.value!=='string'||!/^[\p{L}\p{N} _-]{1,50}$/u.test(b.value)||b.value.trim()!==b.value||b.language!==''))return null;
 return {name:d.name,trigger:{kind:'keyword',match:d.trigger.match,template:''},requireConsent:d.requireConsent,steps:d.steps.map((s:Row)=>({kind:s.kind,value:s.value,language:''}))};
}
const headCollection='whatsappLinearRehearsalHeads',versionCollection='whatsappLinearRehearsalVersions',evidenceCollection='whatsappLinearRehearsalEvidence',cursorCollection='whatsappLinearRehearsalCursors',stopCollection='whatsappLinearRehearsalStops',outboxCollection='whatsappLinearRehearsalOutbox',claimCollection='whatsappLinearRehearsalConversationClaims';
const vId=(scope:Scope,version:number)=>digest(['linear-version-v1',scopeKey(scope),version]);
export async function reviewPublishSyntheticLinear(db:Firestore,input:{scope:Scope;actorUid:string;draftId:string;draftRevision:number;expectedVersion:number;confirmedServiceReply:true;now:number}){
 demo(db);const {scope,actorUid,draftId,draftRevision,expectedVersion,now}=input;
 if(!scopeOk(scope)||!uuid(draftId)||!integer(draftRevision)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>999||input.confirmedServiceReply!==true||!integer(now)||typeof actorUid!=='string'||!actorUid||actorUid.includes('/'))return fail('Invalid exact service workflow review.');
 const ref=db.doc(headCollection+'/'+scopeKey(scope)),version=expectedVersion+1,versionRef=db.doc(versionCollection+'/'+vId(scope,version));
 return db.runTransaction(async tx=>{
  const [actor,head,original,prior]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(ref),tx.get(db.doc('whatsappWorkflowDrafts/'+draftId)),tx.get(versionRef)]);
  const saved=original.data(),definition=readLinearDefinition(saved?.definition),h=head.data();
  if(!role(actor.data())||!definition||saved?.status!=='draft'||saved.revision!==draftRevision||saved.fingerprint!==digest(definition))return fail('Original saved revision must be reviewed.');
  // This minimal path never treats a keyword as a blanket consent grant.
  if(definition.requireConsent)return fail('Verified service consent is unavailable; leave this workflow in preview.');
  if(prior.exists){const p=prior.data();if(h?.state==='synthetic_ready'&&h.version===version&&p?.draftId===draftId&&p.draftRevision===draftRevision&&p.actorUid===actorUid&&p.fingerprint===saved.fingerprint&&same(p.scope,scope))return {version,replayed:true,executionEnabled:false};return fail('Publication conflict.');}
  if(h&&(!integer(h.epoch)||h.state!=='paused'||h.version!==expectedVersion)||!h&&expectedVersion!==0)return fail('Pause current exact version first.');
  const epoch=h?h.epoch+1:1;
  tx.create(versionRef,{schema:1,mode:'synthetic_rehearsal',scope,version,epoch,actorUid,draftId,draftRevision,fingerprint:saved.fingerprint,definition,serviceReplyReviewed:true,reviewedAtMs:now,createdAt:stamp(),executionEnabled:false});
  tx.set(ref,{schema:1,mode:'synthetic_rehearsal',scope,version,epoch,versionId:vId(scope,version),state:'synthetic_ready',executionEnabled:false,updatedAt:stamp()});
  return {version,replayed:false,executionEnabled:false};
 });
}
export async function pauseSyntheticLinear(db:Firestore,scope:Scope,actorUid:string,version:number){
 demo(db);if(!scopeOk(scope)||!integer(version)||typeof actorUid!=='string'||!actorUid||actorUid.includes('/'))return fail('Invalid pause.');
 return db.runTransaction(async tx=>{const ref=db.doc(headCollection+'/'+scopeKey(scope)),[a,h]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(ref)]),v=h.data();if(!role(a.data())||!v||!same(v.scope,scope)||v.version!==version||!integer(v.epoch))return fail('Exact pause required.');if(v.state==='paused')return {paused:true,replayed:true};if(v.state!=='synthetic_ready')return fail('Unknown publication state.');tx.update(ref,{state:'paused',epoch:v.epoch+1,pausedBy:actorUid,updatedAt:stamp()});return {paused:true,replayed:false};});
}
type Event={scope:Scope;waId:string;wamid:string;conversationId:string;messageId:string;atMs:number;kind:string;text:string;referral:boolean};
function signedEvent(raw:Buffer,signature:string,secret:string,scope:Scope,now:number):Event|null{
 if(!scopeOk(scope)||!Buffer.isBuffer(raw)||raw.length>65536||!/^sha256=[a-f0-9]{64}$/.test(signature)||!secret||!integer(now))return null;
 const actual=createHmac('sha256',secret).update(raw).digest(),given=Buffer.from(signature.slice(7),'hex');if(actual.length!==given.length||!timingSafeEqual(actual,given))return null;
 let r:Row;try{r=JSON.parse(raw.toString('utf8'));}catch{return null;}
 const entries=r.entry;if(r.object!=='whatsapp_business_account'||!Array.isArray(entries)||entries.length!==1||entries[0]?.id!==scope.accountId||!Array.isArray(entries[0].changes)||entries[0].changes.length!==1)return null;
 const change=entries[0].changes[0],value=change?.value;if(change?.field!=='messages'||value?.messaging_product!=='whatsapp'||value?.metadata?.phone_number_id!==scope.phoneNumberId||!Array.isArray(value.messages)||value.messages.length!==1)return null;
 const m=value.messages[0];if(!phone(m?.from)||!wamid(m.id)||typeof m.timestamp!=='string'||!/^\d{10}$/.test(m.timestamp))return null;
 const atMs=Number(m.timestamp)*1000;if(atMs>now||atMs<=0)return null;
 const kind=String(m.type??''),text=kind==='text'&&typeof m.text?.body==='string'&&m.text.body.length<=4096?m.text.body:'';
 return {scope,waId:m.from,wamid:m.id,conversationId:cId(scope.phoneNumberId,m.from),messageId:mId(scope.phoneNumberId,m.id),atMs,kind,text,referral:m.referral!==undefined||m.context!==undefined};
}
function exactInbound(m:Row|undefined,e:Event){
 return !!m&&m.direction==='inbound'&&m.wamid===e.wamid&&m.phoneNumberId===e.scope.phoneNumberId&&m.waId===e.waId&&m.type===e.kind&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===e.atMs&&
  (e.kind!=='text'||m.content?.text===e.text)&&!m.adInquiryEvidenceId&&!m.ownerPaymentPilotEvidenceId;
}
function currentHead(h:Row|undefined,v:Row|undefined,scope:Scope){
 return !!h&&!!v&&h.schema===1&&v.schema===1&&h.mode==='synthetic_rehearsal'&&v.mode==='synthetic_rehearsal'&&h.state==='synthetic_ready'&&h.executionEnabled===false&&integer(h.epoch)&&same(h.scope,scope)&&same(v.scope,scope)&&integer(h.version)&&h.version===v.version&&h.versionId===vId(scope,v.version)&&h.epoch===v.epoch&&v.executionEnabled===false&&v.serviceReplyReviewed===true&&!!readLinearDefinition(v.definition)&&v.definition.requireConsent===false&&v.fingerprint===digest(readLinearDefinition(v.definition));
}
/** Synthetic adapter requires independently signed exact provider event and
 * exact existing inbound message record. Production must integrate after
 * signed first-insert before any writes and after existing pilot/CTWA precedence. */
export async function captureSyntheticLinear(db:Firestore,scope:Scope,raw:Buffer,signature:string,secret:string,now:number){
 demo(db);const e=signedEvent(raw,signature,secret,scope,now);if(!e)return {state:'invalid'};
 const conversation=db.doc('whatsappConversations/'+e.conversationId),event=db.doc(evidenceCollection+'/'+e.messageId),cursor=db.doc(cursorCollection+'/'+e.conversationId),stopRef=db.doc(stopCollection+'/'+e.conversationId);
 return db.runTransaction(async tx=>{
  const [msg,conv,previous,cur,stopped,adStop,invoiceStop,head]=await Promise.all([tx.get(conversation.collection('messages').doc(e.messageId)),tx.get(conversation),tx.get(event),tx.get(cursor),tx.get(stopRef),tx.get(db.doc('whatsappAdStops/'+e.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+e.conversationId)),tx.get(db.doc(headCollection+'/'+scopeKey(scope)))]);
  if(previous.exists)return {state:'duplicate'};
  const m=msg.data(),c=conv.data(),h=head.data(),p=cur.data();
  // Other routing owners must not trigger this workflow. They still advance
  // the demo cursor/STOP fence if the exact signed source message is present.
  if(!m||m.direction!=='inbound'||m.wamid!==e.wamid||m.phoneNumberId!==scope.phoneNumberId||m.waId!==e.waId||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==e.atMs||!c||c.phoneNumberId!==scope.phoneNumberId||c.waId!==e.waId)return {state:'source_unverified'};
  const newer=!p||integer(p.atMs)&&e.atMs>p.atMs,tied=!!p&&p.atMs===e.atMs&&p.messageId!==e.messageId;
  const withdrawn=e.kind==='text'&&stop(e.text)&&m.type==='text'&&m.content?.text===e.text;
  let queued=false,jobId='';
  if(!withdrawn&&!stopped.exists&&!adStop.exists&&!invoiceStop.exists&&newer&&exactInbound(m,e)&&!e.referral&&e.kind==='text'&&!reserved(e.text)&&now-e.atMs<=FRESH&&c.lastInboundAt instanceof Timestamp&&c.lastInboundAt.toMillis()===e.atMs&&h&&integer(h.version)){
   const version=(await tx.get(db.doc(versionCollection+'/'+vId(scope,h.version)))).data();
   if(currentHead(h,version,scope)&&normalized(e.text)===normalized(version!.definition.trigger.match)){
    const [actor,draft,claim]=await Promise.all([tx.get(db.doc('users/'+version!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+version!.draftId)),tx.get(db.doc(claimCollection+'/'+digest([scopeKey(scope),h.version,e.conversationId])))]);
    if(role(actor.data())&&draft.data()?.revision===version!.draftRevision&&draft.data()?.fingerprint===version!.fingerprint&&digest(readLinearDefinition(draft.data()?.definition))===version!.fingerprint&&!claim.exists){
     jobId=digest(['linear-job-v1',scopeKey(scope),h.version,e.messageId]);const job=db.doc(outboxCollection+'/'+jobId);const old=await tx.get(job);
     if(!old.exists){
      tx.create(job,{schema:1,mode:'synthetic_rehearsal',state:'queued',scope,version:h.version,epoch:h.epoch,versionId:h.versionId,conversationId:e.conversationId,messageId:e.messageId,waId:e.waId,eventAtMs:e.atMs,fingerprint:version!.fingerprint,body:version!.definition.steps[0].value,tag:version!.definition.steps[1]?.value??null,createdAt:stamp()});
      tx.create(claim.ref,{jobId,version:h.version,createdAt:stamp()});queued=true;
     }
    }
   }
  }
  if(withdrawn&&!stopped.exists)tx.create(stopRef,{schema:1,messageId:e.messageId,atMs:e.atMs,createdAt:stamp()});
  if(newer||tied)tx.set(cursor,{schema:1,scope,atMs:e.atMs,messageId:e.messageId,ambiguous:tied,updatedAt:stamp()});
  tx.create(event,{schema:1,scope,conversationId:e.conversationId,messageId:e.messageId,waIdHash:hash(e.waId),atMs:e.atMs,kind:withdrawn?'stop':e.kind,queued,createdAt:stamp()});
  return {state:withdrawn?'stopped':queued?'queued':'held',...(queued?{jobId}:{})};
 });
}
export async function claimSyntheticLinearReply(db:Firestore,jobId:string,now:number){
 demo(db);if(!hex(jobId)||!integer(now))return fail('Invalid job.');
 return db.runTransaction(async tx=>{
  const ref=db.doc(outboxCollection+'/'+jobId),job=await tx.get(ref),j=job.data();if(!j||j.schema!==1||j.mode!=='synthetic_rehearsal'||!scopeOk(j.scope)||!phone(j.waId)||!hex(j.versionId)||!hex(j.conversationId)||!hex(j.messageId)||!integer(j.version)||jobId!==digest(['linear-job-v1',scopeKey(j.scope),j.version,j.messageId]))return {state:'held'};
  if(j.state!=='queued')return {state:j.state}; // no replay body after claim
  const conv=db.doc('whatsappConversations/'+j.conversationId);
  const [head,version,c,source,cursor,stop1,stop2,stop3,evidence]=await Promise.all([tx.get(db.doc(headCollection+'/'+scopeKey(j.scope))),tx.get(db.doc(versionCollection+'/'+j.versionId)),tx.get(conv),tx.get(conv.collection('messages').doc(j.messageId)),tx.get(db.doc(cursorCollection+'/'+j.conversationId)),tx.get(db.doc(stopCollection+'/'+j.conversationId)),tx.get(db.doc('whatsappAdStops/'+j.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+j.conversationId)),tx.get(db.doc(evidenceCollection+'/'+j.messageId))]);
  const v=version.data(),h=head.data(),cData=c.data(),s=source.data(),p=cursor.data(),e=evidence.data();
  let good=currentHead(h,v,j.scope)&&j.version===h?.version&&j.epoch===h?.epoch&&j.fingerprint===v?.fingerprint&&j.body===v?.definition.steps[0].value&&j.tag===(v?.definition.steps[1]?.value??null)&&j.conversationId===cId(j.scope.phoneNumberId,j.waId)&&s?.direction==='inbound'&&wamid(s.wamid)&&mId(j.scope.phoneNumberId,s.wamid)===j.messageId&&s?.phoneNumberId===j.scope.phoneNumberId&&s?.waId===j.waId&&s?.type==='text'&&!s.adInquiryEvidenceId&&!s.ownerPaymentPilotEvidenceId&&typeof s.content?.text==='string'&&normalized(s.content.text)===normalized(v?.definition.trigger.match??'')&&s.messageAt instanceof Timestamp&&s.messageAt.toMillis()===j.eventAtMs&&e?.queued===true&&e.waIdHash===hash(j.waId)&&e.atMs===j.eventAtMs&&same(e.scope,j.scope)&&same(p?.scope,j.scope)&&p?.messageId===j.messageId&&p?.atMs===j.eventAtMs&&p?.ambiguous===false&&cData?.phoneNumberId===j.scope.phoneNumberId&&cData?.waId===j.waId&&cData?.lastInboundAt instanceof Timestamp&&cData.lastInboundAt.toMillis()===j.eventAtMs&&now>=j.eventAtMs&&now-j.eventAtMs<DAY&&!stop1.exists&&!stop2.exists&&!stop3.exists;
  if(good){const [a,d]=await Promise.all([tx.get(db.doc('users/'+v!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+v!.draftId))]);good=role(a.data())&&d.data()?.revision===v!.draftRevision&&d.data()?.fingerprint===v!.fingerprint&&digest(readLinearDefinition(d.data()?.definition))===v!.fingerprint;}
  if(!good){tx.update(ref,{state:'held',updatedAt:stamp()});return {state:'held'};}
  tx.update(ref,{state:'send_reserved',reservationAtMs:now,updatedAt:stamp()});
  return {state:'send_reserved',payload:{messaging_product:'whatsapp',recipient_type:'individual',to:j.waId,type:'text',text:{body:j.body,preview_url:false}}};
 });
}
/** Only a synthetic response can settle. Timeout/malformed/foreign recipient
 * remains uncertain, never requeued. The same tag is applied once only after
 * exact mock acceptance; pause/STOP fences suppress tag even if acceptance won. */
export async function settleSyntheticLinearReply(db:Firestore,jobId:string,response:unknown,now:number){
 demo(db);if(!hex(jobId)||!integer(now))return fail('Invalid receipt.');
 return db.runTransaction(async tx=>{
  const ref=db.doc(outboxCollection+'/'+jobId),snap=await tx.get(ref),j=snap.data();
  if(!j||j.mode!=='synthetic_rehearsal'||j.state!=='send_reserved'||!integer(j.reservationAtMs)||now<j.reservationAtMs||!scopeOk(j.scope)||!phone(j.waId)||!hex(j.versionId)||!hex(j.conversationId)||!hex(j.messageId)||!integer(j.version)||jobId!==digest(['linear-job-v1',scopeKey(j.scope),j.version,j.messageId]))return {state:j?.state??'held'};
  const r=response as Row,w=r?.messages?.[0]?.id;
  const accepted=r?.messaging_product==='whatsapp'&&Array.isArray(r.contacts)&&r.contacts.length===1&&r.contacts[0]?.wa_id===j.waId&&Array.isArray(r.messages)&&r.messages.length===1&&wamid(w);
  if(!accepted){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});return {state:'send_unknown'};}
  const conv=db.doc('whatsappConversations/'+j.conversationId),message=conv.collection('messages').doc(mId(j.scope.phoneNumberId,w));
  const binding=db.doc('whatsappLinearRehearsalAccepted/'+mId(j.scope.phoneNumberId,w));
  const [old,c,head,s1,s2,s3,version,priorBinding]=await Promise.all([tx.get(message),tx.get(conv),tx.get(db.doc(headCollection+'/'+scopeKey(j.scope))),tx.get(db.doc(stopCollection+'/'+j.conversationId)),tx.get(db.doc('whatsappAdStops/'+j.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+j.conversationId)),tx.get(db.doc(versionCollection+'/'+j.versionId)),tx.get(binding)]);
  if(old.exists||priorBinding.exists){tx.update(ref,{state:'send_unknown',updatedAt:stamp()});return {state:'send_unknown'};}
  const v=version.data();let active=currentHead(head.data(),v,j.scope)&&head.data()?.version===j.version&&head.data()?.epoch===j.epoch&&!s1.exists&&!s2.exists&&!s3.exists&&c.data()?.phoneNumberId===j.scope.phoneNumberId&&c.data()?.waId===j.waId&&now>=j.eventAtMs&&now-j.eventAtMs<DAY;
  if(active){const [a,d]=await Promise.all([tx.get(db.doc('users/'+v!.actorUid)),tx.get(db.doc('whatsappWorkflowDrafts/'+v!.draftId))]);active=role(a.data())&&d.data()?.revision===v!.draftRevision&&d.data()?.fingerprint===v!.fingerprint&&digest(readLinearDefinition(d.data()?.definition))===v!.fingerprint;}
  const tags=c.data()?.tags??[];const tagApplied=active&&typeof j.tag==='string'&&Array.isArray(tags)&&tags.every(x=>typeof x==='string')&&tags.length<=20&&(tags.includes(j.tag)||tags.length<20);
  tx.create(binding,{jobId,conversationId:j.conversationId,scope:j.scope,createdAt:stamp()});
  tx.create(message,{wamid:w,direction:'outbound',type:'text',content:{type:'text',text:j.body},status:'sent',phoneNumberId:j.scope.phoneNumberId,waId:j.waId,messageAt:Timestamp.fromMillis(now),linearRehearsalJobId:jobId,createdAt:stamp()});
  if(tagApplied)tx.update(conv,{tags:FieldValue.arrayUnion(j.tag),updatedAt:stamp()});
  tx.update(ref,{state:'accepted',outboundWamid:w,tagApplied,updatedAt:stamp()});return {state:'accepted',tagApplied};
 });
}
