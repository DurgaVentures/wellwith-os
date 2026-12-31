/** Shared, payment-independent owner possession challenge. Private Firestore only.
 * Inbound capture MUST be called solely inside the authenticated configured-line
 * webhook transaction. No provider requests, customer replies or callable exports.
 * One scope slot serializes visual and marketing pilots. */
import {createHash,randomBytes} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {currentPrivateOwnerAuth,type PrivateOwnerAuthReader,type PrivateOwnerScope} from './privateOwnerPilotProof.js';
import {automationEventAllowed,readAutomationControl} from './conversationAutomationControl.js';
type Row=Record<string,any>;
export type OwnerChallengePurpose='visual_workflow_pilot'|'marketing_messages_pilot';
type Scope=PrivateOwnerScope;
type Identity={scope:Scope;actorUid:string;purpose:OwnerChallengePurpose;now:number;auth:PrivateOwnerAuthReader};
export type OwnerSignedProof={schema:1;challengeId:string;purpose:OwnerChallengePurpose;scope:Scope;ownerUid:string;ownerRevision:string;recipientHash:string;conversationId:string;sourceMessageId:string;sourceAtMs:number;automationRevision:number;consumedAtMs:number;expiresAtMs:number};
// Dormant until dedicated owner review/arm and send-time guards are integrated.
export const OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED:boolean=true;
const TTL=5*60000, PILOT=15*60000, fresh=5*60000;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex'),hash=(v:unknown)=>sha(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const scopeOk=(s:Scope)=>s?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(s.phoneNumberId);
const same=(a:Row|undefined,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const purposeOk=(x:unknown):x is OwnerChallengePurpose=>x==='visual_workflow_pilot'||x==='marketing_messages_pilot';
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const prefix='WW OWNER VERIFY ';
const bodyPattern=/^WW OWNER VERIFY [a-f0-9]{32}$/;
const stamp=()=>FieldValue.serverTimestamp();
const rev=(s:DocumentSnapshot)=>s.updateTime?sha(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const absent=(s:unknown)=>s===undefined||s===null||typeof s==='string'&&!s.trim();
const mobile=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let p=x.replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(p.length===11&&p.startsWith('0'))p=p.slice(1);return /^[6-9]\d{9}$/.test(p)?'91'+p:'';};
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(s);
const proofDigest=(p:OwnerSignedProof)=>hash([p.schema,p.challengeId,p.purpose,p.scope.accountId,p.scope.phoneNumberId,p.ownerUid,p.ownerRevision,p.recipientHash,p.conversationId,p.sourceMessageId,p.sourceAtMs,p.automationRevision,p.consumedAtMs,p.expiresAtMs]);
const lineKey=(s:Scope)=>hash(['owner-signed-challenge-v1',s.accountId,s.phoneNumberId]);
const slotPath=(s:Scope)=>'whatsappOwnerSignedChallengeSlots/'+lineKey(s);
const receiptPath=(c:string)=>'whatsappOwnerSignedChallengeReceipts/'+c;
const heldPath=(id:string)=>'whatsappOwnerSignedChallengeHeldEvents/'+id;
export function isOwnerSignedChallengeText(message:Row){return message?.type==='text'&&typeof message.text?.body==='string'&&bodyPattern.test(message.text.body);}
async function identity(db:Firestore,tx:Transaction,input:Identity){
 if(!scopeOk(input.scope)||!uid(input.actorUid)||!purposeOk(input.purpose)||!positive(input.now))return fail('Exact owner test scope required.');
 const [user,staff]=await Promise.all([tx.get(db.doc('users/'+input.actorUid)),tx.get(db.collection('users').select('phone','mobile','role','status').limit(1001))]);
 const p=user.data();if(p?.status!=='active'||p.role!=='super_admin')throw new HttpsError('permission-denied','Only an active Super Admin can verify an owner test.');
 const recipient=mobile(absent(p.phone)?p.mobile:p.phone);
 if(!recipient||!absent(p.mobile)&&mobile(p.mobile)!==recipient||staff.size>1000||staff.docs.some(x=>x.id!==input.actorUid&&[mobile(x.data().phone),mobile(x.data().mobile)].includes(recipient))||!await currentPrivateOwnerAuth(input.auth,input.actorUid,recipient))return fail('Unique current Super Admin phone and Authentication required.');
 return {ownerUid:input.actorUid,ownerRevision:rev(user),recipient,recipientHash:sha(recipient),conversationId:sha(input.scope.phoneNumberId+':'+recipient)};
}
/** Existing route fences. Historic ctwaTracked alone is NOT a competing order;
 * an OFF gate must be positively verified, and current queues/order context empty.
 * Ambiguous/unknown pending state is held rather than guessed. */
async function safeContext(db:Firestore,tx:Transaction,scope:Scope,cid:string,recipient:string,now:number,own?:OwnerSignedProof){
 const paths=['whatsappConversations/'+cid,'whatsappWorkflowRuntime/adInquiryEvidence','whatsappWorkflowRuntime/crmLead','whatsappAdOrderStates/'+cid,'whatsappGenericWelcomeStates/'+cid,'whatsappOwnerVerificationPilot/one-live-inr-v1','whatsappOwnerPaymentVerifications/one-live-inr-v1','whatsappLinearWorkflowActivations/'+hash(['linear-scope-v1',scope.accountId,scope.phoneNumberId]),'whatsappPrivateGraphPilots/'+hash(['private-graph-pilot-v1',scope.accountId,scope.phoneNumberId]),'automationWorkflowRuntime/'+hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),...['automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops','whatsappOrderServiceStops','whatsappPrivateGraphPilotStops'].map(x=>x+'/'+cid)];
 const [rows,control]=await Promise.all([Promise.all(paths.map(p=>tx.get(db.doc(p)))),readAutomationControl(db,tx,cid)]);
 const [conv,gate,crmGate,order,generic,payPilot,pay,linear,graph,visual,...stops]=rows;
 const c=conv.data(),g=gate.data(),o=order.data(),w=generic.data(),p=payPilot.data(),r=pay.data(),l=linear.data(),gr=graph.data(),v=visual.data();
 // Missing legacy CRM runtime is disabled in its existing capture function; an existing malformed/enabled gate is held.
 if(crmGate.exists&&crmGate.get('enabled')!==false)return null;
 if(stops.some(s=>s.exists)||control.mode!=='running'||c&&(c.waId!==recipient||c.phoneNumberId!==scope.phoneNumberId)||g?.enabled!==false||g.prepaidEnabled!==false)return null;
 if([o,w].some(x=>x?.pendingReplyHash))return null;
 // Historical terminal/neutral CTWA records may remain. Address/quote/order
 // stages require explicit review, not clearing old customer order state.
 if(o&&!['welcome','finished','completed','cancelled','stopped','transferred'].includes(o.stage))return null;
 if(w&&!['welcome','transferred','stopped','completed'].includes(w.stage))return null;
 if(p&&p.recipient===recipient&&(!['pay_sent','confirm_send_held','pay_send_held','create_held'].includes(p.state)||r?.state!=='verified_capture'&&p.state==='pay_sent'))return null;
 if(l?.enabled===true&&(!positive(l.expiresAtMs)||l.expiresAtMs>now))return null;
 if(gr&&gr.recipient===recipient&&(!['held','completed','expired'].includes(gr.state)&&(!positive(gr.expiresAtMs)||gr.expiresAtMs>now)||['issuing','reply_sending','send_unknown','reply_unknown'].includes(gr.state)))return null;
 if(v?.enabled===true&&(!positive(v.expiresAtMs)||v.expiresAtMs>now)&&!(own?.purpose==='visual_workflow_pilot'&&v.ownerChallengeId===own.challengeId))return null;
 const queues=await Promise.all(['whatsappAdOrderOutbox','whatsappLinearWorkflowOutbox'].map(n=>tx.get(db.collection(n).where('conversationId','==',cid).limit(101))));
 if(queues.some(q=>q.size>100||q.docs.some(d=>!['accepted','held','cancelled','ignored','expired','completed','sent','delivered','read'].includes(d.get('state'))&&!(own?.purpose==='visual_workflow_pilot'&&d.get('mode')==='visual_graph_v1'&&d.get('epoch')===v?.epoch&&v?.ownerChallengeId===own.challengeId&&['queued','reserved','send_reserved','media_reserved','media_uploading','sending','awaiting_provider'].includes(d.get('state'))))))return null;
 return {conversation:c,control};
}
export async function issueOwnerSignedChallenge(db:Firestore,tx:Transaction,input:Identity){
 const owner=await identity(db,tx,input),slot=db.doc(slotPath(input.scope)),old=(await tx.get(slot)).data();
 const ctx=await safeContext(db,tx,input.scope,owner.conversationId,owner.recipient,input.now);
 if(!ctx)return fail('Owner conversation is paused, stopped or has competing order/send activity.');
 if(old&&(!positive(old.expiresAtMs)||old.expiresAtMs>input.now))return fail('An owner test or verification is already pending; wait for expiry.');
 const challengeText=prefix+randomBytes(16).toString('hex'),challengeId=hash([lineKey(input.scope),input.actorUid,input.purpose,challengeText]);
 const expiresAtMs=input.now+TTL;
 tx.set(slot,{schema:1,state:'issued',scope:input.scope,purpose:input.purpose,challengeId,ownerUid:owner.ownerUid,ownerRevision:owner.ownerRevision,recipient:owner.recipient,recipientHash:owner.recipientHash,conversationId:owner.conversationId,nonceHash:sha(challengeText),issuedAtMs:input.now,expiresAtMs,automationRevision:ctx.control.revision,createdAt:stamp()});
 return {challengeId,challengeText,ownerPhoneLast4:owner.recipient.slice(-4),expiresAtMs};
}
export type OwnerChallengeCapture={challengeId:string;slotPath:string;sourceMessageId:string;sourceAtMs:number;blocked?:true;replay?:true;heldMarker?:{scope:Scope;recipientHash:string;nonceHash:string}};
type Inbound={scope:Scope;accountId:unknown;phoneNumberId:string;waId:string;conversationId:string;messageId:string;wamid:string;message:Row;now:number;claimedByOther:boolean};
export async function inspectSignedOwnerChallenge(db:Firestore,tx:Transaction,i:Inbound):Promise<OwnerChallengeCapture|null>{
 if(!isOwnerSignedChallengeText(i.message)||!scopeOk(i.scope)||i.accountId!==i.scope.accountId||i.phoneNumberId!==i.scope.phoneNumberId||!wamid(i.wamid)||i.message.from!==i.waId||i.message.id!==i.wamid||i.messageId!==sha(i.phoneNumberId+':'+i.wamid)||i.conversationId!==sha(i.phoneNumberId+':'+i.waId)||i.message.referral!==undefined||i.message.context!==undefined||i.claimedByOther||!positive(i.now)||typeof i.message.timestamp!=='string'||!/^\d{10}$/.test(i.message.timestamp))return null;
 const at=Number(i.message.timestamp)*1000,ref=slotPath(i.scope),[slot,held]=await Promise.all([tx.get(db.doc(ref)),tx.get(db.doc(heldPath(i.messageId)))]),s=slot.data(),h=held.data();
 // Preserve a held exact owner nonce across Meta duplicate delivery, slot expiry
 // or a newer challenge. Match every signed source identity; never suppress an
 // unrelated or mismatched message just because its text resembles the code.
 if(h?.schema===1&&same(h.scope,i.scope)&&h.sourceMessageId===i.messageId&&h.sourceAtMs===at&&h.recipientHash===sha(i.waId)&&h.nonceHash===sha(i.message.text.body)&&hex(h.challengeId))return {challengeId:h.challengeId,slotPath:ref,sourceMessageId:i.messageId,sourceAtMs:at,blocked:true,replay:true};
 if(!s||s.schema!==1||s.state!=='issued'||!same(s.scope,i.scope)||!purposeOk(s.purpose)||!hex(s.challengeId)||!hex(s.ownerRevision)||s.recipient!==i.waId||s.recipientHash!==sha(i.waId)||s.conversationId!==i.conversationId||s.nonceHash!==sha(i.message.text.body)||!positive(s.issuedAtMs)||s.expiresAtMs!==s.issuedAtMs+TTL||at<=s.issuedAtMs||at>i.now||i.now-at>fresh||i.now>=s.expiresAtMs)return null;
 const ctx=await safeContext(db,tx,i.scope,i.conversationId,i.waId,i.now);
 if(!ctx||ctx.control.revision!==s.automationRevision||!automationEventAllowed(ctx.control,at)||ctx.conversation?.lastInboundAt instanceof Timestamp&&ctx.conversation.lastInboundAt.toMillis()>=at)return {challengeId:s.challengeId,slotPath:ref,sourceMessageId:i.messageId,sourceAtMs:at,blocked:true,heldMarker:{scope:i.scope,recipientHash:sha(i.waId),nonceHash:sha(i.message.text.body)}};
 // Exact signed ingress captured atomically with its ordinary history message.
 return {challengeId:s.challengeId,slotPath:ref,sourceMessageId:i.messageId,sourceAtMs:at};
}
export function writeSignedOwnerChallenge(db:Firestore,tx:Transaction,p:OwnerChallengeCapture){
 if(p.blocked){if(p.replay)return;if(!p.heldMarker)throw Error('Held owner nonce evidence unavailable');tx.create(db.doc(heldPath(p.sourceMessageId)),{schema:1,...p.heldMarker,challengeId:p.challengeId,sourceMessageId:p.sourceMessageId,sourceAtMs:p.sourceAtMs,heldAt:stamp(),heldReason:'competing_or_changed_owner_context'});tx.update(db.doc(p.slotPath),{state:'held',heldAt:stamp(),heldReason:'competing_or_changed_owner_context'});return;}
 tx.update(db.doc(p.slotPath),{state:'captured',sourceMessageId:p.sourceMessageId,sourceAtMs:p.sourceAtMs,capturedAt:stamp()});
}
export async function consumeOwnerSignedChallenge(db:Firestore,tx:Transaction,input:Identity&{challengeId:string}):Promise<OwnerSignedProof>{
 if(!hex(input.challengeId))return fail('Invalid owner verification.');
 const o=await identity(db,tx,input),slot=db.doc(slotPath(input.scope)),receipt=db.doc(receiptPath(input.challengeId));
 const [ss,prior]=await Promise.all([tx.get(slot),tx.get(receipt)]),s=ss.data();
 if(s?.state==='held'&&s.challengeId===input.challengeId&&s.ownerUid===o.ownerUid&&s.purpose===input.purpose)return fail('Owner verification held because of competing automation or changed context. Wait for the code to expire.');
 if(prior.exists||!s||s.schema!==1||s.state!=='captured'||s.challengeId!==input.challengeId||s.ownerUid!==o.ownerUid||s.ownerRevision!==o.ownerRevision||s.recipientHash!==o.recipientHash||s.recipient!==o.recipient||s.conversationId!==o.conversationId||s.purpose!==input.purpose||!same(s.scope,input.scope)||!positive(s.issuedAtMs)||s.expiresAtMs!==s.issuedAtMs+TTL||s.expiresAtMs<=input.now||!positive(s.sourceAtMs)||s.sourceAtMs<=s.issuedAtMs||s.sourceAtMs>input.now||!hex(s.sourceMessageId))return fail('Send the fresh verification code from your own WhatsApp number first.');
 const [ctx,source]=await Promise.all([safeContext(db,tx,input.scope,o.conversationId,o.recipient,input.now),tx.get(db.doc('whatsappConversations/'+o.conversationId+'/messages/'+s.sourceMessageId))]);
 const m=source.data();
 if(!ctx||ctx.control.revision!==s.automationRevision||!automationEventAllowed(ctx.control,s.sourceAtMs)||!(ctx.conversation?.lastInboundAt instanceof Timestamp)||ctx.conversation.lastInboundAt.toMillis()!==s.sourceAtMs||ctx.conversation.lastMessageDirection!=='inbound'||!m||m.ownerSignedChallengeId!==s.challengeId||m.direction!=='inbound'||m.type!=='text'||m.waId!==o.recipient||m.phoneNumberId!==input.scope.phoneNumberId||!wamid(m.wamid)||sha(input.scope.phoneNumberId+':'+m.wamid)!==source.id||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==s.sourceAtMs||typeof m.content?.text!=='string'||sha(m.content.text)!==s.nonceHash)return fail('Exact signed owner message or current conversation unavailable.');
 const proof:OwnerSignedProof={schema:1,challengeId:s.challengeId,purpose:input.purpose,scope:input.scope,ownerUid:o.ownerUid,ownerRevision:o.ownerRevision,recipientHash:o.recipientHash,conversationId:o.conversationId,sourceMessageId:s.sourceMessageId,sourceAtMs:s.sourceAtMs,automationRevision:s.automationRevision,consumedAtMs:input.now,expiresAtMs:input.now+PILOT};
 tx.create(receipt,{proof,proofDigest:proofDigest(proof),createdAt:stamp()});
 tx.update(slot,{state:'consumed',consumedAtMs:input.now,expiresAtMs:proof.expiresAtMs,updatedAt:stamp()});
 return proof;
}
/** Owner-only caller projects exact held verification without recipient or nonce. */
export async function readOwnerSignedChallengeState(db:Firestore,tx:Transaction,input:{scope:Scope;actorUid:string;challengeId:string;purpose:OwnerChallengePurpose}){
 if(!scopeOk(input.scope)||!uid(input.actorUid)||!hex(input.challengeId)||!purposeOk(input.purpose))return {state:'not_started'};
 const s=(await tx.get(db.doc(slotPath(input.scope)))).data();
 return s?.schema===1&&same(s.scope,input.scope)&&s.ownerUid===input.actorUid&&s.challengeId===input.challengeId&&s.purpose===input.purpose&&s.state==='held'?{state:'verification_held',reason:'competing_or_changed_owner_context'}:{state:'not_started'};
}
export async function readOwnerSignedChallengeCurrent(db:Firestore,tx:Transaction,input:{scope:Scope;proof:OwnerSignedProof;now:number;auth:PrivateOwnerAuthReader;purpose:OwnerChallengePurpose}){
 const {proof:p,scope,now,purpose}=input;
 if(!p||p.schema!==1||p.purpose!==purpose||!same(p.scope,scope)||!hex(p.challengeId)||!hex(p.sourceMessageId)||!positive(p.consumedAtMs)||p.expiresAtMs!==p.consumedAtMs+PILOT||now<p.consumedAtMs||now>=p.expiresAtMs)return null;
 try{
  const o=await identity(db,tx,{scope,actorUid:p.ownerUid,purpose,now,auth:input.auth});
  if(o.ownerRevision!==p.ownerRevision||o.recipientHash!==p.recipientHash||o.conversationId!==p.conversationId)return null;
  const [slot,receipt,ctx,source]=await Promise.all([tx.get(db.doc(slotPath(scope))),tx.get(db.doc(receiptPath(p.challengeId))),safeContext(db,tx,scope,o.conversationId,o.recipient,now,p),tx.get(db.doc('whatsappConversations/'+o.conversationId+'/messages/'+p.sourceMessageId))]);
  const s=slot.data(),r=receipt.data(),m=source.data();
  if(!s||s.challengeId!==p.challengeId||s.state!=='consumed'||s.expiresAtMs!==p.expiresAtMs||s.ownerUid!==p.ownerUid||s.purpose!==purpose||!r||r.proofDigest!==proofDigest(p)||!r.proof||proofDigest(r.proof)!==r.proofDigest||!ctx||ctx.control.revision!==p.automationRevision||!automationEventAllowed(ctx.control,p.sourceAtMs)||!m||m.ownerSignedChallengeId!==p.challengeId||m.direction!=='inbound'||m.type!=='text'||m.phoneNumberId!==scope.phoneNumberId||m.waId!==o.recipient||!wamid(m.wamid)||sha(scope.phoneNumberId+':'+m.wamid)!==source.id||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==p.sourceAtMs||typeof m.content?.text!=='string'||sha(m.content.text)!==s.nonceHash)return null;
  if(purpose==='marketing_messages_pilot'){
   // The exact nonce must remain the current message for this one-shot test.
   // A same-second signed STOP or manual activity may share lastInboundAt;
   // a single-field range with limit(2) detects another message without a
   // composite index or requiring the owner's complete historical inbox.
   if(!(ctx.conversation?.lastInboundAt instanceof Timestamp)||ctx.conversation.lastInboundAt.toMillis()!==p.sourceAtMs||ctx.conversation.lastMessageDirection!=='inbound')return null;
   const current=await tx.get(db.collection('whatsappConversations/'+o.conversationId+'/messages').where('messageAt','>=',Timestamp.fromMillis(p.sourceAtMs)).limit(2));
   if(current.size!==1||current.docs[0].id!==p.sourceMessageId)return null;
  }
  return {recipient:o.recipient,conversationId:o.conversationId};
 }catch{return null;}
}
