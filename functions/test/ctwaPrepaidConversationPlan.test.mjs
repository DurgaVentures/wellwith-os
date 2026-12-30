import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {PROPOSED_PREFILL,WELCOME_BODY,firstWelcome,advancePrepaid,acceptReply,completeQuoteReview,continueAfterAdoption,servicePayload,validAddress,validAdClick,adClickHoldReason} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
const hash=x=>createHash('sha256').update(x).digest('hex'),base=Date.parse('2026-12-29T08:00:00Z'),phone='1234',account='5678',waId='919000000001',conversationId=hash(phone+':'+waId);
const gate={paymentMode:'razorpay_link',providerBindingHash:'b'.repeat(64),offer:{mrpPaise:84900,prepaidPaise:74900,revision:1},enabled:true,version:1,accountId:account,phoneNumberId:phone,enabledAtMs:base-10000,adIds:['12345'],exactPrefill:PROPOSED_PREFILL,product:{productId:'synthetic-product',sku:'synthetic',label:'Synthetic product 300 ml',quantity:1},copyReviewed:true,productVerified:true,prepaidProviderReady:true};
const existing={leadId:'lead-demo',customerId:'customer-demo',linkedExact:true,customerVerified:true},newBinding={leadId:'lead-demo',customerId:null,linkedExact:true,customerVerified:false};
let serial=0;
const event=(type,extra={})=>{const wamid='wamid.synthetic.'+(++serial);return {signed:true,accountId:account,phoneNumberId:phone,waId,wamid,messageId:hash(phone+':'+wamid),conversationId,atMs:base+serial*2000,type,...extra};};
const start=(binding=existing,g=gate,e=event('text',{text:PROPOSED_PREFILL,referral:{source_type:'ad',source_id:'12345',ctwa_clid:'synthetic-click'}}))=>firstWelcome(g,e,{firstEverInbound:true,alreadyClaimed:false,seenEvent:false,withdrawn:false,leadResult:'existing_lead',binding},e.atMs+1);
const accepted=r=>{assert.equal(r.kind,'reply_plan');const time=r.state.lastInboundMs+500;const s=acceptReply(r.state,{revision:r.state.revision,replyHash:r.replyHash,wamid:'wamid.outbound.'+r.state.revision,acceptedAtMs:time},time);assert(s);return s;};
const ctx=(s,binding=existing,extra={})=>({seenEvent:false,expectedRevision:s.revision,withdrawn:false,binding,verifiedAddressIdentity:false,paymentReady:true,...extra});
const button=(s,id,binding=existing,extra={})=>{const e=event('button',{buttonId:id,contextWamid:s.lastOutboundWamid});return advancePrepaid(gate,s,e,ctx(s,binding,extra),e.atMs+1);};
const txt=(s,text,binding=existing)=>{const e=event('text',{text});return advancePrepaid(gate,s,e,ctx(s,binding),e.atMs+1);};
const address={name:'Synthetic User',address:'123 Synthetic main street',city:'Demo City',state:'Karnataka',pincode:'575001'};
function quote(s){return {paymentMode:'razorpay_link',providerBindingHash:gate.providerBindingHash,offerRevision:gate.offer.revision,source:'trusted-server-quote',gateVersion:1,productId:s.product.productId,sku:s.product.sku,quantity:1,currency:'INR',unitPricePaise:74900,shippingPaise:0,totalPaise:74900,floorPaise:70000,quoteHash:'a'.repeat(64),verifiedAtMs:s.lastInboundMs,conversationId:s.conversationId,waId:s.waId,phoneNumberId:s.phoneNumberId,leadId:s.leadId,customerId:s.customerId,address,deliveryValidated:true,productAvailable:true};}
function collect(binding=newBinding){
 let s=accepted(start(binding));s=accepted(button(s,'ww_order_now',binding));s=accepted(button(s,'ww_new_address',binding));for(const k of ['name','address','city','state'])s=accepted(txt(s,address[k],binding));return txt(s,address.pincode,binding);
}
test('exact signed first CTWA and documented interactive payload; no website/COD/price promise; disabled or unready gate rejects',()=>{
 const r=start();assert.equal(r.kind,'reply_plan');assert.equal(r.body,WELCOME_BODY);assert.equal(r.payload.type,'interactive');assert.deepEqual(r.payload.interactive.action.buttons.map(b=>b.reply.title),['Order Now','Product Info','Talk to Us']);assert(!/https:|₹|\bCOD\b/.test(JSON.stringify(r.payload)));
 for(const g of [{...gate,paymentMode:'native'},{...gate,providerBindingHash:'bad'},{...gate,enabled:false},{...gate,prepaidProviderReady:false},{...gate,copyReviewed:false},{...gate,adIds:['999']},{...gate,exactPrefill:'wrong'}])assert.equal(start(existing,g).kind,'ignored');
 assert.equal(start(existing,gate,event('text',{signed:false,text:PROPOSED_PREFILL,referral:{source_type:'ad',source_id:'12345',ctwa_clid:'synthetic'}})).kind,'ignored');
 assert.throws(()=>servicePayload(waId,'x',['ww_cod']));
});
test('button context, accepted receipt and revision checked, product info no claims; stop and duplicates cannot advance',()=>{
 const r=start(),unaccepted=r.state;assert.equal(button(unaccepted,'ww_order_now').kind,'ignored');
 assert.equal(acceptReply(unaccepted,{revision:r.state.revision,replyHash:'b'.repeat(64),wamid:'wamid.bad',acceptedAtMs:r.state.lastInboundMs+10},r.state.lastInboundMs+10),null);
 let s=accepted(r);const forged=event('button',{buttonId:'ww_order_now',contextWamid:'wamid.other'});assert.equal(advancePrepaid(gate,s,forged,ctx(s),forged.atMs+1).kind,'ignored');
 const b=event('button',{buttonId:'ww_order_now',contextWamid:s.lastOutboundWamid});assert.equal(advancePrepaid(gate,s,b,ctx(s,existing,{seenEvent:true}),b.atMs+1).kind,'ignored');
 assert.equal(advancePrepaid(gate,s,b,ctx(s,existing,{expectedRevision:s.revision+1}),b.atMs+1).kind,'ignored');
 const info=button(s,'ww_product_info');assert.match(info.body,/Synthetic product 300 ml/);assert(!/₹|https:/.test(info.body));
 const stop=event('text',{text:'STOP'});assert.equal(advancePrepaid(gate,s,stop,ctx(s),stop.atMs+1).kind,'stop_plan');
});
test('verified existing customer address, server quote and final prepaid confirmation bind exact DTO, price and delivery',()=>{
 let s=accepted(start());s=accepted(button(s,'ww_order_now',existing,{verifiedAddressIdentity:true,verifiedAddress:address}));
 const p=button(s,'ww_use_saved',existing,{verifiedAddressIdentity:true,verifiedAddress:address});assert.equal(p.kind,'quote_plan');
 const q=quote(p.state),review=completeQuoteReview(gate,p.state,ctx(p.state,existing,{quote:q}),p.state.lastInboundMs+1);assert.equal(review.kind,'reply_plan');assert.match(review.body,/Total ₹749.00/);
 s=accepted(review);
 const changed={...q,totalPaise:75000,unitPricePaise:75000,quoteHash:'b'.repeat(64)};assert.equal(button(s,'ww_confirm_order',existing,{quote:changed}).kind,'team_review');
 assert.equal(button(s,'ww_confirm_order',existing,{quote:q,paymentReady:false}).kind,'team_review');
 const result=button(s,'ww_confirm_order',existing,{quote:q});assert.equal(result.kind,'confirmed_prepaid_intent');assert.equal(result.confirmation.productId,'synthetic-product');assert.equal(result.confirmation.totalPaise,74900);assert.equal(result.confirmation.customerId,existing.customerId);assert.deepEqual(result.confirmation.address,address);assert.equal(result.confirmation.source,'signed-whatsapp-webhook');assert.equal(result.confirmation.paymentMode,'razorpay_link');assert.equal(result.state.paymentMode,'razorpay_link');assert.equal(result.confirmation.providerBindingHash,gate.providerBindingHash);assert.equal(result.confirmation.gateVersion,gate.version);assert.equal(result.confirmation.revision,result.state.revision);
});
test('new customer must explicitly confirm name/current WhatsApp identity and continue only after trusted adoption',()=>{
 const p=collect();assert.equal(p.kind,'reply_plan');assert.equal(p.state.stage,'identity_review');assert.match(p.body,/ending 0001/);assert.match(p.body,/Synthetic User/);
 let s=accepted(p);const a=button(s,'ww_confirm_identity',newBinding);assert.equal(a.kind,'customer_adoption_plan');assert.equal(a.state.stage,'identity_confirmed');assert(a.state.identityConfirmationReplyHash);assert.equal(continueAfterAdoption(gate,a.state,newBinding,a.state.lastInboundMs+1).kind,'team_review');
 const adopted={...newBinding,customerId:'online_9000000001',customerVerified:true};
 const quoteState=continueAfterAdoption(gate,a.state,adopted,a.state.lastInboundMs+1);assert.equal(quoteState.kind,'quote_plan');assert.equal(quoteState.state.customerId,adopted.customerId);assert.deepEqual(quoteState.address,address);
 const q=quote(quoteState.state);assert.equal(completeQuoteReview(gate,quoteState.state,ctx(quoteState.state,adopted,{quote:q}),quoteState.state.lastInboundMs+1).kind,'reply_plan');
});
test('invalid or mismatched address/quote evidence cannot reach confirmation',()=>{
 const p=collect(existing);assert.equal(p.kind,'quote_plan');
 const q=quote(p.state);for(const bad of [{...q,paymentMode:'native'},{...q,providerBindingHash:'c'.repeat(64)},{...q,offerRevision:2},{...q,customerId:'other'},{...q,address:{...address,pincode:'575002'}},{...q,quantity:2},{...q,shippingPaise:1},{...q,unitPricePaise:1},{...q,productAvailable:false},{...q,deliveryValidated:false},{...q,verifiedAtMs:p.state.lastInboundMs-400000}])assert.equal(completeQuoteReview(gate,p.state,ctx(p.state,existing,{quote:bad}),p.state.lastInboundMs+1).kind,'team_review');
});

test('payment-link address format is lossless and only exact contextual workflow buttons advance',()=>{
 assert(validAddress(address));assert(!validAddress({...address,name:'Walk-in customer'}));assert(!validAddress({...address,state:'Unknown State'}));assert(!validAddress({...address,address:'X'.repeat(101)}));assert(!validAddress({...address,address:'X'.repeat(202)}));
 assert(validAddress({...address,address:'X'.repeat(100)+' '+'Y'.repeat(100)}));
 const r=start(),s=accepted(r);
 const unrelated=event('button',{buttonId:'ww_test_order',contextWamid:s.lastOutboundWamid});assert.equal(advancePrepaid(gate,s,unrelated,ctx(s),unrelated.atMs+1).kind,'ignored');
 const atMs=Math.floor(s.lastOutboundAtMs/1000)*1000,fast=event('button',{atMs,buttonId:'ww_order_now',contextWamid:s.lastOutboundWamid});
 assert.equal(advancePrepaid(gate,s,fast,ctx(s),s.lastOutboundAtMs+1).kind,'reply_plan');
 const wrong={...fast,contextWamid:'wamid.unrelated'};assert.equal(advancePrepaid(gate,s,wrong,ctx(s),s.lastOutboundAtMs+1).kind,'ignored');
});

test('customer-edited welcome requires exact signed ad referral and bounded first plain text',()=>{
 const ref={source_type:'ad',source_id:'12345',ctwa_clid:'synthetic/opaque+click='};
 const message=(text,extra={})=>event('text',{text,referral:ref,...extra});
 assert.equal(start(existing,gate,message('I want to know about Sea Buckthorn')).kind,'reply_plan');
 for(const e of [message('STOP'),message('unsubscribe'),message('  '),message('x'.repeat(1025)),message('hello',{referral:undefined}),message('hello',{referral:{...ref,source_id:'999'}}),message('hello',{referral:{...ref,ctwa_clid:'bad click'}}),message('hello',{contextWamid:'wamid.previous'}),message('hello',{signed:false})])assert.equal(start(existing,gate,e).kind,'ignored');
});

test('opaque signed provider click token supports slash but missing, controls and overlength remain held',()=>{assert.equal(validAdClick('opaque/base64+token='),true);for(const x of [undefined,null,''])assert.equal(adClickHoldReason(x),'exact_ad_click_missing_held');for(const x of ['bad click','a\n','a\x7f',20])assert.equal(adClickHoldReason(x),'exact_ad_click_format_held');assert.equal(adClickHoldReason('x'.repeat(1025)),'exact_ad_click_length_held');});

test('generic signed first welcome is independent of attribution; prior, unsigned, opt-out and callbacks remain held',()=>{const e=event('text',{text:'I want product details'}),proof={firstEverInbound:true,genericWelcomeSession:true,alreadyClaimed:false,seenEvent:false,withdrawn:false,leadResult:'existing_lead',binding:existing};assert.equal(firstWelcome(gate,e,proof,e.atMs+1).kind,'reply_plan');assert.equal(firstWelcome(gate,{...e,type:'other',text:undefined},proof,e.atMs+1).kind,'reply_plan');for(const changed of [{...e,signed:false},{...e,text:'STOP'},{...e,type:'button'},{...e,contextWamid:'wamid.previous'}])assert.notEqual(firstWelcome(gate,changed,proof,e.atMs+1).kind,'reply_plan');assert.equal(firstWelcome(gate,e,{...proof,firstEverInbound:false},e.atMs+1).kind,'reply_plan');for(const changed of [{...proof,firstEverInbound:false,genericWelcomeSession:false},{...proof,withdrawn:true},{...proof,genericWelcomeSession:false}])assert.notEqual(firstWelcome(gate,e,changed,e.atMs+1).kind,'reply_plan');});
