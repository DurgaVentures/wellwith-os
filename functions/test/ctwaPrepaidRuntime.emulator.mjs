import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {inspectSignedCtwa,writeSignedCtwa,processCtwaInbound,dispatchCtwaReply} from '../lib/whatsapp/ctwaPrepaidRuntime.js';
import {PROPOSED_PREFILL} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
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
    tx.create(conv.collection('messages').doc(eventId),{wamid,direction:'inbound',type:message.type,content:message.type==='text'?{text:message.text.body}:{replyId:message.interactive.button_reply.id},status:'received',phoneNumberId:phone,waId,messageAt:Timestamp.fromMillis(ts),...(tracked?{adInquiryEvidenceId:eventId}:{})});
    tx.set(conv,{waId,phoneNumberId:phone,lastInboundAt:Timestamp.fromMillis(ts),lastMessageDirection:'inbound',...(tracked?{ctwaTracked:true,ctwaLatestInboundId:eventId}:{})},{merge:true});
    return p;
   });
   await db.doc('whatsappWorkflowRuns/'+hash(c+':'+eventId)).set({result:'existing_lead',leadId});
   return {eventId,evidence,process:()=>processCtwaInbound(db,c,eventId,phone,()=>ts+10,adapter,readiness)};
 }
 const first=()=>inbound({type:'text',text:{body:PROPOSED_PREFILL},referral:{source_type:'ad',source_id:'12345',ctwa_clid:'synthetic-click'}});
 const button=(id,context)=>inbound({type:'interactive',interactive:{type:'button_reply',button_reply:{id}},context:{id:context}});
 return {c,conv,state,first,button,inbound,now:()=>ts+20};
}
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
 const b=await f.button('ww_order_now',accepted.lastOutboundWamid);assert.equal(b.evidence.evidence.storedOutboundContext,true);assert.equal(await b.process(),'reply_plan');assert.equal((await f.state.get()).get('stage'),'address_choice');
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
 const e=await f.first();assert.equal(e.evidence.diagnostic.reason,'exact_ad_prior_inbound_held');assert.equal(await e.process(),'replayed');assert.equal((await f.state.get()).exists,false);
});
test('edited exact-ad text proceeds once; absent/other referral, STOP and invalid context remain held without order',async()=>{
 const ref={source_type:'ad',source_id:'12345',ctwa_clid:'synthetic-click'};
 const f=await fixture(),ev=await f.inbound({type:'text',text:{body:'I want to know about Sea Buckthorn'},referral:ref});
 assert.equal(ev.evidence.evidence.adReferralMatched,true);assert.equal(ev.evidence.evidence.prefillMatched,false);assert.equal(await ev.process(),'reply_plan');assert.equal(await ev.process(),'replayed');assert.equal((await f.state.get()).get('stage'),'welcome');
 for(const [message,reason] of [
 [{type:'text',text:{body:'hello'}},null],
 [{type:'text',text:{body:'hello'},referral:{...ref,source_id:'999'}},null],
 [{type:'text',text:{body:'STOP'},referral:ref},'exact_ad_opt_out'],
 [{type:'text',text:{body:'  '},referral:ref},'exact_ad_text_held'],
 [{type:'text',text:{body:'hello'},referral:{...ref,ctwa_clid:'bad click'}},'exact_ad_click_held'],
 [{type:'text',text:{body:'hello'},referral:ref,context:{id:'wamid.previous'}},'exact_ad_context_held']
 ]){const g=await fixture(),x=await g.inbound(message);assert.equal(x.evidence?.diagnostic?.reason??null,reason);assert.equal((await db.doc('whatsappAdInboundEvidence/'+x.eventId).get()).exists,false);assert.equal((await g.state.get()).exists,false);assert.equal((await g.conv.get()).get('ctwaTracked'),undefined);if(reason){const d=(await db.doc('whatsappAdOrderRuns/'+x.eventId).get()).data();assert.equal(d.result,reason);assert.deepEqual(Object.keys(d).sort(),['createdAt','result']);}if(reason==='exact_ad_opt_out')assert((await db.doc('whatsappAdStops/'+g.c).get()).exists);}
 const prior=await fixture();await prior.inbound({type:'text',text:{body:'hello'}});const x=await prior.inbound({type:'text',text:{body:'I want to know more'},referral:ref});assert.equal(x.evidence.diagnostic.reason,'exact_ad_prior_inbound_held');assert.equal((await prior.state.get()).exists,false);
});
