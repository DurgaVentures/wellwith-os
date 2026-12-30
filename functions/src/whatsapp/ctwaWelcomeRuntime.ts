import {readAutomationControl,automationEventAllowed,automationRevisionAllowed,recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
import {acceptedGenericReplyButtons,greetingPayload,type GreetingPin} from './greetingModel.js';
import {readPinnedGreeting} from './greetingConfiguration.js';
import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {servicePayload,BUTTONS} from './ctwaPrepaidConversationPlan.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const line=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,31}$/.test(x);
const wa=(x:unknown):x is string=>typeof x==='string'&&/^91[6-9]\d{9}$/.test(x);
const wamid=(x:unknown):x is string=>typeof x==='string'&&/^wamid\.[^\s/]{1,506}$/.test(x);
const ms=(x:unknown)=>x instanceof Timestamp?x.toMillis():null;
const active=(x:any)=>x?.status==='active'&&['owner','super_admin'].includes(x.role);
const scopePath='whatsappWorkflowRuntime/adInquiryEvidence';
const info='Sea Buckthorn product information: our team can help with details. / ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.';
const team='Our team will help you here. / ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.';
const orderHeld='We received your Order Now request. Automatic ordering is temporarily unavailable. Our team can help you complete your order here. / ನಿಮ್ಮ ಆದೇಶವನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.';
type Scope={accountId:string;phoneNumberId:string;version:number;enabledAtMs:number;enabledBy:string};
type Neutral={mode:'business_welcome_v1';accountId:string;phoneNumberId:string;version:number;waId:string;conversationId:string;revision:number;stage:'welcome'|'team'|'order_team'|'stopped'|'transferred';lastInboundId:string;lastInboundMs:number;pendingReplyHash:string|null;lastOutboundWamid:string;lastOutboundAtMs:number|null;lastOutboundReplyHash:string|null;genericGreetingPin?:GreetingPin};
export function readGreetingScope(x:any):Scope|null{
 const at=ms(x?.enabledAt);
 return x?.enabled===true&&x.accountId===WHATSAPP_BUSINESS_ACCOUNT_ID&&line(x.phoneNumberId)&&Number.isSafeInteger(x.version)&&x.version>0&&id(x.enabledBy)&&at!==null?{accountId:x.accountId,phoneNumberId:x.phoneNumberId,version:x.version,enabledAtMs:at,enabledBy:x.enabledBy}:null;
}
function evidenceMatches(e:any,m:any,c:any,g:Scope,conversationId:string,messageId:string,now:number){
 return e?.source==='signed_whatsapp_webhook'&&e.accountId===g.accountId&&e.phoneNumberId===g.phoneNumberId&&e.gateVersion===g.version&&e.messageId===messageId&&e.conversationId===conversationId&&wa(m?.waId)&&e.waIdHash===hash(m.waId)&&m.direction==='inbound'&&m.adInquiryEvidenceId===messageId&&m.phoneNumberId===g.phoneNumberId&&wamid(m.wamid)&&hash(g.phoneNumberId+':'+m.wamid)===messageId&&hash(g.phoneNumberId+':'+m.waId)===conversationId&&c?.waId===m.waId&&c.ctwaLatestInboundId===messageId&&ms(m.messageAt)===e.eventAtMs&&Number.isSafeInteger(e.eventAtMs)&&e.eventAtMs>=g.enabledAtMs&&e.eventAtMs<=now&&now-e.eventAtMs<86400000;
}
function enqueue(db:Firestore,tx:Transaction,s:Neutral,body:string,buttons:readonly (keyof typeof BUTTONS)[],stage:Neutral['stage'],initialPayload?:ReturnType<typeof greetingPayload>){
 const n={...s,revision:s.revision+1,stage,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null} as Neutral,payload=initialPayload??servicePayload(s.waId,body,buttons),replyHash=hash(JSON.stringify(['business_welcome_v1',n.conversationId,n.revision,payload]));
 n.pendingReplyHash=replyHash;tx.set(db.doc('whatsappGenericWelcomeStates/'+n.conversationId),n);
 tx.create(db.doc('whatsappAdOrderOutbox/'+replyHash),{mode:'business_welcome_v1',conversationId:n.conversationId,messageId:n.lastInboundId,revision:n.revision,replyHash,payload,stage:n.stage,gateVersion:n.version,state:'queued',createdAt:FieldValue.serverTimestamp()});
 return 'queued' as const;
}
/** Independent signed greeting. No CRM/customer/product/payment reads or mutations. */
export async function prepareGenericWelcome(db:Firestore,conversationId:string,messageId:string,phone:string,now=Date.now()){
 if(!hex(conversationId)||!hex(messageId)||!line(phone))return 'ignored';
 return db.runTransaction(async tx=>{
 const conv=db.doc('whatsappConversations/'+conversationId),state=db.doc('whatsappGenericWelcomeStates/'+conversationId),run=db.doc('whatsappAdOrderRuns/'+messageId);
 const [raw,c,m,e,s,order,prior,stop,invoiceStop]=await Promise.all([tx.get(db.doc(scopePath)),tx.get(conv),tx.get(conv.collection('messages').doc(messageId)),tx.get(db.doc('whatsappAdInboundEvidence/'+messageId)),tx.get(state),tx.get(db.doc('whatsappAdOrderStates/'+conversationId)),tx.get(run),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId))]);
 const g=readGreetingScope(raw.data()),ev=e.data(),msg=m.data(),cd=c.data();
 const automation=await readAutomationControl(db,tx,conversationId);if(msg?.automationSuppressed===true||!automationRevisionAllowed(automation,msg?.automationControlRevision,ev?.eventAtMs))return 'ignored';
 if(order.exists)return 'order';
 if(s.exists)return 'neutral';
 if(prior.exists||!g||g.phoneNumberId!==phone||ev?.genericWelcomeSession!==true||!['order_text','other'].includes(ev.kind)||!evidenceMatches(ev,msg,cd,g,conversationId,messageId,now)||stop.exists||invoiceStop.exists||cd?.lastMessageDirection!=='inbound'||ms(cd?.lastMessageAt)!==ev.eventAtMs)return 'ignored';
 if(!active((await tx.get(db.doc('users/'+g.enabledBy))).data()))return 'ignored';
 const definition=await readPinnedGreeting(db,tx,g,ev.genericGreetingPin);if(!definition)return 'ignored';
 const n:Neutral={...(ev.genericGreetingPin!==undefined?{genericGreetingPin:ev.genericGreetingPin}:{}),mode:'business_welcome_v1',accountId:g.accountId,phoneNumberId:phone,version:g.version,waId:msg!.waId,conversationId,revision:0,stage:'welcome',lastInboundId:messageId,lastInboundMs:ev.eventAtMs,pendingReplyHash:null,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null};
 enqueue(db,tx,n,definition.body,[],'welcome',greetingPayload(n.waId,definition));
 tx.create(run,{conversationId,messageId,result:'business_welcome_queued',createdAt:FieldValue.serverTimestamp()});
 return 'neutral';
 });
}
export async function readGenericChoice(db:Firestore,tx:Transaction,conversationId:string,messageId:string,phone:string,now:number){
 const conv=db.doc('whatsappConversations/'+conversationId),ref=db.doc('whatsappGenericWelcomeStates/'+conversationId);
 const [raw,c,m,e,s,stop,invoiceStop]=await Promise.all([tx.get(db.doc(scopePath)),tx.get(conv),tx.get(conv.collection('messages').doc(messageId)),tx.get(db.doc('whatsappAdInboundEvidence/'+messageId)),tx.get(ref),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId))]);
 const g=readGreetingScope(raw.data()),n=s.data() as Neutral|undefined,ev=e.data(),msg=m.data(),cd=c.data();
 const automation=await readAutomationControl(db,tx,conversationId);if(msg?.automationSuppressed===true||!automationRevisionAllowed(automation,msg?.automationControlRevision,ev?.eventAtMs,n?.lastOutboundAtMs??0))return null;
 if(automation.stoppedAtMs!==null&&n&&wamid(n.lastOutboundWamid)){const out=await tx.get(conv.collection('messages').doc(hash(phone+':'+n.lastOutboundWamid)));if(!automationEventAllowed(automation,ev?.eventAtMs,out.get('automationOriginAtMs')??0))return null;}
 if(!n||!ev||!msg||!cd||n.mode!=='business_welcome_v1'||n.stage!=='welcome'||!g||g.phoneNumberId!==phone||n.version!==g.version||n.accountId!==g.accountId||n.phoneNumberId!==phone||n.waId!==msg?.waId||!evidenceMatches(ev,msg,cd,g,conversationId,messageId,now)||n.lastInboundId===messageId||stop.exists||invoiceStop.exists||n.pendingReplyHash!==null||!wamid(n.lastOutboundWamid)||!hex(n.lastOutboundReplyHash)||typeof n.lastOutboundAtMs!=='number'||ev.kind!=='order_button'||ev.storedOutboundContext!==true||ev.contextWamid!==n.lastOutboundWamid||ev.eventAtMs<Math.floor(n.lastOutboundAtMs/1000)*1000||cd?.lastMessageDirection!=='inbound'||ms(cd?.lastMessageAt)!==ev.eventAtMs||!['ww_order_now','ww_product_info','ww_talk_team'].includes(ev.buttonId))return null;
 const out=await tx.get(conv.collection('messages').doc(hash(phone+':'+n.lastOutboundWamid)));
 const accepted=out.data(),planned=n.revision===1?await readPinnedGreeting(db,tx,g,n.genericGreetingPin):null;
 // The second welcome-stage service reply is the existing Product Info branch.
 // Only a button actually sent in this exact contextual message is eligible.
 const expected=n.revision===1?(planned?greetingPayload(n.waId,planned):null):servicePayload(n.waId,info,['ww_order_now','ww_talk_team']);
 const visible=acceptedGenericReplyButtons(expected);
 if(!visible?.some(b=>b.id===ev.buttonId)||!accepted||accepted.direction!=='outbound'||accepted.wamid!==n.lastOutboundWamid||accepted.adOrderReplyHash!==n.lastOutboundReplyHash||accepted.waId!==n.waId||accepted.phoneNumberId!==phone)return null;
 if(n.genericGreetingPin!==undefined&&JSON.stringify(accepted.content?.interactiveButtons)!==JSON.stringify(visible))return null;
 if(!active((await tx.get(db.doc('users/'+g.enabledBy))).data()))return null;
 return {ref,state:n,button:ev.buttonId as 'ww_order_now'|'ww_product_info'|'ww_talk_team',eventAtMs:ev.eventAtMs};
}
type OrderHoldReason='provider_not_ready'|'crm_review_required'|'identity_review_required'|'order_review_required';
function orderHoldReason(result:string):OrderHoldReason{
 return result==='provider_not_ready'||result==='crm_review_required'||result==='identity_review_required'?result:'order_review_required';
}
export async function genericChoiceFallback(db:Firestore,conversationId:string,messageId:string,phone:string,now=Date.now(),hold:OrderHoldReason='order_review_required'){
 return db.runTransaction(async tx=>{
 const x=await readGenericChoice(db,tx,conversationId,messageId,phone,now);
 const run=db.doc('whatsappAdOrderRuns/'+messageId),prior=await tx.get(run);
 if(!x||prior.exists)return 'ignored';
 const infoOnly=x.button==='ww_product_info',orderOnly=x.button==='ww_order_now';
 enqueue(db,tx,{...x.state,lastInboundId:messageId,lastInboundMs:x.eventAtMs},infoOnly?info:orderOnly?orderHeld:team,infoOnly?['ww_order_now','ww_talk_team']:[],infoOnly?'welcome':orderOnly?'order_team':'team');
 tx.create(run,{conversationId,messageId,result:infoOnly?'business_welcome_info':orderOnly?'business_welcome_order_held_'+hold:'business_welcome_team',createdAt:FieldValue.serverTimestamp()});
 return 'queued';
 });
}
/** Only a currently valid, signed contextual Order Now may try protected ordering.
 * A temporary provider refresh is retried on the same source event, never converted
 * to a terminal handoff while it is still current. Later messages/STOP fail closed. */
export async function routeGenericWelcomeChoice(db:Firestore,conversationId:string,messageId:string,phone:string,refresh:()=>Promise<'fresh'|'refreshed'|'retry'|'ignored'>,transfer:()=>Promise<string>,clock=Date.now){
 const current=()=>db.runTransaction(tx=>readGenericChoice(db,tx,conversationId,messageId,phone,clock()));
 const choice=await current();
 if(!choice)return 'ignored';
 if(choice.button!=='ww_order_now')return genericChoiceFallback(db,conversationId,messageId,phone,clock());
 if(await refresh()==='retry'){
  const latest=await current();
  if(latest?.button==='ww_order_now')throw Error('Scoped payment connection refresh pending');
  return 'ignored';
 }
 const result=await transfer();
 if(result==='reply_plan')return result;
 return genericChoiceFallback(db,conversationId,messageId,phone,clock(),orderHoldReason(result));
}
export async function dispatchGenericWelcome(db:Firestore,replyHash:string,transport:(p:unknown)=>Promise<string>,phone:string,clock=Date.now){
 if(!hex(replyHash)||!line(phone))return 'ignored';
 const ref=db.doc('whatsappAdOrderOutbox/'+replyHash);
 const claim=await db.runTransaction(async tx=>{
 const [item,raw]=await Promise.all([tx.get(ref),tx.get(db.doc(scopePath))]),q=item.data(),g=readGreetingScope(raw.data());
 if(q?.mode!=='business_welcome_v1'||q.state!=='queued'||!g||g.phoneNumberId!==phone||q.gateVersion!==g.version||!hex(q.conversationId))return null;
 const c=db.doc('whatsappConversations/'+q.conversationId),s=db.doc('whatsappGenericWelcomeStates/'+q.conversationId);
 const [state,conv,stop,invoiceStop,actor]=await Promise.all([tx.get(s),tx.get(c),tx.get(db.doc('whatsappAdStops/'+q.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+q.conversationId)),tx.get(db.doc('users/'+g.enabledBy))]);
 const n=state.data() as Neutral|undefined,now=clock();
  const automation=await readAutomationControl(db,tx,q.conversationId);if(!automationEventAllowed(automation,n?.lastInboundMs)){tx.update(ref,{state:'held',holdReason:'conversation_automation_paused',finishedAt:FieldValue.serverTimestamp()});return null;}
 if(!n||n.mode!=='business_welcome_v1'||n.version!==g.version||n.phoneNumberId!==phone||n.accountId!==g.accountId||!wa(n.waId)||!active(actor.data())||stop.exists||invoiceStop.exists||n.pendingReplyHash!==replyHash||n.revision!==q.revision||n.lastInboundId!==q.messageId||conv.get('ctwaLatestInboundId')!==q.messageId||conv.get('lastMessageDirection')!=='inbound'||ms(conv.get('lastMessageAt'))!==n.lastInboundMs||now<n.lastInboundMs||now-n.lastInboundMs>=86400000||hash(JSON.stringify(['business_welcome_v1',n.conversationId,n.revision,q.payload]))!==replyHash)return null;
 const initial=n.stage==='welcome'&&n.revision===1?await readPinnedGreeting(db,tx,g,n.genericGreetingPin):null;
 const expected=n.stage==='team'?servicePayload(n.waId,team,[]):n.stage==='order_team'?servicePayload(n.waId,orderHeld,[]):n.stage==='welcome'?(n.revision===1?(initial?greetingPayload(n.waId,initial):null):servicePayload(n.waId,info,['ww_order_now','ww_talk_team'])):null;
 if(!expected||JSON.stringify(expected)!==JSON.stringify(q.payload))return null;
 tx.update(ref,{state:'claimed',automationClaimRevision:automation.revision,claimedAt:FieldValue.serverTimestamp()});return {q,n,automationRevision:automation.revision};
 });
 if(!claim)return 'ignored';
 if(!await recheckAutomationBeforeProvider(db,claim.q.conversationId,claim.automationRevision,claim.n.lastInboundMs)){await db.runTransaction(async tx=>{const r=await tx.get(ref);if(r.get('state')==='claimed')tx.update(ref,{state:'held',holdReason:'conversation_automation_paused',finishedAt:FieldValue.serverTimestamp()});});return 'ignored';}
 let accepted:string;try{accepted=await transport(claim.q.payload);if(!wamid(accepted))throw Error('unverified');}catch{await ref.update({state:'uncertain',finishedAt:FieldValue.serverTimestamp()});return 'uncertain';}
 return db.runTransaction(async tx=>{
 const c=db.doc('whatsappConversations/'+claim.n.conversationId),s=db.doc('whatsappGenericWelcomeStates/'+claim.n.conversationId),msg=c.collection('messages').doc(hash(phone+':'+accepted));
 const [item,state,conv,existing]=await Promise.all([tx.get(ref),tx.get(s),tx.get(c),tx.get(msg)]),n=state.data() as Neutral|undefined,now=clock();
 if(item.get('state')!=='claimed'||!n||n.revision!==claim.n.revision||n.pendingReplyHash!==replyHash||existing.exists){tx.update(ref,{state:'uncertain',finishedAt:FieldValue.serverTimestamp()});return 'uncertain';}
 const body=claim.q.payload.interactive?.body?.text??claim.q.payload.text?.body??'';
 const interactiveButtons=acceptedGenericReplyButtons(claim.q.payload);
 tx.create(msg,{wamid:accepted,direction:'outbound',type:claim.q.payload.type,content:{type:claim.q.payload.type,text:body,...(interactiveButtons?{interactiveButtons}:{})},phoneNumberId:phone,waId:n.waId,status:'sent',messageAt:Timestamp.fromMillis(now),createdAt:FieldValue.serverTimestamp(),automationOriginAtMs:n.lastInboundMs,adOrderReplyHash:replyHash,adOrderStage:'welcome'});
 if(conv.get('ctwaLatestInboundId')===n.lastInboundId&&ms(conv.get('lastMessageAt'))===n.lastInboundMs)tx.set(c,{lastMessageAt:Timestamp.fromMillis(now),lastMessagePreview:body.slice(0,180),lastMessageDirection:'outbound',updatedAt:FieldValue.serverTimestamp()},{merge:true});
 tx.update(s,{pendingReplyHash:null,lastOutboundWamid:accepted,lastOutboundAtMs:now,lastOutboundReplyHash:replyHash});tx.update(ref,{state:'accepted',wamid:accepted,finishedAt:FieldValue.serverTimestamp()});return 'accepted';
 });
}
