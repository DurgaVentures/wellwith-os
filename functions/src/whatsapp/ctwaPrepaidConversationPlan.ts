import {createHash} from 'node:crypto';
/** Disconnected prepaid-only CTWA conversation plan. No provider requests, persistence,
 * customer creation, payment initiation or sale. Every trust input must later come
 * from a verified signed webhook and transactional server evidence, never a client. */
export const PROPOSED_PREFILL='Hi, I want to order WELLWITH Sea Buckthorn.';
export const WELCOME_BODY='ನಮಸ್ಕಾರ! 🌿 Welcome to WELLWITH Store!\nSea Buckthorn order ಮಾಡಬೇಕಾ? Order details ಇಲ್ಲೇ confirm ಮಾಡಿ. Secure paymentಗಾಗಿ Razorpay link ಕಳುಹಿಸುತ್ತೇವೆ.';
export const BUTTONS={ww_order_now:'Order Now',ww_talk_team:'Talk to Us',ww_product_info:'Product Info',ww_confirm_identity:'Confirm Details',ww_use_saved:'Use Saved Address',ww_new_address:'New Address',ww_confirm_order:'Confirm Order',ww_change_address:'Change Address'} as const;
type Button=keyof typeof BUTTONS;
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const docId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const adId=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[^\s/]{1,506}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=100000000;
const field=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v===v.trim()&&v.length>=min&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const deliveryStates=new Set(['jammu and kashmir','himachal pradesh','punjab','chandigarh','uttarakhand','haryana','delhi','rajasthan','uttar pradesh','bihar','sikkim','arunachal pradesh','nagaland','manipur','mizoram','tripura','meghalaya','assam','west bengal','jharkhand','odisha','chhattisgarh','madhya pradesh','gujarat','dadra and nagar haveli and daman and diu','maharashtra','andhra pradesh','karnataka','goa','lakshadweep','kerala','tamil nadu','puducherry','andaman and nicobar islands','telangana','ladakh']);
const validName=(x:unknown)=>field(x,2,100)&&typeof x==='string'&&!/^(cash|walk[ -]?in( customer)?)$/i.test(x);
const validState=(x:unknown)=>field(x,2,70)&&typeof x==='string'&&deliveryStates.has(x.toLowerCase().replace(/\s+/g,' '));
function validAddressLine(x:unknown){if(!field(x,8,201)||typeof x!=='string')return false;if(x.length<=100)return true;for(let i=Math.min(100,x.length-2);i>=8;i--)if(x[i]===' '&&x[i-1]!==' '&&x[i+1]!==' '&&x.length-i-1<=100)return true;return false;}
const windowMs=24*60*60*1000;
const approvedAd=(v:unknown):v is string=>adId(v);
const stop=(v:unknown)=>typeof v==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(v.trim().toLowerCase());

/** Signed exact-ad first message may contain customer-edited text. No arbitrary
 * referral, reply context, control characters, or opt-out command is eligible. */
export const validFirstAdText=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=1024&&!/[\x00-\x1f\x7f]/.test(v)&&!stop(v);
// Meta's signed opaque click token is hashed, never used as a path, URL,
// document ID or provider request. Slash is harmless here (base64 tokens can
// contain it); retain the nonempty bounded printable ASCII requirement.
export function adClickHoldReason(v:unknown):'exact_ad_click_missing_held'|'exact_ad_click_length_held'|'exact_ad_click_format_held'|null{
 if(v==null||v==='')return 'exact_ad_click_missing_held';
 if(typeof v!=='string')return 'exact_ad_click_format_held';
 if(v.length>1024)return 'exact_ad_click_length_held';
 return /^[\x21-\x7e]+$/.test(v)?null:'exact_ad_click_format_held';
}
export const validAdClick=(v:unknown):v is string=>adClickHoldReason(v)===null;
export type ReviewedOffer={mrpPaise:number;prepaidPaise:number;revision:number};
export function validReviewedOffer(o:unknown):o is ReviewedOffer{const x=o as ReviewedOffer|undefined;return !!x&&positive(x.mrpPaise)&&positive(x.prepaidPaise)&&positive(x.revision)&&x.mrpPaise-x.prepaidPaise===10000;}
export const sameOffer=(a:unknown,b:unknown)=>validReviewedOffer(a)&&validReviewedOffer(b)&&a.mrpPaise===b.mrpPaise&&a.prepaidPaise===b.prepaidPaise&&a.revision===b.revision;
export type Product={productId:string;sku:string;label:string;quantity:1};
export type Gate={paymentMode:'razorpay_link';providerBindingHash:string;offer:ReviewedOffer;enabled:boolean;version:number;accountId:string;phoneNumberId:string;enabledAtMs:number;adIds:readonly string[];exactPrefill:string;product:Product;copyReviewed:boolean;productVerified:boolean;prepaidProviderReady:boolean};
export type SignedInbound={signed:boolean;accountId:string;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;atMs:number;type:'text'|'button'|'other';text?:string;buttonId?:string;contextWamid?:string;referral?:{source_type?:unknown;source_id?:unknown;ctwa_clid?:unknown}};
export type Address={name:string;address:string;city:string;state:string;pincode:string};
export type State={paymentMode:'razorpay_link';providerBindingHash:string;offer:ReviewedOffer;stage:'welcome'|'address_choice'|'name'|'address'|'city'|'state'|'pincode'|'identity_review'|'identity_confirmed'|'quote_pending'|'review'|'confirmed'|'team'|'stopped';revision:number;gateVersion:number;accountId:string;waId:string;phoneNumberId:string;conversationId:string;leadId:string;customerId:string|null;product:Product;lastInboundMs:number;lastInboundId:string;lastOutboundWamid:string;lastOutboundAtMs:number|null;lastOutboundReplyHash:string|null;pendingReplyHash:string|null;address?:Partial<Address>;reviewHash?:string;reviewedTotalPaise?:number;confirmedMessageId?:string;confirmedAtMs?:number;confirmedOutboundContextId?:string;identityConfirmedMessageId?:string;identityConfirmedAtMs?:number;identityConfirmationContextWamid?:string;identityConfirmationReplyHash?:string};
type Binding={leadId:string;customerId:string|null;linkedExact:boolean;customerVerified:boolean};
type Context={seenEvent:boolean;expectedRevision:number;withdrawn:boolean;binding:Binding;verifiedAddress?:Address;verifiedAddressIdentity:boolean;quote?:VerifiedQuote;paymentReady:boolean};
export type VerifiedQuote={paymentMode:'razorpay_link';providerBindingHash:string;offerRevision:number;source:'trusted-server-quote';gateVersion:number;productId:string;sku:string;quantity:1;currency:'INR';unitPricePaise:number;shippingPaise:number;totalPaise:number;floorPaise:number;quoteHash:string;verifiedAtMs:number;conversationId:string;waId:string;phoneNumberId:string;leadId:string;customerId:string;address:Address;deliveryValidated:boolean;productAvailable:boolean};
const sameProduct=(a:Product,b:Product)=>a?.productId===b?.productId&&a?.sku===b?.sku&&a?.label===b?.label&&a?.quantity===b?.quantity;
const validProduct=(p:Product)=>docId(p?.productId)&&field(p?.sku,1,100)&&field(p?.label,1,120)&&p?.quantity===1;
export function validAddress(a:Partial<Address>|undefined):a is Address{
 return !!a&&validName(a.name)&&validAddressLine(a.address)&&field(a.city,2,70)&&validState(a.state)&&typeof a.pincode==='string'&&/^[1-9]\d{5}$/.test(a.pincode);
}
function gateValid(g:Gate,now:number){
 return g.paymentMode==='razorpay_link'&&hex(g.providerBindingHash)&&validReviewedOffer(g.offer)&&g.enabled===true&&positive(g.version)&&adId(g.accountId)&&adId(g.phoneNumberId)&&positive(g.enabledAtMs)&&g.enabledAtMs<=now&&Array.isArray(g.adIds)&&g.adIds.length===1&&approvedAd(g.adIds[0])&&g.exactPrefill===PROPOSED_PREFILL&&g.copyReviewed===true&&g.productVerified===true&&g.prepaidProviderReady===true&&validProduct(g.product)&&positive(now);
}
function fresh(g:Gate,e:SignedInbound,now:number){
 return gateValid(g,now)&&e.signed===true&&e.accountId===g.accountId&&e.phoneNumberId===g.phoneNumberId&&/^91[6-9]\d{9}$/.test(e.waId)&&wamid(e.wamid)&&e.messageId===hash(e.phoneNumberId+':'+e.wamid)&&e.conversationId===hash(e.phoneNumberId+':'+e.waId)&&positive(e.atMs)&&e.atMs>=g.enabledAtMs&&e.atMs<=now&&now-e.atMs<windowMs;
}
function bindingValid(b:Binding){return b.linkedExact===true&&docId(b.leadId)&&(b.customerId===null?!b.customerVerified:docId(b.customerId)&&b.customerVerified===true);}
const sameBinding=(s:State,b:Binding)=>bindingValid(b)&&s.leadId===b.leadId&&(s.customerId===b.customerId||s.customerId===null&&b.customerVerified===true&&docId(b.customerId));
const skip=(reason:string)=>({kind:'ignored' as const,reason});
const team=(reason:string)=>({kind:'team_review' as const,reason});
const labels=(buttons:readonly Button[])=>buttons.map(id=>({type:'reply' as const,reply:{id,title:BUTTONS[id]}}));
export function servicePayload(to:string,body:string,buttons:readonly Button[]){
 if(!/^91[6-9]\d{9}$/.test(to)||typeof body!=='string'||!body.trim()||body.length>1024||buttons.length>3||new Set(buttons).size!==buttons.length||buttons.some(id=>!Object.hasOwn(BUTTONS,id)))throw Error('Invalid service response.');
 return buttons.length?{messaging_product:'whatsapp',recipient_type:'individual',to,type:'interactive',interactive:{type:'button',body:{text:body},action:{buttons:labels(buttons)}}}:{messaging_product:'whatsapp',recipient_type:'individual',to,type:'text',text:{preview_url:false,body}};
}
function reply(s:State,stage:State['stage'],body:string,buttons:readonly Button[]=[],extra:Partial<State>={}){
 const next:State={...s,...extra,stage,revision:s.revision+1,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null};
 const payload=servicePayload(next.waId,body,buttons);
 next.pendingReplyHash=hash(JSON.stringify([next.conversationId,next.revision,payload]));
 return {kind:'reply_plan' as const,state:next,body,buttons,payload,replyHash:next.pendingReplyHash};
}
/** A later worker must atomically bind accepted provider WAMID and exact revision; no retry on uncertainty. */
export function acceptReply(state:State,receipt:{revision:number;replyHash:string;wamid:string;acceptedAtMs:number},now:number):State|null{
 if(state.pendingReplyHash!==receipt.replyHash||!hex(receipt.replyHash)||state.revision!==receipt.revision||!wamid(receipt.wamid)||!positive(receipt.acceptedAtMs)||receipt.acceptedAtMs<state.lastInboundMs||receipt.acceptedAtMs>now||now-state.lastInboundMs>=windowMs)return null;
 return {...state,pendingReplyHash:null,lastOutboundWamid:receipt.wamid,lastOutboundAtMs:receipt.acceptedAtMs,lastOutboundReplyHash:receipt.replyHash};
}
export function firstWelcome(g:Gate,e:SignedInbound,proof:{firstEverInbound:boolean;genericWelcomeSession?:boolean;alreadyClaimed:boolean;seenEvent:boolean;withdrawn:boolean;leadResult:string;binding:Binding},now:number){
 const exactAd=e.type==='text'&&validFirstAdText(e.text)&&e.referral?.source_type==='ad'&&approvedAd(e.referral.source_id)&&g.adIds.includes(e.referral.source_id)&&validAdClick(e.referral.ctwa_clid);
 // Generic first inbound is asserted solely by the signed webhook transaction,
 // never by message content or a client. Ad attribution is independent.
 const generic=proof.genericWelcomeSession===true&&(e.type==='text'&&validFirstAdText(e.text)||e.type==='other');
 if(!fresh(g,e,now)||e.contextWamid!==undefined&&e.contextWamid!==''||!exactAd&&!generic)return skip('unverified_inbound_or_window');
 if(!proof.firstEverInbound&&!proof.genericWelcomeSession||proof.alreadyClaimed||proof.seenEvent||proof.withdrawn)return skip('not_new_or_suppressed');
 if(!['created_assigned','created_unassigned','existing_lead'].includes(proof.leadResult)||!bindingValid(proof.binding))return team('identity_or_crm_review');
 const state:State={paymentMode:g.paymentMode,providerBindingHash:g.providerBindingHash,offer:{...g.offer},stage:'welcome',revision:0,gateVersion:g.version,accountId:e.accountId,waId:e.waId,phoneNumberId:e.phoneNumberId,conversationId:e.conversationId,leadId:proof.binding.leadId,customerId:proof.binding.customerId,product:{...g.product},lastInboundMs:e.atMs,lastInboundId:e.messageId,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null};
 return reply(state,'welcome',WELCOME_BODY,['ww_order_now','ww_product_info','ww_talk_team']);
}
function currentQuote(q:VerifiedQuote|undefined,g:Gate,s:State,address:Address,now:number):q is VerifiedQuote{
 return !!q&&q.paymentMode===g.paymentMode&&s.paymentMode===g.paymentMode&&q.providerBindingHash===g.providerBindingHash&&s.providerBindingHash===g.providerBindingHash&&sameOffer(s.offer,g.offer)&&q.offerRevision===g.offer.revision&&q.source==='trusted-server-quote'&&q.gateVersion===g.version&&q.productId===s.product.productId&&q.sku===s.product.sku&&q.quantity===1&&q.currency==='INR'&&q.conversationId===s.conversationId&&q.waId===s.waId&&q.phoneNumberId===s.phoneNumberId&&q.leadId===s.leadId&&docId(q.customerId)&&q.customerId===s.customerId&&validAddress(q.address)&&(['name','address','city','state','pincode'] as const).every(k=>q.address[k]===address[k])&&q.deliveryValidated===true&&q.productAvailable===true&&money(q.unitPricePaise)&&q.unitPricePaise>0&&money(q.floorPaise)&&q.unitPricePaise>=q.floorPaise&&q.shippingPaise===0&&q.totalPaise===g.offer.prepaidPaise&&q.unitPricePaise===g.offer.prepaidPaise&&hex(q.quoteHash)&&positive(q.verifiedAtMs)&&q.verifiedAtMs<=now&&now-q.verifiedAtMs<=5*60*1000;
}
function quotePlan(s:State,address:Address){
 return {kind:'quote_plan' as const,state:{...s,stage:'quote_pending' as const,revision:s.revision+1,address,reviewHash:undefined,reviewedTotalPaise:undefined,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null},product:s.product,customerId:s.customerId,leadId:s.leadId,address,currency:'INR' as const};
}
export function advancePrepaid(g:Gate,s:State,e:SignedInbound,ctx:Context,now:number){
 if(!fresh(g,e,now)||s.paymentMode!==g.paymentMode||s.providerBindingHash!==g.providerBindingHash||!sameOffer(s.offer,g.offer)||s.gateVersion!==g.version||s.conversationId!==e.conversationId||s.waId!==e.waId||s.phoneNumberId!==e.phoneNumberId||!sameProduct(s.product,g.product)||ctx.seenEvent||ctx.expectedRevision!==s.revision||e.messageId===s.lastInboundId||e.atMs<s.lastInboundMs)return skip('stale_or_replayed');
 if(s.stage==='stopped')return skip('terminal_state');
 if(ctx.withdrawn||e.type==='text'&&stop(e.text))return {kind:'stop_plan' as const,state:{...s,stage:'stopped' as const,revision:s.revision+1,lastInboundId:e.messageId,lastInboundMs:e.atMs,pendingReplyHash:null,lastOutboundWamid:'',lastOutboundAtMs:null}};
 if(s.stage==='confirmed'||s.stage==='team')return skip('terminal_state');
 if(!sameBinding(s,ctx.binding))return team('identity_not_verified');
 if(s.pendingReplyHash!==null||!wamid(s.lastOutboundWamid)||!positive(s.lastOutboundAtMs)||!hex(s.lastOutboundReplyHash)||(e.type==='button'&&e.contextWamid===s.lastOutboundWamid?e.atMs<Math.floor(s.lastOutboundAtMs/1000)*1000:e.atMs<s.lastOutboundAtMs))return skip('prior_reply_not_verified');
 const current={...s,customerId:ctx.binding.customerId,lastInboundId:e.messageId,lastInboundMs:e.atMs};
 const button=e.type==='button'&&e.contextWamid===s.lastOutboundWamid?e.buttonId:'';
 const text=e.type==='text'&&typeof e.text==='string'?e.text.trim():'';
 if(button==='ww_talk_team')return reply(current,'team','Our team will help you here. / ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.');
 if(s.stage==='welcome'){
  if(button==='ww_product_info')return reply(current,'welcome','Product: '+s.product.label+'. To continue ordering, choose Order Now.',['ww_order_now','ww_talk_team']);
  if(button!=='ww_order_now')return skip('unmatched_welcome_action');
  const saved=ctx.verifiedAddressIdentity&&ctx.binding.customerVerified&&validAddress(ctx.verifiedAddress);
  return reply(current,'address_choice','You selected 1 × '+s.product.label+'. Prepaid online only. We will confirm the current total before payment. Choose delivery address.',saved?['ww_use_saved','ww_new_address','ww_talk_team']:['ww_new_address','ww_talk_team']);
 }
 if(s.stage==='address_choice'){
  if(button==='ww_new_address')return reply(current,'name','Enter the recipient name. / ಸ್ವೀಕರಿಸುವವರ ಹೆಸರು.',[],{address:{}});
  if(button==='ww_use_saved'&&ctx.verifiedAddressIdentity&&ctx.binding.customerVerified&&validAddress(ctx.verifiedAddress))return quotePlan(current,{...ctx.verifiedAddress});
  return skip('address_choice_unverified');
 }
 if(['name','address','city','state','pincode'].includes(s.stage)){
  if(e.type!=='text'||e.contextWamid&&e.contextWamid!==s.lastOutboundWamid)return skip('unmatched_text_context');
  const fieldName=s.stage as keyof Address;
  const bounds={name:[2,100],address:[8,201],city:[2,70],state:[2,70],pincode:[6,6]} as const;
  const [min,max]=bounds[fieldName];
  if(!field(text,min,max)||fieldName==='name'&&!validName(text)||fieldName==='address'&&!validAddressLine(text)||fieldName==='state'&&!validState(text)||fieldName==='pincode'&&!/^[1-9]\d{5}$/.test(text))return reply(current,fieldName,'Please enter a valid '+(fieldName==='pincode'?'six-digit PIN code':fieldName)+'.');
  const address={...s.address,[fieldName]:text};
  if(fieldName==='pincode'){
   if(!validAddress(address))return team('address_incomplete');
   if(!current.customerId)return reply(current,'identity_review','Confirm the name '+address.name+' and your WhatsApp mobile ending '+current.waId.slice(-4)+' for the customer record used for this order. No login account or promotional consent is created.',['ww_confirm_identity','ww_change_address','ww_talk_team'],{address});
   return quotePlan(current,address);
  }
  const next={name:'address',address:'city',city:'state',state:'pincode'} as const;
  const prompt={name:'Enter complete house/street address.',address:'Enter city.',city:'Enter state.',state:'Enter six-digit PIN code.'} as const;
  return reply(current,next[fieldName],prompt[fieldName],[],{address});
 }
 if(s.stage==='identity_review'){
  if(button==='ww_change_address')return reply(current,'name','Enter the recipient name.',[],{address:{}});
  if(button!=='ww_confirm_identity'||!validAddress(s.address)||s.customerId!==null)return skip('unmatched_identity_confirmation');
  if(current.customerId&&ctx.binding.customerVerified)return quotePlan(current,{...s.address});
  return {kind:'customer_adoption_plan' as const,state:{...current,stage:'identity_confirmed' as const,revision:s.revision+1,address:{...s.address},identityConfirmedMessageId:e.messageId,identityConfirmedAtMs:e.atMs,identityConfirmationContextWamid:e.contextWamid!,identityConfirmationReplyHash:s.lastOutboundReplyHash!,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null}};
 }
 if(s.stage==='identity_confirmed')return skip('awaiting_canonical_customer_adoption');
 if(s.stage==='quote_pending')return skip('awaiting_server_quote');
 if(s.stage==='review'){
  if(button==='ww_change_address')return reply(current,'name','Enter the recipient name.',[],{address:{},reviewHash:undefined,reviewedTotalPaise:undefined});
  if(button!=='ww_confirm_order'||!validAddress(s.address))return skip('unmatched_review_action');
  if(!ctx.paymentReady||!currentQuote(ctx.quote,g,current,s.address,now)||ctx.quote.quoteHash!==s.reviewHash||ctx.quote.totalPaise!==s.reviewedTotalPaise)return team('price_identity_or_payment_not_ready');
  const confirmation={paymentMode:g.paymentMode,providerBindingHash:g.providerBindingHash,gateVersion:g.version,source:'signed-whatsapp-webhook' as const,messageId:e.messageId,accountId:g.accountId,outboundContextId:e.contextWamid!,conversationId:s.conversationId,phoneNumberId:s.phoneNumberId,waId:s.waId,leadId:s.leadId,customerId:ctx.quote.customerId,productId:s.product.productId,sku:s.product.sku,quantity:1 as const,address:{...s.address},quoteHash:ctx.quote.quoteHash,totalPaise:ctx.quote.totalPaise,currency:'INR' as const,confirmedAtMs:e.atMs,revision:s.revision+1};
  return {kind:'confirmed_prepaid_intent' as const,state:{...current,stage:'confirmed' as const,revision:s.revision+1,confirmedMessageId:e.messageId,confirmedAtMs:e.atMs,confirmedOutboundContextId:e.contextWamid!,lastOutboundWamid:'',lastOutboundAtMs:null,lastOutboundReplyHash:null,pendingReplyHash:null},confirmation};
 }
 return skip('unsupported_state');
}
export function continueAfterAdoption(g:Gate,s:State,b:Binding,now:number){
 if(!gateValid(g,now)||s.paymentMode!==g.paymentMode||s.providerBindingHash!==g.providerBindingHash||!sameOffer(s.offer,g.offer)||s.gateVersion!==g.version||s.stage!=='identity_confirmed'||!s.identityConfirmedMessageId||!s.identityConfirmedAtMs||!validAddress(s.address)||!sameBinding(s,b)||!b.customerVerified||!b.customerId||now-s.lastInboundMs>=windowMs)return team('canonical_customer_required');
 return quotePlan({...s,customerId:b.customerId},s.address);
}
export function completeQuoteReview(g:Gate,s:State,ctx:Context,now:number){
 if(!gateValid(g,now)||s.gateVersion!==g.version||s.stage!=='quote_pending'||ctx.expectedRevision!==s.revision||ctx.withdrawn||!sameProduct(s.product,g.product)||!positive(s.lastInboundMs)||now<s.lastInboundMs||now-s.lastInboundMs>=windowMs||!validAddress(s.address)||!sameBinding(s,ctx.binding))return skip('quote_context_unavailable');
 if(!ctx.binding.customerVerified||!ctx.binding.customerId)return team('canonical_customer_required');
 const current={...s,customerId:ctx.binding.customerId};
 if(!ctx.paymentReady||!currentQuote(ctx.quote,g,current,s.address,now))return team('verified_quote_or_payment_required');
 const q=ctx.quote;
 const fmt=(n:number)=>String(Math.floor(n/100))+'.'+String(n%100).padStart(2,'0');
 const body='Review your prepaid order:\n1 × '+s.product.label+' ₹'+fmt(q.unitPricePaise)+'\nDelivery ₹'+fmt(q.shippingPaise)+'\nTotal ₹'+fmt(q.totalPaise)+'\nDeliver to '+s.address.name+', '+s.address.address+', '+s.address.city+', '+s.address.state+' '+s.address.pincode+'.\nConfirm order details before we send your unique secure Razorpay payment link.';
 return reply(current,'review',body,['ww_confirm_order','ww_change_address','ww_talk_team'],{reviewHash:q.quoteHash,reviewedTotalPaise:q.totalPaise});
}
