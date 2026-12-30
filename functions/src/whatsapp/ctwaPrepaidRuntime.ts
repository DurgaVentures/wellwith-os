import {readAutomationControl,automationEventAllowed,automationRevisionAllowed,recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
import {acceptedCtwaReplyButtons} from './ctwaReplyHistory.js';
import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {firstWelcome,advancePrepaid,acceptReply,continueAfterAdoption,completeQuoteReview,validReviewedOffer,sameOffer,PROPOSED_PREFILL,validFirstAdText,validAdClick,type Gate,type State,type SignedInbound,type VerifiedQuote} from './ctwaPrepaidConversationPlan.js';
import type {PrepaidReadinessCheck} from './ctwaConfiguration.js';
import {readGreetingScope,readGenericChoice} from './ctwaWelcomeRuntime.js';
import {pinGreetingAtInbound} from './greetingConfiguration.js';
import {adoptConfirmedCtwaCustomer} from './ctwaCustomerAdoption.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const gatePath='whatsappWorkflowRuntime/adInquiryEvidence';
const owner=(x:FirebaseFirestore.DocumentData|undefined)=>x?.status==='active'&&['owner','super_admin'].includes(x.role);
const num=(x:unknown)=>typeof x==='string'?x.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const stop=(x:unknown)=>typeof x==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(x.trim().toLowerCase());
const clean=<T>(x:T):T=>JSON.parse(JSON.stringify(x));
function readGate(x:FirebaseFirestore.DocumentData|undefined):Gate|null{
 if(!x||x.enabled!==true||x.paymentMode!=='razorpay_link'||x.prepaidEnabled!==true||x.prepaidProviderReady!==true||x.quoteRuntimeReviewed!==true||!hex(x.providerBindingHash)||!validReviewedOffer(x.offer)||x.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!(x.enabledAt instanceof Timestamp)||!id(x.enabledBy)||!id(x.product?.productId)||typeof x.product?.sku!=='string'||typeof x.product?.label!=='string'||x.product?.quantity!==1||!Array.isArray(x.adIds)||x.adIds.length!==1)return null;
 return {paymentMode:'razorpay_link',providerBindingHash:x.providerBindingHash,offer:x.offer,enabled:true,version:x.version,accountId:x.accountId,phoneNumberId:x.phoneNumberId,enabledAtMs:x.enabledAt.toMillis(),adIds:x.adIds,exactPrefill:x.exactPrefill,product:x.product,copyReviewed:x.copyReviewed===true,productVerified:x.productVerified===true,prepaidProviderReady:true};
}
/** Called solely inside current HMAC-authenticated webhook transaction. Read phase only,
 * so existing invoice evidence intake can complete before this helper's writes. */
export async function inspectSignedCtwa(db:Firestore,tx:Transaction,input:{accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:Record<string,any>;conversation:FirebaseFirestore.DocumentData|undefined;now:number}){
 const {accountId,phoneNumberId,waId,wamid,messageId,conversationId,message,conversation,now}=input;
 const prefill=message.type==='text'&&message.text?.body===PROPOSED_PREFILL,ref=message.referral;
 const seconds=Number(message.timestamp),atMs=seconds*1000;
 let newSessionCandidate=!conversation?.ctwaTracked;
 // Only documented customer-originated content starts a fresh conversation.
 // Reactions, system events, status/echo and interactive callback events cannot.
 const plainText=message.type==='text'&&validFirstAdText(message.text?.body);
 const media=['image','audio','video','document','sticker'].includes(message.type)&&typeof message[message.type]?.id==='string'&&!!message[message.type].id;
 const shared=['location','contacts'].includes(message.type)&&!!message[message.type];
 const genericCandidate=message.context==null&&(plainText||media||shared);
 const stopText=message.type==='text'&&stop(message.text?.body);
 const adReferral=ref?.source_type==='ad'&&typeof ref.source_id==='string'&&/^[1-9]\d{0,31}$/.test(ref.source_id);
 if(accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!/^91[6-9]\d{9}$/.test(waId)||!/^wamid\.[^\s/]{1,506}$/.test(wamid)||hash(phoneNumberId+':'+waId)!==conversationId||hash(phoneNumberId+':'+wamid)!==messageId||!adReferral&&!conversation?.ctwaTracked&&!(newSessionCandidate&&genericCandidate)&&!stopText)return null;
 const raw=(await tx.get(db.doc(gatePath))).data(),g=readGate(raw),scope=readGreetingScope(raw);
 if(!scope||scope.phoneNumberId!==phoneNumberId||!Number.isSafeInteger(seconds)||!Number.isSafeInteger(atMs)||atMs<scope.enabledAtMs||atMs>now||now-atMs>=86400000)return null;
 const exactAd=!!g&&adReferral&&g.copyReviewed===true&&g.productVerified===true&&g.exactPrefill===PROPOSED_PREFILL&&g.adIds[0]===ref.source_id;
 const adMatched=exactAd&&validAdClick(ref.ctwa_clid)&&message.type==='text'&&validFirstAdText(message.text?.body)&&message.context==null;
 const rejected=(reason:'exact_ad_text_held'|'exact_ad_context_held'|'exact_ad_prior_inbound_held'|'exact_ad_opt_out'|'incoming_opt_out'|'incoming_staff_held'|'incoming_history_review')=>({kind:'diagnostic' as const,diagnostic:{messageId,conversationId,atMs,reason}});
 if(!conversation?.ctwaTracked&&message.type==='text'&&stop(message.text?.body))return rejected(exactAd?'exact_ad_opt_out':'incoming_opt_out');
 if(!conversation?.ctwaTracked&&exactAd&&!genericCandidate){
  if(message.context!=null)return rejected('exact_ad_context_held');
  return rejected('exact_ad_text_held');
 }
 // Fresh signed inbound can start a generic welcome even if this is a
 // returning ordinary contact or an earlier held inquiry. Never replay an
 // existing stored message, begin over manual support, or overwrite an order.
 const messages=db.collection('whatsappConversations/'+conversationId+'/messages');
 let first=false,welcomeSession=false;
 if(!newSessionCandidate&&genericCandidate){const [order,welcome]=await Promise.all([tx.get(db.doc('whatsappAdOrderStates/'+conversationId)),tx.get(db.doc('whatsappGenericWelcomeStates/'+conversationId))]);newSessionCandidate=!order.exists&&!welcome.exists;}
 if(newSessionCandidate&&genericCandidate){
  const [history,existing,priorWelcome]=await Promise.all([tx.get(messages.limit(201)),tx.get(db.doc('whatsappAdOrderStates/'+conversationId)),tx.get(db.doc('whatsappGenericWelcomeStates/'+conversationId))]);
  if(existing.exists||priorWelcome.exists)return rejected('incoming_history_review');
  if(history.size>200)return rejected('incoming_history_review');
  let lastInbound:number|null=null,lastAny:number|null=null;
  for(const d of history.docs){
   const m=d.data(),t=m.messageAt instanceof Timestamp?m.messageAt.toMillis():null;
   if(t===null||t>=atMs||!['inbound','outbound'].includes(m.direction)||m.direction==='inbound'&&stop(m.content?.text)||m.direction==='outbound'&&(t>atMs-86400000||typeof m.adOrderReplyHash==='string'))return rejected('incoming_history_review');
   lastAny=lastAny===null?t:Math.max(lastAny,t);
   if(m.direction==='inbound')lastInbound=lastInbound===null?t:Math.max(lastInbound,t);
  }
  // Missing/conflicting legacy metadata must not turn a conversation with
  // unknown existing support or order history into a new automatic greeting.
  if(conversation?.lastInboundAt!=null&&(!(conversation.lastInboundAt instanceof Timestamp)||lastInbound!==conversation.lastInboundAt.toMillis())||conversation?.lastMessageAt!=null&&(!(conversation.lastMessageAt instanceof Timestamp)||lastAny!==conversation.lastMessageAt.toMillis()))return rejected('incoming_history_review');
  const staff=await tx.get(db.collection('users').select('phone','mobile').limit(1001));
  if(staff.size>1000||staff.docs.some(d=>[num(d.get('phone')),num(d.get('mobile'))].includes(num(waId))))return rejected('incoming_staff_held');
  first=lastInbound===null;welcomeSession=true;
 }
 if(!conversation?.ctwaTracked&&!welcomeSession)return exactAd&&genericCandidate?rejected('exact_ad_prior_inbound_held'):null;
 const b=message.type==='interactive'&&message.interactive?.type==='button_reply'?message.interactive.button_reply.id:null;
 const ctx=typeof message.context?.id==='string'&&/^wamid\.[^\s/]{1,506}$/.test(message.context.id)?message.context.id:'';
 const contextId=ctx?hash(phoneNumberId+':'+ctx):'';
 const outbound=contextId?(await tx.get(db.doc('whatsappConversations/'+conversationId+'/messages/'+contextId))).data():undefined;
 const contextProof=!!outbound&&outbound.direction==='outbound'&&outbound.waId===waId&&outbound.phoneNumberId===phoneNumberId&&outbound.wamid===ctx&&['sent','delivered','read'].includes(outbound.status)&&hex(outbound.adOrderReplyHash);
 const kind=stop(message.text?.body)&&message.type==='text'?'stop':b?'order_button':message.type==='text'?'order_text':'other';
 const genericGreetingPin=welcomeSession?await pinGreetingAtInbound(db,tx,{accountId:scope.accountId,phoneNumberId},atMs):undefined;
 const evidence={...(genericGreetingPin===undefined?{}:{genericGreetingPin}),schemaVersion:1,source:'signed_whatsapp_webhook',paymentMode:g?.paymentMode??'',providerBindingHash:g?.providerBindingHash??'',gateVersion:scope.version,accountId,phoneNumberId,waIdHash:hash(waId),messageId,conversationId,kind,eventAtMs:atMs,firstEverInbound:first,genericWelcomeSession:welcomeSession,adId:adMatched?ref.source_id:'',clickHash:adMatched?hash(ref.ctwa_clid):'',adReferralMatched:adMatched,prefillMatched:adMatched&&prefill,buttonId:typeof b==='string'&&b.length<=80?b:'',contextWamid:ctx,contextMessageId:contextId,storedOutboundContext:contextProof};
 return {kind:'tracked' as const,evidence,latest:!conversation?.lastInboundAt||conversation.lastInboundAt instanceof Timestamp&&conversation.lastInboundAt.toMillis()<=atMs,stop:kind==='stop'};
}
export function writeSignedCtwa(db:Firestore,tx:Transaction,proof:NonNullable<Awaited<ReturnType<typeof inspectSignedCtwa>>>){
 if(proof.kind==='diagnostic'){const d=proof.diagnostic;tx.create(db.doc('whatsappAdOrderRuns/'+d.messageId),{result:d.reason,createdAt:FieldValue.serverTimestamp()});if(d.reason==='exact_ad_opt_out'||d.reason==='incoming_opt_out')tx.set(db.doc('whatsappAdStops/'+d.conversationId),{eventId:d.messageId,eventAtMs:d.atMs,createdAt:FieldValue.serverTimestamp()});return;}
 const e=proof.evidence;
 tx.create(db.doc('whatsappAdInboundEvidence/'+e.messageId),{...e,createdAt:FieldValue.serverTimestamp()});
 if(proof.stop)tx.set(db.doc('whatsappAdStops/'+e.conversationId),{eventId:e.messageId,eventAtMs:e.eventAtMs,createdAt:FieldValue.serverTimestamp()});
}
export type QuoteAdapter=(tx:Transaction,s:State,g:Gate)=>Promise<VerifiedQuote|null>;
export async function processCtwaInbound(db:Firestore,conversationId:string,messageId:string,expectedPhone:string,clock:()=>number=Date.now,quoteAdapter?:QuoteAdapter,readiness?:PrepaidReadinessCheck,neutralTransfer=false){
 if(!hex(conversationId)||!hex(messageId))return 'ignored';
 // No production routing until an actual protected payment-link quote adapter is supplied.
 if(!quoteAdapter||!readiness)return 'adapter_unavailable';
 const conv=db.doc('whatsappConversations/'+conversationId),stateRef=db.doc('whatsappAdOrderStates/'+conversationId),eventRef=db.doc('whatsappAdInboundEvidence/'+messageId),runRef=db.doc('whatsappAdOrderRuns/'+messageId);
 const result=await db.runTransaction(async tx=>{
 const now=clock();
 const [gate,ev,msg,c,s,prior,stopped,invoiceStopped,crm]=await Promise.all([tx.get(db.doc(gatePath)),tx.get(eventRef),tx.get(conv.collection('messages').doc(messageId)),tx.get(conv),tx.get(stateRef),tx.get(runRef),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId)),tx.get(db.doc('whatsappWorkflowRuns/'+hash(conversationId+':'+messageId)))]);
 if(prior.exists)return 'replayed';
 const raw=gate.data(),g=readGate(raw),e=ev.data(),m=msg.data(),cd=c.data();let saved=s.data() as State|undefined;
 const automation=await readAutomationControl(db,tx,conversationId);if(m?.automationSuppressed===true||!automationRevisionAllowed(automation,m?.automationControlRevision,e?.eventAtMs,saved?saved.lastOutboundAtMs??0:undefined))return 'ignored';
 if(automation.stoppedAtMs!==null&&saved&&saved.lastOutboundWamid){const out=await tx.get(conv.collection('messages').doc(hash(expectedPhone+':'+saved.lastOutboundWamid)));if(!automationEventAllowed(automation,e?.eventAtMs,out.get('automationOriginAtMs')??0))return 'ignored';}
 if(!g||g.phoneNumberId!==expectedPhone||!e||!m||!cd||m.adInquiryEvidenceId!==messageId||e.accountId!==g.accountId||e.paymentMode!==g.paymentMode||e.providerBindingHash!==g.providerBindingHash||e.gateVersion!==g.version||e.source!=='signed_whatsapp_webhook'||e.phoneNumberId!==expectedPhone||typeof m.waId!=='string'||e.waIdHash!==hash(m.waId)||e.conversationId!==conversationId||e.messageId!==messageId||m.direction!=='inbound'||m.waId!==cd.waId||m.phoneNumberId!==expectedPhone||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==e.eventAtMs||cd.ctwaLatestInboundId!==messageId)return 'ignored';
 const neutral=neutralTransfer&&!saved?await readGenericChoice(db,tx,conversationId,messageId,expectedPhone,now):null;
 if(neutralTransfer&&(!neutral||neutral.button!=='ww_order_now'))return 'ignored';
 const actor=await tx.get(db.doc('users/'+raw!.enabledBy));if(!owner(actor.data()))return 'ignored';
 const provider=await readiness(tx,{accountId:g.accountId,phoneNumberId:g.phoneNumberId,productId:g.product.productId,sku:g.product.sku,adId:g.adIds[0]});
 if(!provider.ready||provider.versionHash!==raw!.providerBindingHash||provider.product.productId!==g.product.productId||provider.product.sku!==g.product.sku||provider.product.label!==g.product.label||provider.product.quantity!==g.product.quantity||!sameOffer(provider.offer,g.offer)){if(!neutralTransfer)tx.create(runRef,{conversationId,messageId,result:'provider_not_ready',createdAt:FieldValue.serverTimestamp()});return 'provider_not_ready';}
 const crmResult=crm.data(),leadId=saved?.leadId??crmResult?.leadId;
 if(!id(leadId))return 'crm_review_required';
 const mobile=num(m.waId),[lead,link]=await Promise.all([tx.get(db.doc('leads/'+leadId)),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)))]);
 if(!lead.exists||lead.get('whatsappConversationId')!==conversationId||link.get('leadId')!==leadId||![num(lead.get('mobile')),num(lead.get('alternateMobile'))].includes(mobile))return 'crm_review_required';
 const customerId=lead.get('customerId')||null;
 if(customerId!==null&&!id(customerId))return 'identity_review_required';
 let customerVerified=false;
 if(customerId){
 const [customer,all]=await Promise.all([tx.get(db.doc('customers/'+customerId)),tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile').limit(5001))]);
 const matches=all.docs.filter(d=>[d.get('mobile'),d.get('mobileNormalized'),d.get('alternateMobile')].some(v=>num(v)===mobile));
 if(all.size>5000||matches.length!==1||matches[0].id!==customerId||customer.get('status')!=='active'||num(customer.get('mobile'))!==mobile)return 'identity_review_required';
 customerVerified=true;
 }
 const binding={leadId,customerId,linkedExact:true,customerVerified};
 if(neutral){if(!['created_assigned','created_unassigned','existing_lead'].includes(crmResult?.result??''))return 'identity_review_required';const n=neutral.state;saved={paymentMode:g.paymentMode,providerBindingHash:g.providerBindingHash,offer:{...g.offer},stage:'welcome',revision:n.revision,gateVersion:g.version,accountId:g.accountId,waId:n.waId,phoneNumberId:g.phoneNumberId,conversationId,leadId,customerId,product:{...g.product},lastInboundMs:n.lastInboundMs,lastInboundId:n.lastInboundId,lastOutboundWamid:n.lastOutboundWamid,lastOutboundAtMs:n.lastOutboundAtMs,lastOutboundReplyHash:n.lastOutboundReplyHash,pendingReplyHash:null};}
 if(e.kind==='other'&&!(e.genericWelcomeSession===true&&!saved))return 'unsupported_event';
 const inbound:SignedInbound={signed:true,accountId:g.accountId,phoneNumberId:expectedPhone,waId:m.waId,wamid:m.wamid,messageId,conversationId,atMs:e.eventAtMs,type:e.kind==='order_button'?'button':e.kind==='other'?'other':'text',text:m.type==='text'?m.content?.text:undefined,buttonId:e.storedOutboundContext===true?e.buttonId:undefined,contextWamid:e.storedOutboundContext===true?e.contextWamid:undefined,...((e.adReferralMatched===true||e.prefillMatched===true&&m.content?.text===g.exactPrefill)?{referral:{source_type:'ad',source_id:e.adId,ctwa_clid:e.clickHash}}:{})};
 const withdrawn=stopped.exists||invoiceStopped.exists;
 const quote=!withdrawn&&saved?.stage==='review'&&inbound.buttonId==='ww_confirm_order'?await quoteAdapter(tx,saved,g):null;
 // Razorpay payment-link readiness and quote are reviewed in this exact transaction. The adapter
 // is server-only and cannot accept a customer-entered price.
 const plan=saved?advancePrepaid(g,saved,inbound,{seenEvent:false,expectedRevision:saved.revision,withdrawn,binding,verifiedAddressIdentity:false,paymentReady:true,...(quote?{quote}:{})},now):firstWelcome(g,inbound,{firstEverInbound:e.firstEverInbound===true,genericWelcomeSession:e.genericWelcomeSession===true,alreadyClaimed:false,seenEvent:false,withdrawn,leadResult:crmResult?.result??'',binding},now);
 if(neutral&&plan.kind!=='reply_plan')return 'identity_review_required';
 if(neutral)tx.update(neutral.ref,{stage:'transferred'});
 if('state' in plan)tx.set(stateRef,clean(plan.state));
 if(plan.kind==='confirmed_prepaid_intent')tx.create(db.doc('whatsappPaymentLinkConfirmations/'+hash(JSON.stringify(['ww-native-confirmation-v1',g.accountId,expectedPhone,m.waId,messageId]))),{...plan.confirmation,createdAt:FieldValue.serverTimestamp()});
 if(plan.kind==='reply_plan')tx.create(db.doc('whatsappAdOrderOutbox/'+plan.replyHash),{conversationId,messageId,revision:plan.state.revision,replyHash:plan.replyHash,payload:plan.payload,stage:plan.state.stage,gateVersion:g.version,state:'queued',createdAt:FieldValue.serverTimestamp()});
 tx.create(runRef,{conversationId,messageId,result:plan.kind,createdAt:FieldValue.serverTimestamp()});
 return plan.kind;
 });
 // Rescue exact prior identity adoption or quote-pending event after an interrupted run.
 if(['customer_adoption_plan','quote_plan','replayed'].includes(result)){
  const current=(await stateRef.get()).data() as State|undefined;
  const rescueAllowed=await db.runTransaction(async tx=>{const source=await tx.get(conv.collection('messages').doc(messageId));return automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),source.get('automationControlRevision'),current?.lastInboundMs)&&source.get('automationSuppressed')!==true;});if(!rescueAllowed)return 'ignored';
  if(current?.stage==='identity_confirmed'&&current.lastInboundId===messageId){
   const adopted=await adoptConfirmedCtwaCustomer(db,conversationId,current.revision,clock,readiness);
   if(adopted.state!=='verified')return 'identity_review_required';
   await db.runTransaction(async tx=>{
    const [s,c,gate,stop]=await Promise.all([tx.get(stateRef),tx.get(conv),tx.get(db.doc(gatePath)),tx.get(db.doc('whatsappAdStops/'+conversationId))]);
    const st=s.data() as State|undefined,g=readGate(gate.data());
    const source=await tx.get(conv.collection('messages').doc(messageId));if(!automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),source.get('automationControlRevision'),st?.lastInboundMs)||source.get('automationSuppressed')===true)return;
    if(!st||!g||st.revision!==current.revision||st.lastInboundId!==messageId||c.get('ctwaLatestInboundId')!==messageId||stop.exists||st.customerId!==adopted.customerId)return;
    const next=continueAfterAdoption(g,st,{leadId:adopted.leadId,customerId:adopted.customerId,linkedExact:true,customerVerified:true},clock());
    if(next.kind==='quote_plan')tx.set(stateRef,clean(next.state));
   });
  }
  const st=(await stateRef.get()).data() as State|undefined,g=readGate((await db.doc(gatePath).get()).data());
  if(st?.stage==='quote_pending'&&g&&st.lastInboundId===messageId){
   return db.runTransaction(async tx=>{
    const [s,c,gate,stop,invoiceStop]=await Promise.all([tx.get(stateRef),tx.get(conv),tx.get(db.doc(gatePath)),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId))]);
    const current=s.data() as State|undefined,g=readGate(gate.data());
    const source=await tx.get(conv.collection('messages').doc(messageId));if(!automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),source.get('automationControlRevision'),current?.lastInboundMs)||source.get('automationSuppressed')===true)return 'quote_review_required';
    if(!current||!g||current.revision!==st.revision||current.lastInboundId!==messageId||c.get('ctwaLatestInboundId')!==messageId||stop.exists||invoiceStop.exists)return 'quote_review_required';
    const provider=await readiness(tx,{accountId:g.accountId,phoneNumberId:g.phoneNumberId,productId:g.product.productId,sku:g.product.sku,adId:g.adIds[0]});
    if(!provider.ready||provider.versionHash!==gate.get('providerBindingHash')||provider.product.productId!==g.product.productId||provider.product.sku!==g.product.sku||provider.product.label!==g.product.label||provider.product.quantity!==g.product.quantity||!sameOffer(provider.offer,g.offer))return 'provider_not_ready';
    const q=await quoteAdapter(tx,current,g);
    if(!q){tx.update(runRef,{result:'quote_review_required'});return 'quote_review_required';}
    const next=completeQuoteReview(g,current,{expectedRevision:current.revision,seenEvent:false,withdrawn:false,binding:{leadId:current.leadId,customerId:current.customerId,linkedExact:true,customerVerified:!!current.customerId},verifiedAddressIdentity:false,paymentReady:true,quote:q},clock());
    if(next.kind!=='reply_plan'){tx.update(runRef,{result:'quote_review_required'});return 'quote_review_required';}
    tx.set(stateRef,clean(next.state));tx.create(db.doc('whatsappAdOrderOutbox/'+next.replyHash),{conversationId,messageId,revision:next.state.revision,replyHash:next.replyHash,payload:next.payload,stage:next.state.stage,gateVersion:g.version,state:'queued',createdAt:FieldValue.serverTimestamp()});
    return 'reply_plan';
   });
  }
 }
 return result;
}
/** Claims exactly once, calls injected provider once; uncertain never repeats. */
export async function dispatchCtwaReply(db:Firestore,replyHash:string,transport:(payload:unknown)=>Promise<string>,clock:()=>number=Date.now,readiness?:PrepaidReadinessCheck,expectedPhone?:string){
 if(!hex(replyHash)||!readiness||!expectedPhone)return 'ignored';
 const ref=db.doc('whatsappAdOrderOutbox/'+replyHash);
 const claimed=await db.runTransaction(async tx=>{
 const [item,gate]=await Promise.all([tx.get(ref),tx.get(db.doc(gatePath))]),q=item.data(),raw=gate.data(),g=readGate(raw);
 if(!q||q.state!=='queued'||!g||raw?.dispatchReviewed!==true||g.phoneNumberId!==expectedPhone||g.version!==q.gateVersion)return null;
 const [s,c,stop,invoiceStop,actor]=await Promise.all([tx.get(db.doc('whatsappAdOrderStates/'+q.conversationId)),tx.get(db.doc('whatsappConversations/'+q.conversationId)),tx.get(db.doc('whatsappAdStops/'+q.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+q.conversationId)),tx.get(db.doc('users/'+raw.enabledBy))]);
 const state=s.data() as State|undefined,now=clock();
 const automation=await readAutomationControl(db,tx,q.conversationId);if(!automationEventAllowed(automation,state?.lastInboundMs)){tx.update(ref,{state:'held',holdReason:'conversation_automation_paused',finishedAt:FieldValue.serverTimestamp()});return null;}
 if(!state||state.paymentMode!==g.paymentMode||state.providerBindingHash!==g.providerBindingHash||!sameOffer(state.offer,g.offer)||!owner(actor.data())||stop.exists||invoiceStop.exists||state.revision!==q.revision||state.pendingReplyHash!==replyHash||state.lastInboundId!==c.get('ctwaLatestInboundId')||state.lastInboundId!==q.messageId||now-state.lastInboundMs>=86400000||now<state.lastInboundMs||hash(JSON.stringify([q.conversationId,q.revision,q.payload]))!==replyHash)return null;
 const provider=await readiness(tx,{accountId:g.accountId,phoneNumberId:g.phoneNumberId,productId:g.product.productId,sku:g.product.sku,adId:g.adIds[0]});
 if(!provider.ready||provider.versionHash!==raw.providerBindingHash||provider.product.productId!==g.product.productId||provider.product.sku!==g.product.sku||provider.product.label!==g.product.label||provider.product.quantity!==g.product.quantity||!sameOffer(provider.offer,g.offer))return null;
 tx.update(ref,{state:'claimed',automationClaimRevision:automation.revision,claimedAt:FieldValue.serverTimestamp()});return {q,state,automationRevision:automation.revision};
 });
 if(!claimed)return 'ignored';
 if(!await recheckAutomationBeforeProvider(db,claimed.q.conversationId,claimed.automationRevision,claimed.state.lastInboundMs)){await db.runTransaction(async tx=>{const r=await tx.get(ref);if(r.get('state')==='claimed')tx.update(ref,{state:'held',holdReason:'conversation_automation_paused',finishedAt:FieldValue.serverTimestamp()});});return 'ignored';}
 let wamid:string;
 try{wamid=await transport(claimed.q.payload);}catch{await ref.update({state:'uncertain',finishedAt:FieldValue.serverTimestamp()});return 'uncertain';}
 return db.runTransaction(async tx=>{
 const [item,s,c]=await Promise.all([tx.get(ref),tx.get(db.doc('whatsappAdOrderStates/'+claimed.q.conversationId)),tx.get(db.doc('whatsappConversations/'+claimed.q.conversationId))]);
 const state=s.data() as State|undefined,now=clock();
 if(item.get('state')!=='claimed'||!state)return 'uncertain';
 const next=acceptReply(state,{revision:claimed.q.revision,replyHash,wamid,acceptedAtMs:now},now);
 if(!next){tx.update(ref,{state:'uncertain',finishedAt:FieldValue.serverTimestamp()});return 'uncertain';}
 const msg=c.ref.collection('messages').doc(hash(state.phoneNumberId+':'+wamid)),existing=await tx.get(msg);
 if(existing.exists){tx.update(ref,{state:'uncertain',finishedAt:FieldValue.serverTimestamp()});return 'uncertain';}
 const body=claimed.q.payload?.interactive?.body?.text??claimed.q.payload?.text?.body??'';
 const interactiveButtons=acceptedCtwaReplyButtons(claimed.q.payload);
 tx.create(msg,{wamid,direction:'outbound',type:claimed.q.payload.type,content:{type:claimed.q.payload.type,text:body,...(interactiveButtons?{interactiveButtons}:{})},phoneNumberId:state.phoneNumberId,waId:state.waId,status:'sent',messageAt:Timestamp.fromMillis(now),createdAt:FieldValue.serverTimestamp(),automationOriginAtMs:state.lastInboundMs,adOrderReplyHash:replyHash,adOrderStage:claimed.q.stage});
 if(c.get('ctwaLatestInboundId')===state.lastInboundId&&(!(c.get('lastMessageAt') instanceof Timestamp)||c.get('lastMessageAt').toMillis()<=now))tx.set(c.ref,{lastMessageAt:Timestamp.fromMillis(now),lastMessagePreview:body.slice(0,180),lastMessageDirection:'outbound',updatedAt:FieldValue.serverTimestamp()},{merge:true});
 tx.set(s.ref,clean(next));tx.update(ref,{state:'accepted',wamid,finishedAt:FieldValue.serverTimestamp()});return 'accepted';
 });
}
