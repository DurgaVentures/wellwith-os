import {manageAutomationControl} from '../lib/whatsapp/conversationAutomationControl.js';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {inspectSignedCtwa,writeSignedCtwa,processCtwaInbound,dispatchCtwaReply} from '../lib/whatsapp/ctwaPrepaidRuntime.js';
import {prepareGenericWelcome,dispatchGenericWelcome,genericChoiceFallback,routeGenericWelcomeChoice} from '../lib/whatsapp/ctwaWelcomeRuntime.js';
import {PROPOSED_PREFILL,servicePayload} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
import {acceptedCtwaReplyButtons} from '../lib/whatsapp/ctwaReplyHistory.js';
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Emulator required');
const app=initializeApp({projectId:'demo-ctwa-runtime'}),db=getFirestore(app),hash=x=>createHash('sha256').update(x).digest('hex'),base=Date.parse('2026-12-29T08:00:00Z'),account='1024692244044681',phone='1234',owner='owner-synthetic';
const offer={mrpPaise:84900,prepaidPaise:74900,revision:1},nativeHash=hash('synthetic-native-readiness'),readiness=async(_tx,input)=>({ready:true,versionHash:nativeHash,offer,product:{productId:input.productId,sku:input.sku,label:'Synthetic Product',quantity:1}});
let seq=0;
after(async()=>{await db.terminate();await deleteApp(app)});
async function fixture(enabled=true,adapter=async()=>null){
 const serial=++seq,mobile=String(9100000000+serial),waId='91'+mobile,c=hash(phone+':'+waId),leadId='lead'+serial,conv=db.doc('whatsappConversations/'+c),state=db.doc('whatsappAdOrderStates/'+c);
 await Promise.all([db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({paymentMode:'razorpay_link',enabled,prepaidEnabled:true,prepaidProviderReady:true,providerBindingHash:nativeHash,offer,quoteRuntimeReviewed:true,copyReviewed:true,productVerified:true,dispatchReviewed:true,accountId:account,phoneNumberId:phone,version:1,enabledBy:owner,enabledAt:Timestamp.fromMillis(base-10000),adIds:['12345'],exactPrefill:PROPOSED_PREFILL,product:{productId:'product',sku:'demo',label:'Synthetic Product',quantity:1}}),db.doc('users/'+owner).set({role:'owner',status:'active'}),db.doc('leads/'+leadId).set({mobile,whatsappConversationId:c}),db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)).set({leadId})]);
 let ts=base;
 async function inbound(message,{signed=true}={}){
   ts+=5000;const wamid='wamid.in.'+serial+'.'+ts,eventId=hash(phone+':'+wamid);const payload={...message,timestamp:ts/1000};
   const evidence=await db.runTransaction(async tx=>{
    const cOld=await tx.get(conv);
    const p=await inspectSignedCtwa(db,tx,{accountId:signed?account:'wrong',phoneNumberId:phone,waId,wamid,messageId:eventId,conversationId:c,message:payload,conversation:cOld.data(),now:ts+10});
    if(p)writeSignedCtwa(db,tx,p);const tracked=p?.evidence?p:null;
    tx.create(conv.collection('messages').doc(eventId),{wamid,direction:'inbound',type:message.type,content:message.type==='text'?{text:message.text.body}:message.type==='interactive'?{replyId:message.interactive.button_reply.id}:{type:message.type},status:'received',phoneNumberId:phone,waId,messageAt:Timestamp.fromMillis(ts),...(tracked?{adInquiryEvidenceId:eventId}:{})});
    tx.set(conv,{waId,phoneNumberId:phone,lastInboundAt:Timestamp.fromMillis(ts),lastMessageAt:Timestamp.fromMillis(ts),lastMessageDirection:'inbound',...(tracked?{ctwaTracked:true,ctwaLatestInboundId:eventId}:{})},{merge:true});
    return p;
   });
   await db.doc('whatsappWorkflowRuns/'+hash(c+':'+eventId)).set({result:'existing_lead',leadId});
   return {eventId,evidence,process:()=>processCtwaInbound(db,c,eventId,phone,()=>ts+10,adapter,readiness)};
 }
 const first=()=>inbound({type:'text',text:{body:PROPOSED_PREFILL},referral:{source_type:'ad',source_id:'12345',ctwa_clid:'synthetic-click'}});
 const button=(id,context)=>inbound({type:'interactive',interactive:{type:'button_reply',button_reply:{id}},context:{id:context}});
 return {c,conv,state,first,button,inbound,mobile,now:()=>ts+20};
}
test('accepted history metadata is exact, bounded and never reconstructed',()=>{
 const payload=servicePayload('919000000001','Synthetic',['ww_order_now','ww_product_info']);
 assert.deepEqual(acceptedCtwaReplyButtons(payload),[{id:'ww_order_now',title:'Order Now'},{id:'ww_product_info',title:'Product Info'}]);
 assert.equal(acceptedCtwaReplyButtons(servicePayload('919000000001','Text only',[])),undefined);
 const wrong=structuredClone(payload);wrong.interactive.action.buttons[0].reply.title='Changed';assert.equal(acceptedCtwaReplyButtons(wrong),undefined);
 const duplicate=structuredClone(payload);duplicate.interactive.action.buttons[1]=duplicate.interactive.action.buttons[0];assert.equal(acceptedCtwaReplyButtons(duplicate),undefined);
 assert.equal(acceptedCtwaReplyButtons({type:'interactive',interactive:{type:'cta_url'}}),undefined);
});
test('default off or unsigned first has no evidence/outbox',async()=>{
 const f=await fixture(false),e=await f.first();assert.equal(e.evidence,null);assert.equal(await e.process(),'ignored');assert.equal((await f.state.get()).exists,false);
 const g=await fixture(),x=await g.inbound({type:'text',text:{body:PROPOSED_PREFILL},referral:{source_type:'ad',source_id:'12345',ctwa_clid:'synthetic-click'}},{signed:false});assert.equal(x.evidence,null);assert.equal(await x.process(),'ignored');
});
test('signed first runs once; concurrent claim sends mock only once; next contextual button advances',async()=>{
 const f=await fixture(),e=await f.first();assert(e.evidence);assert.equal(await e.process(),'reply_plan');assert.equal(await e.process(),'replayed');
 const s=(await f.state.get()).data();const calls=[];const mock=async p=>{calls.push(p);return 'wamid.mock.welcome.'+f.c;};
 const results=await Promise.all([dispatchCtwaReply(db,s.pendingReplyHash,mock,f.now,readiness,phone),dispatchCtwaReply(db,s.pendingReplyHash,mock,f.now,readiness,phone)]);
 assert.equal(results.filter(x=>x==='accepted').length,1);assert.equal(calls.length,1);assert.equal(calls[0].interactive.action.buttons.length,3);
 const accepted=(await f.state.get()).data();assert.equal(accepted.lastOutboundWamid,'wamid.mock.welcome.'+f.c);
 const history=(await f.conv.collection('messages').doc(hash(phone+':'+accepted.lastOutboundWamid)).get()).data();assert.deepEqual(history.content.interactiveButtons,calls[0].interactive.action.buttons.map(x=>x.reply));
 const b=await f.button('ww_order_now',accepted.lastOutboundWamid);assert.equal(b.evidence.evidence.storedOutboundContext,true);assert.equal(await b.process(),'reply_plan');assert.equal((await f.state.get()).get('stage'),'address_choice');
});
test('pause after actual queue, resume never replays stale CTWA provider send',async()=>{
 const f=await fixture(),e=await f.first();assert.equal(await e.process(),'reply_plan');
 const q=(await f.state.get()).data().pendingReplyHash;let providerCalls=0;const mock=async()=>{providerCalls++;return 'wamid.never.'+f.c;};
 await manageAutomationControl(db,owner,{action:'pause',conversationId:f.c,expectedRevision:0,requestId:randomUUID()},phone);
 assert.equal(await dispatchCtwaReply(db,q,mock,f.now,readiness,phone),'ignored');
 await manageAutomationControl(db,owner,{action:'resume',conversationId:f.c,expectedRevision:1,requestId:randomUUID()},phone);
 assert.equal(await dispatchCtwaReply(db,q,mock,f.now,readiness,phone),'ignored');assert.equal(providerCalls,0);
 const later=await f.inbound({type:'text',text:{body:'STOP'}});assert(later.evidence.stop);assert.equal((await db.doc('whatsappAdStops/'+f.c).get()).exists,true);
});
test('uncertain provider never retries; STOP blocks queued response',async()=>{
 const f=await fixture(),e=await f.first();assert.equal(await e.process(),'reply_plan');const s=(await f.state.get()).data();let calls=0;
 const failed=async()=>{calls++;throw Error('synthetic transport timeout')};
 assert.equal(await dispatchCtwaReply(db,s.pendingReplyHash,failed,f.now,readiness,phone),'uncertain');assert.equal(await dispatchCtwaReply(db,s.pendingReplyHash,failed,f.now,readiness,phone),'ignored');assert.equal(calls,1);
 const g=await fixture(),x=await g.first();assert.equal(await x.process(),'reply_plan');const q=(await g.state.get()).data();
 const st=await g.inbound({type:'text',text:{body:'STOP'}});assert(st.evidence.stop);assert.equal(await st.process(),'stop_plan');assert.equal(await dispatchCtwaReply(db,q.pendingReplyHash,failed,g.now,readiness,phone),'ignored');assert.equal(calls,1);
});

test('full synthetic new-customer in-chat flow: address, explicit identity adoption, server quote, contextual confirmation attestation; no provider payment/order',async()=>{
 const quote=async(_tx,s,g)=>({paymentMode:'razorpay_link',providerBindingHash:g.providerBindingHash,offerRevision:g.offer.revision,source:'trusted-server-quote',gateVersion:g.version,productId:s.product.productId,sku:s.product.sku,quantity:1,currency:'INR',unitPricePaise:74900,shippingPaise:0,totalPaise:74900,floorPaise:70000,quoteHash:hash(JSON.stringify(['synthetic-quote',s.customerId,s.address])),verifiedAtMs:f.now()-10,conversationId:s.conversationId,waId:s.waId,phoneNumberId:s.phoneNumberId,leadId:s.leadId,customerId:s.customerId,address:s.address,deliveryValidated:true,productAvailable:true});
 const f=await fixture(true,quote);let counter=0;
 async function send(){
   const state=(await f.state.get()).data();assert(state.pendingReplyHash);const body=[];
   const result=await dispatchCtwaReply(db,state.pendingReplyHash,async p=>{body.push(p);return 'wamid.mock.flow.'+f.c+'.'+(++counter)},f.now,readiness,phone);
   assert.equal(result,'accepted');return {context:(await f.state.get()).get('lastOutboundWamid'),payload:body[0]};
 }
 let e=await f.first();assert.equal(await e.process(),'reply_plan');let a=await send();
 e=await f.button('ww_order_now',a.context);assert.equal(await e.process(),'reply_plan');a=await send();
 e=await f.button('ww_new_address',a.context);assert.equal(await e.process(),'reply_plan');a=await send();
 for(const value of ['Synthetic Recipient','123 Synthetic Street','Test City','Karnataka','575001']){
   e=await f.inbound({type:'text',text:{body:value}});assert.equal(await e.process(),'reply_plan');a=await send();
 }
 assert.equal((await f.state.get()).get('stage'),'identity_review');
 e=await f.button('ww_confirm_identity',a.context);assert.equal(await e.process(),'reply_plan');a=await send();
 assert.equal((await f.state.get()).get('stage'),'review');assert.match(a.payload.interactive.body.text,/Total ₹749\.00/);
 e=await f.button('ww_confirm_order',a.context);assert.equal(await e.process(),'confirmed_prepaid_intent');
 const state=(await f.state.get()).data(),key=hash(JSON.stringify(['ww-native-confirmation-v1',account,phone,state.waId,e.eventId]));
 const confirmation=(await db.doc('whatsappPaymentLinkConfirmations/'+key).get()).data();
 assert.equal(confirmation.messageId,e.eventId);assert.equal(confirmation.outboundContextId,a.context);assert.equal(confirmation.totalPaise,74900);assert.equal(confirmation.customerId,state.customerId);assert.equal(state.stage,'confirmed');assert.equal(state.paymentMode,'razorpay_link');assert.equal(confirmation.paymentMode,'razorpay_link');assert.equal(confirmation.providerBindingHash,nativeHash);assert.equal(confirmation.gateVersion,1);assert.equal(state.confirmedOutboundContextId,a.context);
 assert.equal((await db.collection('customerStoreCredentials').get()).size,0);assert.equal((await db.collection('customerReorderOrders').get()).size,0);assert.equal((await db.collection('payments').get()).size,0);
});

test('provider binding drift before claim is held; native or other mode cannot dispatch link conversation',async()=>{
 const f=await fixture(),e=await f.first();assert.equal(await e.process(),'reply_plan');const s=(await f.state.get()).data();let providerCalls=0;
 const drift=async(tx,input)=>({...await readiness(tx,input),versionHash:hash('changed-provider-binding')});
 const transport=async()=>{providerCalls++;return 'wamid.unexpected';};
 assert.equal(await dispatchCtwaReply(db,s.pendingReplyHash,transport,f.now,drift,phone),'ignored');
 await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').update({paymentMode:'native'});
 assert.equal(await dispatchCtwaReply(db,s.pendingReplyHash,transport,f.now,readiness,phone),'ignored');assert.equal(providerCalls,0);
 assert.equal((await db.collection('whatsappPaymentLinkConfirmations').where('conversationId','==',f.c).get()).size,0);
});
test('legacy prior inbound with absent lastInboundAt is not a first-contact ad welcome',async()=>{
 const f=await fixture();await f.conv.collection('messages').doc('prior-synthetic').set({direction:'inbound',type:'text',content:{text:'Earlier enquiry'}});
 const e=await f.first();assert.equal(e.evidence.diagnostic.reason,'incoming_history_review');assert.equal(await e.process(),'replayed');assert.equal((await f.state.get()).exists,false);
});
test('edited exact-ad text proceeds once; absent/other referral, STOP and invalid context remain held without order',async()=>{
 const ref={source_type:'ad',source_id:'12345',ctwa_clid:'synthetic/opaque+click='};
 const f=await fixture(),ev=await f.inbound({type:'text',text:{body:'I want to know about Sea Buckthorn'},referral:ref});
 assert.equal(ev.evidence.evidence.adReferralMatched,true);assert.equal(ev.evidence.evidence.prefillMatched,false);assert.equal(await ev.process(),'reply_plan');assert.equal(await ev.process(),'replayed');assert.equal((await f.state.get()).get('stage'),'welcome');
 // Fresh signed generic inquiries get one welcome, without inventing ad attribution.
 for(const message of [
 {type:'text',text:{body:'hello'}},
 {type:'text',text:{body:'hello'},referral:{...ref,source_id:'999'}},
 {type:'text',text:{body:'hello'},referral:{...ref,ctwa_clid:undefined}},
 {type:'text',text:{body:'hello'},referral:{...ref,ctwa_clid:'bad click'}},
 {type:'text',text:{body:'hello'},referral:{...ref,ctwa_clid:'x'.repeat(1025)}},
 {type:'image',image:{id:'fixture-media'}}
 ]){const g=await fixture(),x=await g.inbound(message);assert.equal(x.evidence.evidence.genericWelcomeSession,true);assert.equal(x.evidence.evidence.adReferralMatched,false);assert.equal(x.evidence.evidence.adId,'');assert.equal(x.evidence.evidence.clickHash,'');assert.equal(await x.process(),'reply_plan');assert.equal(await x.process(),'replayed');assert.equal((await g.state.get()).get('stage'),'welcome');}
 for(const [message,reason] of [
 [{type:'text',text:{body:'STOP'},referral:ref},'exact_ad_opt_out'],
 [{type:'text',text:{body:'STOP'}},'incoming_opt_out'],
 [{type:'text',text:{body:'  '},referral:ref},'exact_ad_text_held'],
 [{type:'text',text:{body:'hello'},referral:ref,context:{id:'wamid.previous'}},'exact_ad_context_held'],
 [{type:'reaction',reaction:{emoji:'👍'}},null]
 ]){const g=await fixture(),x=await g.inbound(message);assert.equal(x.evidence?.diagnostic?.reason??null,reason);assert.equal((await db.doc('whatsappAdInboundEvidence/'+x.eventId).get()).exists,false);assert.equal((await g.state.get()).exists,false);assert.equal((await g.conv.get()).get('ctwaTracked'),undefined);if(reason){const d=(await db.doc('whatsappAdOrderRuns/'+x.eventId).get()).data();assert.equal(d.result,reason);assert.deepEqual(Object.keys(d).sort(),['createdAt','result']);}if(reason?.includes('opt_out'))assert((await db.doc('whatsappAdStops/'+g.c).get()).exists);}
 const prior=await fixture();await prior.conv.set({lastInboundAt:Timestamp.fromMillis(base-20000)});const x=await prior.inbound({type:'text',text:{body:'I want to know more'},referral:ref});assert.equal(x.evidence.diagnostic.reason,'incoming_history_review');assert.equal((await prior.state.get()).exists,false);
});

test('generic first welcome excludes known staff, prior conversations, duplicate and active non-button messages',async()=>{const staff=await fixture();await db.doc('users/staff-fixture').set({status:'active',role:'cashier',phone:staff.mobile});const own=await staff.inbound({type:'text',text:{body:'hello'}});assert.equal(own.evidence.diagnostic.reason,'incoming_staff_held');assert.equal((await staff.state.get()).exists,false);const old=await fixture();await old.conv.set({lastInboundAt:Timestamp.fromMillis(base-20000)});const prior=await old.inbound({type:'text',text:{body:'hello'}});assert.equal(prior.evidence.diagnostic.reason,'incoming_history_review');const returning=await fixture();await returning.conv.set({lastInboundAt:Timestamp.fromMillis(base-86410000),lastMessageAt:Timestamp.fromMillis(base-86410000)});await returning.conv.collection('messages').doc('old-inbound').set({direction:'inbound',messageAt:Timestamp.fromMillis(base-86410000),content:{text:'older ordinary inquiry'}});const re=await returning.inbound({type:'text',text:{body:'returning hello'}});assert.equal(re.evidence.evidence.firstEverInbound,false);assert.equal(re.evidence.evidence.genericWelcomeSession,true);assert.equal(await re.process(),'reply_plan');const stoppedOld=await fixture();await stoppedOld.conv.set({lastInboundAt:Timestamp.fromMillis(base-86410000),lastMessageAt:Timestamp.fromMillis(base-86410000)});await stoppedOld.conv.collection('messages').doc('old-stop').set({direction:'inbound',messageAt:Timestamp.fromMillis(base-86410000),content:{text:'STOP'}});const held=await stoppedOld.inbound({type:'text',text:{body:'hello'}});assert.equal(held.evidence.diagnostic.reason,'incoming_history_review');const manual=await fixture();await manual.conv.set({lastInboundAt:Timestamp.fromMillis(base-86410000),lastMessageAt:Timestamp.fromMillis(base-10000)});await manual.conv.collection('messages').doc('old-inbound').set({direction:'inbound',messageAt:Timestamp.fromMillis(base-86410000),content:{text:'old'}});await manual.conv.collection('messages').doc('manual-outbound').set({direction:'outbound',messageAt:Timestamp.fromMillis(base-10000),content:{text:'manual support'}});assert.equal((await manual.inbound({type:'text',text:{body:'manual recent'}})).evidence.diagnostic.reason,'incoming_history_review');const heldEarlier=await fixture();await heldEarlier.conv.set({lastInboundAt:Timestamp.fromMillis(base-10000),lastMessageAt:Timestamp.fromMillis(base-10000)});await heldEarlier.conv.collection('messages').doc('held-inbound').set({direction:'inbound',messageAt:Timestamp.fromMillis(base-10000),content:{text:'older held inquiry'}});const newInbound=await heldEarlier.inbound({type:'text',text:{body:'new message'}});assert.equal(newInbound.evidence.evidence.firstEverInbound,false);assert.equal(newInbound.evidence.evidence.genericWelcomeSession,true);assert.equal(await newInbound.process(),'reply_plan');const fresh=await fixture();const first=await fresh.inbound({type:'text',text:{body:'hello'}});assert.equal(await first.process(),'reply_plan');const second=await fresh.inbound({type:'text',text:{body:'hello again'}});assert.equal(second.evidence.evidence.genericWelcomeSession,false);assert.notEqual(await second.process(),'reply_plan');});

test('independent generic welcome without CRM/payment readiness; contextual verified Order Now transfers, conflict hands off',async()=>{
 for(const ready of [true,false]){
 const f=await fixture(),e=await f.inbound({type:'text',text:{body:'Hi'}});
 await db.doc('whatsappWorkflowRuns/'+hash(f.c+':'+e.eventId)).set({result:'identity_review_required'});
 assert.equal(await prepareGenericWelcome(db,f.c,e.eventId,phone,f.now()),'neutral');
 assert.equal(await prepareGenericWelcome(db,f.c,e.eventId,phone,f.now()),'neutral');
 assert.equal((await f.state.get()).exists,false);
 const ref=db.doc('whatsappGenericWelcomeStates/'+f.c),s=(await ref.get()).data();let calls=0;
 const mock=async p=>{calls++;assert.deepEqual(p.interactive.action.buttons.map(x=>x.reply.id),['ww_order_now','ww_product_info','ww_talk_team']);return 'wamid.generic.'+f.c};
 assert.equal(await dispatchGenericWelcome(db,s.pendingReplyHash,mock,phone,f.now),'accepted');
 assert.equal(await dispatchGenericWelcome(db,s.pendingReplyHash,mock,phone,f.now),'ignored');assert.equal(calls,1);
 const genericHistory=(await f.conv.collection('messages').doc(hash(phone+':'+(await ref.get()).get('lastOutboundWamid'))).get()).data();assert.deepEqual(genericHistory.content.interactiveButtons,[{id:'ww_order_now',title:'Order Now'},{id:'ww_product_info',title:'Product Info'},{id:'ww_talk_team',title:'Talk to Us'}]);
 const b=await f.button('ww_order_now',(await ref.get()).get('lastOutboundWamid'));
 if(ready){assert.equal(await processCtwaInbound(db,f.c,b.eventId,phone,f.now,async()=>null,readiness,true),'reply_plan');assert.equal((await f.state.get()).get('stage'),'address_choice');assert.equal((await ref.get()).get('stage'),'transferred');}
 else{await db.doc('whatsappWorkflowRuns/'+hash(f.c+':'+b.eventId)).set({result:'identity_review_required'});assert.equal(await genericChoiceFallback(db,f.c,b.eventId,phone,f.now()),'queued');assert.equal((await ref.get()).get('stage'),'order_team');assert.equal((await f.state.get()).exists,false);}
 assert.equal((await db.collection('whatsappPaymentLinkConfirmations').where('conversationId','==',f.c).get()).size,0);
 }
});

test('current generic Order Now keeps exact retry, transfers once; stale taps or STOP never take over',async()=>{
 const f=await fixture(),first=await f.inbound({type:'text',text:{body:'Hi'}});
 assert.equal(await prepareGenericWelcome(db,f.c,first.eventId,phone,f.now()),'neutral');
 const ref=db.doc('whatsappGenericWelcomeStates/'+f.c);
 assert.equal(await dispatchGenericWelcome(db,(await ref.get()).get('pendingReplyHash'),async()=> 'wamid.retry.'+f.c,phone,f.now),'accepted');
 const context=(await ref.get()).get('lastOutboundWamid'),b=await f.button('ww_order_now',context);
 let refreshes=0,transfers=0;
 const route=(event,refresh)=>routeGenericWelcomeChoice(db,f.c,event.eventId,phone,async()=>{refreshes++;return refresh},async()=>{transfers++;return processCtwaInbound(db,f.c,event.eventId,phone,f.now,async()=>null,readiness,true)},f.now);
 await assert.rejects(route(b,'retry'),/Scoped payment connection refresh pending/);
 assert.equal(transfers,0);assert.equal((await ref.get()).get('stage'),'welcome');
 assert.equal((await db.doc('whatsappAdOrderRuns/'+b.eventId).get()).exists,false);
 assert.equal(await route(b,'refreshed'),'reply_plan');assert.equal(transfers,1);
 assert.equal((await f.state.get()).get('stage'),'address_choice');
 assert.equal(await route(b,'fresh'),'ignored');assert.equal(refreshes,2);assert.equal(transfers,1);
 const out=(await db.collection('whatsappAdOrderOutbox').where('conversationId','==',f.c).get()).docs;
 assert.equal(out.length,2);
 const address=(await f.state.get()).data();
 const payload=(await db.doc('whatsappAdOrderOutbox/'+address.pendingReplyHash).get()).get('payload');
 assert.match(payload.interactive.body.text,/Choose delivery address/);
 assert.equal((await db.collection('whatsappPaymentLinkConfirmations').where('conversationId','==',f.c).get()).size,0);
});
test('rapid stale Order Now cannot create payment; current unsupported order receives distinct one-shot handoff',async()=>{
 for(const stop of [false,true]){
 const f=await fixture(),first=await f.inbound({type:'text',text:{body:'Hi'}});
 await prepareGenericWelcome(db,f.c,first.eventId,phone,f.now());
 const ref=db.doc('whatsappGenericWelcomeStates/'+f.c);
 await dispatchGenericWelcome(db,(await ref.get()).get('pendingReplyHash'),async()=> 'wamid.race.'+f.c,phone,f.now);
 const context=(await ref.get()).get('lastOutboundWamid'),b=await f.button('ww_order_now',context);
 let transfers=0,refreshes=0;
 const route=(e,refresh=async()=> 'ignored')=>routeGenericWelcomeChoice(db,f.c,e.eventId,phone,async()=>{refreshes++;return refresh()},async()=>{transfers++;return 'provider_not_ready'},f.now);
 const later=stop?await f.inbound({type:'text',text:{body:'STOP'}}):await f.button('ww_talk_team',context);
 assert.equal(await route(b),'ignored');assert.equal(refreshes,0);assert.equal(transfers,0);
 if(!stop){assert.equal(await route(later),'queued');assert.equal((await ref.get()).get('stage'),'team');const late=await f.button('ww_order_now',context);assert.equal(await route(late),'ignored');}
 assert.equal((await f.state.get()).exists,false);
 }
 const f=await fixture(),first=await f.inbound({type:'text',text:{body:'Hi'}});
 await prepareGenericWelcome(db,f.c,first.eventId,phone,f.now());
 const ref=db.doc('whatsappGenericWelcomeStates/'+f.c);
 await dispatchGenericWelcome(db,(await ref.get()).get('pendingReplyHash'),async()=> 'wamid.hold.'+f.c,phone,f.now);
 const b=await f.button('ww_order_now',(await ref.get()).get('lastOutboundWamid'));
 const route=()=>routeGenericWelcomeChoice(db,f.c,b.eventId,phone,async()=> 'ignored',async()=> 'provider_not_ready',f.now);
 assert.equal(await route(),'queued');assert.equal(await route(),'ignored');
 const s=(await ref.get()).data();assert.equal(s.stage,'order_team');
 assert.equal((await db.doc('whatsappAdOrderRuns/'+b.eventId).get()).get('result'),'business_welcome_order_held_provider_not_ready');
 let sent=0;assert.equal(await dispatchGenericWelcome(db,s.pendingReplyHash,async p=>{sent++;assert.match(p.text.body,/Automatic ordering is temporarily unavailable/);return 'wamid.hold.reply.'+f.c},phone,f.now),'accepted');
 assert.equal(await dispatchGenericWelcome(db,s.pendingReplyHash,async()=>{sent++;return 'wamid.duplicate'},phone,f.now),'ignored');assert.equal(sent,1);
 assert.equal((await f.state.get()).exists,false);
 assert.equal((await db.collection('whatsappPaymentLinkConfirmations').where('conversationId','==',f.c).get()).size,0);
});

test('owner welcome draft/publish: exact scoped immutable versions, no retrospective enrollment or unshown action',async()=>{
 const {manageGreeting,greetingHeadPath}=await import('../lib/whatsapp/greetingConfiguration.js');
 const {LEGACY_GREETING}=await import('../lib/whatsapp/greetingModel.js');
 const scope={accountId:account,phoneNumberId:phone},invoke=(input,now=base-1000,uid=owner,role='owner')=>manageGreeting(db,uid,role,scope,input,()=>now);
 const f=await fixture(),defaultStatus=await invoke({action:'status'});assert.deepEqual(defaultStatus.active,LEGACY_GREETING);assert.equal(defaultStatus.publishedVersion,0);
 await db.doc('users/greeting-staff').set({role:'telecaller',status:'active'});
 await assert.rejects(invoke({action:'status'},base, 'greeting-staff','owner'),/Owner or Super Admin/);
 await assert.rejects(invoke({action:'save',requestId:randomUUID(),expectedRevision:0,draft:{body:'Welcome',buttons:[{id:'arbitrary_payment',title:'Pay now'}]}}),/Check the welcome/);
 const draft={body:'ನಮಸ್ಕಾರ! Synthetic menu A',buttons:[{id:'ww_talk_team',title:'Chat with us'},{id:'ww_order_now',title:'Buy online'}]};
 const save={action:'save',requestId:randomUUID(),expectedRevision:0,draft};
 const saved=await invoke(save);assert.equal(saved.revision,1);assert.equal(saved.publishedVersion,0);assert.deepEqual(saved.active,LEGACY_GREETING);assert.equal((await invoke(save)).replayed,true);
 await assert.rejects(invoke({...save,requestId:randomUUID()}),/Draft changed/);
 const legacyEvent=await f.inbound({type:'text',text:{body:'Hi before publish'}});assert.equal(legacyEvent.evidence.evidence.genericGreetingPin.version,0);
 const publish={action:'publish',requestId:randomUUID(),expectedRevision:1,confirmed:true};
 const published=await invoke(publish);assert.equal(published.publishedVersion,1);assert.deepEqual(published.active,draft);
 assert.equal((await invoke(publish)).replayed,true);
 assert.equal((await db.doc(greetingHeadPath(scope)+'/versions/1').get()).get('definition').body,draft.body);
 assert.equal(await prepareGenericWelcome(db,f.c,legacyEvent.eventId,phone,f.now()),'neutral');
 const legacyRef=db.doc('whatsappGenericWelcomeStates/'+f.c),legacyQ=(await legacyRef.get()).get('pendingReplyHash');
 await dispatchGenericWelcome(db,legacyQ,async p=>{assert.equal(p.interactive.body.text,LEGACY_GREETING.body);return 'wamid.synthetic.legacy.'+f.c},phone,f.now);
 const g=await fixture(),first=await g.inbound({type:'text',text:{body:'new enquiry'}});
 assert.equal(first.evidence.evidence.genericGreetingPin.version,1);
 const draft2={body:'Synthetic menu B',buttons:[{id:'ww_product_info',title:'Learn more'}]};
 assert.equal((await invoke({action:'save',requestId:randomUUID(),expectedRevision:2,draft:draft2})).publishedVersion,1);
 assert.equal((await invoke({action:'publish',requestId:randomUUID(),expectedRevision:3,confirmed:true},base+6000)).publishedVersion,2);
 // Old signed event pinned A, even capture and dispatch occur after publication B.
 assert.equal(await prepareGenericWelcome(db,g.c,first.eventId,phone,g.now()),'neutral');
 const state=db.doc('whatsappGenericWelcomeStates/'+g.c),reply=(await state.get()).get('pendingReplyHash');let sends=0;
 assert.equal(await dispatchGenericWelcome(db,reply,async p=>{sends++;assert.equal(p.interactive.body.text,draft.body);assert.deepEqual(p.interactive.action.buttons.map(b=>b.reply),draft.buttons);return 'wamid.synthetic.menuA.'+g.c;},phone,g.now),'accepted');
 assert.equal(await dispatchGenericWelcome(db,reply,async()=>{sends++;return 'wamid.fail'},phone,g.now),'ignored');assert.equal(sends,1);
 const context=(await state.get()).get('lastOutboundWamid');
 const history=(await g.conv.collection('messages').doc(hash(phone+':'+context)).get()).data();assert.deepEqual(history.content.interactiveButtons,draft.buttons);
 const forged=await g.button('ww_product_info',context);assert.equal(await genericChoiceFallback(db,g.c,forged.eventId,phone,g.now()),'ignored');
 const order=await g.button('ww_order_now',context);assert.equal(await processCtwaInbound(db,g.c,order.eventId,phone,g.now,async()=>null,readiness,true),'reply_plan');
 assert.equal((await g.state.get()).get('stage'),'address_choice');
 const later=await fixture(),tooEarly=await later.inbound({type:'text',text:{body:'Delayed prepublication message'}});
 assert.equal(tooEarly.evidence.evidence.genericGreetingPin,'held');assert.equal(await prepareGenericWelcome(db,later.c,tooEarly.eventId,phone,later.now()),'ignored');
 const newEvent=await later.inbound({type:'text',text:{body:'New inbound after publication'}});
 assert.equal(newEvent.evidence.evidence.genericGreetingPin.version,2);assert.equal(await prepareGenericWelcome(db,later.c,newEvent.eventId,phone,later.now()),'neutral');
 const laterState=db.doc('whatsappGenericWelcomeStates/'+later.c),q=(await laterState.get()).get('pendingReplyHash');
 await manageAutomationControl(db,owner,{action:'pause',conversationId:later.c,expectedRevision:0,requestId:randomUUID()},phone);
 assert.equal(await dispatchGenericWelcome(db,q,async()=>{sends++;return 'wamid.fail'},phone,later.now),'ignored');assert.equal(sends,1);
});
