/** Razorpay Payment Links exact provider protocol. No actual external call in
 * tests; the runtime owns durable claims and hard-off release. */
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const obj=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export const validLinkReference=(v:unknown):v is string=>typeof v==='string'&&/^wwl_[a-f0-9]{30}$/.test(v);
export const paymentLinkReference=(digest:string)=>{if(!/^[a-f0-9]{64}$/.test(digest))throw Error('Invalid confirmation digest');return 'wwl_'+hash(['wa-link-reference-v1',digest]).slice(0,30);};
export const validVisualCheckoutReference=(v:unknown):v is string=>typeof v==='string'&&/^wwv_[a-f0-9]{30}$/.test(v);
export const visualCheckoutLinkReference=(digest:string)=>{if(!/^[a-f0-9]{64}$/.test(digest))throw Error('Invalid confirmation digest');return 'wwv_'+hash(['visual-checkout-reference-v1',digest]).slice(0,30);};
export const validOwnerVerificationReference=(v:unknown):v is string=>typeof v==='string'&&/^wwt_[a-f0-9]{30}$/.test(v);
const linkId=(v:unknown):v is string=>typeof v==='string'&&/^plink_[A-Za-z0-9]{1,80}$/.test(v),orderId=(v:unknown):v is string=>typeof v==='string'&&/^order_[A-Za-z0-9]{1,80}$/.test(v),paymentId=(v:unknown):v is string=>typeof v==='string'&&/^pay_[A-Za-z0-9]{1,80}$/.test(v);
const methods=new Set(['upi','card','netbanking','wallet']);
const time=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
export const safePaymentLinkUrl=(v:unknown):v is string=>typeof v==='string'&&/^https:\/\/rzp\.io\/(?:i|rzp)\/[A-Za-z0-9]{4,80}$/.test(v);
export type LinkExpected={reference:string;totalPaise:number;createdAtMs:number;expiresAtMs:number;linkId?:string};
type LinkProtocol='order'|'owner_verification'|'visual_checkout';
const validProtocolReference=(v:unknown,p:LinkProtocol)=>p==='order'?validLinkReference(v):p==='visual_checkout'?validVisualCheckoutReference(v):validOwnerVerificationReference(v);
function expected(e:LinkExpected,protocol:LinkProtocol){return validProtocolReference(e.reference,protocol)&&(protocol==='visual_checkout'?Number.isSafeInteger(e.totalPaise)&&e.totalPaise>=100&&e.totalPaise<=100000000:e.totalPaise===(protocol==='order'?74900:100))&&time(e.createdAtMs)&&time(e.expiresAtMs)&&e.expiresAtMs>e.createdAtMs;}
function buildLinkRequest(e:LinkExpected,protocol:LinkProtocol){if(!expected(e,protocol)||e.expiresAtMs-e.createdAtMs>60*60000||(protocol==='owner_verification'&&e.expiresAtMs-e.createdAtMs<20*60000))throw Error('Invalid reviewed link order');return {amount:e.totalPaise,currency:'INR',accept_partial:false,expire_by:Math.floor(e.expiresAtMs/1000),reference_id:e.reference,description:protocol==='owner_verification'?'WELLWITH OWNER VERIFICATION INR 1 - no order or fulfilment':'WELLWITH confirmed order',notify:{sms:false,email:false},reminder_enable:false,notes:{wellwith_reference:e.reference}};}
export const buildPaymentLinkRequest=(e:LinkExpected)=>buildLinkRequest(e,'order');
export const buildVisualCheckoutLinkRequest=(e:LinkExpected)=>buildLinkRequest(e,'visual_checkout');
export const buildOwnerVerificationRequest=(e:LinkExpected)=>buildLinkRequest(e,'owner_verification');
function matches(e:LinkExpected,v:unknown,requireNotes:boolean,protocol:LinkProtocol){return expected(e,protocol)&&obj(v)&&linkId(v.id)&&(!e.linkId||v.id===e.linkId)&&v.reference_id===e.reference&&v.amount===e.totalPaise&&v.currency==='INR'&&v.accept_partial===false&&v.upi_link===false&&v.expire_by===Math.floor(e.expiresAtMs/1000)&&(!requireNotes||(obj(v.notes)&&v.notes.wellwith_reference===e.reference));}
function parseCreated(e:LinkExpected,v:unknown,protocol:LinkProtocol){if(!matches(e,v,true,protocol)||!obj(v)||v.status!=='created'||v.amount_paid!==0||!safePaymentLinkUrl(v.short_url)||v.reminder_enable!==false||v.notify?.sms!==false||v.notify?.email!==false||v.notify?.whatsapp===true||v.callback_url||!time(v.created_at)||v.created_at*1000<e.createdAtMs-60000||v.created_at*1000>e.expiresAtMs)return null;return {linkId:v.id as string,shortUrl:v.short_url};}
function parseRecovered(e:LinkExpected,v:unknown,protocol:LinkProtocol){if(!obj(v)||!Array.isArray(v.payment_links)||v.payment_links.length!==1)return null;return parseCreated(e,v.payment_links[0],protocol);}
export const parseCreatedLink=(e:LinkExpected,v:unknown)=>parseCreated(e,v,'order');
export const parseRecoveredLink=(e:LinkExpected,v:unknown)=>parseRecovered(e,v,'order');
export const parseVisualCheckoutCreatedLink=(e:LinkExpected,v:unknown)=>parseCreated(e,v,'visual_checkout');
export const parseVisualCheckoutRecoveredLink=(e:LinkExpected,v:unknown)=>parseRecovered(e,v,'visual_checkout');
export const parseOwnerVerificationLink=(e:LinkExpected,v:unknown)=>parseCreated(e,v,'owner_verification');
export const parseRecoveredOwnerVerificationLink=(e:LinkExpected,v:unknown)=>parseRecovered(e,v,'owner_verification');
export type LinkSignal={linkId:string;paymentId:string;orderId:string;method:string;captureAtMs:number;eventDigest:string};
/** HMAC raw signed payment_link.paid only. The documented webhook order
 * entity's ID may be bare; payment/order linkage must match exact suffix. */
export function validLinkWebhookSignature(raw:Buffer,signature:string,secret:string){if(!Buffer.isBuffer(raw)||!raw.length||raw.length>131072||typeof signature!=='string'||! /^[a-fA-F0-9]{64}$/.test(signature)||!secret)return false;const actual=createHmac('sha256',secret).update(raw).digest(),claimed=Buffer.from(signature,'hex');return timingSafeEqual(actual,claimed);}
function readSignedCapture(raw:Buffer,signature:string,secret:string,eventId:string,e:LinkExpected,now:number,protocol:LinkProtocol):LinkSignal|null{
 if(!expected(e,protocol)||!validLinkWebhookSignature(raw,signature,secret)||typeof eventId!=='string'||! /^[A-Za-z0-9_-]{1,150}$/.test(eventId))return null;
 let body:any;try{body=JSON.parse(raw.toString('utf8'));}catch{return null;}
 if(body?.entity!=='event'||body.event!=='payment_link.paid'||typeof body.account_id!=='string'||! /^acc_[A-Za-z0-9]{1,80}$/.test(body.account_id)||!time(body.created_at)||body.created_at*1000>now+60000)return null;
 const l=body.payload?.payment_link?.entity,p=body.payload?.payment?.entity,o=body.payload?.order?.entity;
 if(!matches(e,l,false,protocol)||!obj(l)||l.status!=='paid'||l.amount_paid!==e.totalPaise||!obj(p)||!paymentId(p.id)||!orderId(p.order_id)||l.order_id!==p.order_id||p.amount!==e.totalPaise||p.currency!=='INR'||p.status!=='captured'||p.captured!==true||p.amount_refunded!==0||p.refund_status!==null||!methods.has(p.method)||!time(p.created_at)||p.created_at*1000<e.createdAtMs-60000||p.created_at*1000>now+60000||!time(l.updated_at)||l.updated_at<p.created_at||l.updated_at*1000>now+60000||!obj(o)||![p.order_id,p.order_id.slice(6)].includes(o.id)||o.status!=='paid'||o.amount!==e.totalPaise||o.amount_paid!==e.totalPaise||o.amount_due!==0||o.currency!=='INR'||o.receipt!==e.reference)return null;
 return {linkId:l.id,paymentId:p.id,orderId:p.order_id,method:p.method,captureAtMs:l.updated_at*1000,eventDigest:hash(['razorpay-link-paid',eventId,e.reference,l.id,p.id,p.order_id])};
}
export const readSignedLinkCapture=(raw:Buffer,signature:string,secret:string,eventId:string,e:LinkExpected,now:number)=>readSignedCapture(raw,signature,secret,eventId,e,now,'order');
export function readSignedVisualCheckoutCapture(raw:Buffer,signature:string,secret:string,eventId:string,e:LinkExpected,now:number,merchantAccountId:string){
 if(!/^acc_[A-Za-z0-9]{1,80}$/.test(merchantAccountId))return null;
 const signal=readSignedCapture(raw,signature,secret,eventId,e,now,'visual_checkout');
 if(!signal)return null;
 try{return JSON.parse(raw.toString('utf8')).account_id===merchantAccountId?signal:null;}catch{return null;}
}
export const readSignedOwnerVerificationCapture=(raw:Buffer,signature:string,secret:string,eventId:string,e:LinkExpected,now:number)=>readSignedCapture(raw,signature,secret,eventId,e,now,'owner_verification');
function verifyCapture(e:LinkExpected,s:LinkSignal,l:unknown,p:unknown,o:unknown,protocol:LinkProtocol){
 if(!matches(e,l,true,protocol)||!obj(l)||l.id!==s.linkId||l.status!=='paid'||l.amount_paid!==e.totalPaise||!time(l.updated_at)||l.updated_at*1000<s.captureAtMs||l.order_id!==s.orderId||!Array.isArray(l.payments)||l.payments.length>30||!l.payments.every(obj))return null;
 const captured=l.payments.filter((x:any)=>x.status==='captured');if(captured.length!==1||captured[0].payment_id!==s.paymentId||captured[0].amount!==e.totalPaise||captured[0].method!==s.method)return null;
 if(!obj(p)||p.id!==s.paymentId||p.order_id!==s.orderId||p.status!=='captured'||p.captured!==true||p.amount!==e.totalPaise||p.currency!=='INR'||p.method!==s.method||p.amount_refunded!==0||p.refund_status!==null||!obj(o)||o.id!==s.orderId||o.receipt!==e.reference||o.status!=='paid'||o.amount!==e.totalPaise||o.amount_paid!==e.totalPaise||o.amount_due!==0||o.currency!=='INR')return null;
 return {...s,captureAtMs:Math.max(s.captureAtMs,l.updated_at*1000),totalPaise:e.totalPaise};
}
export const verifyLinkCapture=(e:LinkExpected,s:LinkSignal,l:unknown,p:unknown,o:unknown)=>verifyCapture(e,s,l,p,o,'order');
export const verifyVisualCheckoutCapture=(e:LinkExpected,s:LinkSignal,l:unknown,p:unknown,o:unknown)=>verifyCapture(e,s,l,p,o,'visual_checkout');
export const verifyOwnerVerificationCapture=(e:LinkExpected,s:LinkSignal,l:unknown,p:unknown,o:unknown)=>verifyCapture(e,s,l,p,o,'owner_verification');
async function boundedJson(res:Response){if(!res.ok){await res.body?.cancel().catch(()=>undefined);throw Error('Provider unavailable');}const rd=res.body?.getReader();if(!rd)throw Error('Provider unavailable');const chunks:Uint8Array[]=[];let n=0;try{while(true){const r=await rd.read();if(r.done)break;n+=r.value.byteLength;if(n>65536)throw Error('Provider response too large');chunks.push(r.value);}}finally{await rd.cancel().catch(()=>undefined);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
function makeRazorpayLinkProvider(key:string,secret:string,protocol:LinkProtocol,fetcher:typeof fetch){if(!key.startsWith('rzp_live_')||!secret)throw Error('Live link credentials unavailable');const base='https://api.razorpay.com/v1/',auth='Basic '+Buffer.from(key+':'+secret).toString('base64');const get=(path:string)=>fetcher(base+path,{method:'GET',headers:{Authorization:auth},redirect:'error',signal:AbortSignal.timeout(7000)}).then(boundedJson);
 return {create:(e:LinkExpected)=>fetcher(base+'payment_links',{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(buildLinkRequest(e,protocol)),redirect:'error',signal:AbortSignal.timeout(7000)}).then(boundedJson),recover:(r:string)=>{if(!validProtocolReference(r,protocol))throw Error('Invalid reference');const query=new URLSearchParams({reference_id:r,count:'2'});return get('payment_links?'+query);},link:(id:string)=>{if(!linkId(id))throw Error('Invalid link');return get('payment_links/'+id);},payment:(id:string)=>{if(!paymentId(id))throw Error('Invalid payment');return get('payments/'+id);},order:(id:string)=>{if(!orderId(id))throw Error('Invalid order');return get('orders/'+id);}};
}
export const razorpayPaymentLinkProvider=(key:string,secret:string,fetcher:typeof fetch=fetch)=>makeRazorpayLinkProvider(key,secret,'order',fetcher);
export const razorpayOwnerVerificationProvider=(key:string,secret:string,fetcher:typeof fetch=fetch)=>makeRazorpayLinkProvider(key,secret,'owner_verification',fetcher);
/** Disconnected typed CTA candidate. Cloud CTA primary docs currently could
 * not be retrieved; production gate requires separate own-test provider proof.
 * No fallback text or automatic resend. */
export function paymentLinkCtaPayload(waId:string,url:string){if(!/^91[6-9]\d{9}$/.test(waId)||!safePaymentLinkUrl(url))throw Error('Invalid payment message scope');return {messaging_product:'whatsapp',recipient_type:'individual',to:waId,type:'interactive',interactive:{type:'cta_url',body:{text:'ನೀವು confirm ಮಾಡಿದ WELLWITH order amount: ₹749.\nPayment verified ಆದ ನಂತರ order update ನೀಡುತ್ತೇವೆ.'},action:{name:'cta_url',parameters:{display_text:'Pay Now',url}}}};}
export async function sendSecurePaymentLink(line:string,waId:string,url:string,token:string,fetcher:typeof fetch=fetch){if(!/^\d{1,64}$/.test(line)||!token)throw Error('Invalid payment message scope');const r=await boundedJson(await fetcher('https://graph.facebook.com/v27.0/'+line+'/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(paymentLinkCtaPayload(waId,url)),redirect:'error',signal:AbortSignal.timeout(7000)}));if(!Array.isArray(r?.contacts)||r.contacts.length!==1||r.contacts[0]?.wa_id!==waId||!Array.isArray(r.messages)||r.messages.length!==1||typeof r.messages[0]?.id!=='string'||! /^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(r.messages[0].id))throw Error('Send outcome unknown');return r.messages[0].id as string;}

/** Product-neutral reviewed protocol, separately invoked from legacy Pulp and
 * INR1 verification. Fetch adapter is explicit; no default network caller. */
export const razorpayVisualCheckoutLinkProvider=(key:string,secret:string,fetcher:typeof fetch)=>makeRazorpayLinkProvider(key,secret,'visual_checkout',fetcher);
export function visualCheckoutCtaPayload(waId:string,url:string,totalPaise:number){
 if(!/^91[6-9]\d{9}$/.test(waId)||!safePaymentLinkUrl(url)||!Number.isSafeInteger(totalPaise)||totalPaise<100||totalPaise>100000000)throw Error('Invalid reviewed payment message scope or price');
 const amount=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:totalPaise%100?2:0,maximumFractionDigits:2}).format(totalPaise/100);
 return {messaging_product:'whatsapp',recipient_type:'individual',to:waId,type:'interactive',interactive:{type:'cta_url',body:{text:'Your confirmed WELLWITH order: '+amount+'. Payment verified ಆದ ನಂತರ order update ನೀಡುತ್ತೇವೆ.'},action:{name:'cta_url',parameters:{display_text:'Pay Now',url}}}};
}
export async function sendVisualCheckoutPaymentLink(line:string,waId:string,url:string,totalPaise:number,token:string,fetcher:typeof fetch){
 if(!/^\d{1,64}$/.test(line)||!token)throw Error('Invalid payment message scope');
 const r=await boundedJson(await fetcher('https://graph.facebook.com/v27.0/'+line+'/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(visualCheckoutCtaPayload(waId,url,totalPaise)),redirect:'error',signal:AbortSignal.timeout(7000)}));
 if(!Array.isArray(r?.contacts)||r.contacts.length!==1||r.contacts[0]?.wa_id!==waId||!Array.isArray(r.messages)||r.messages.length!==1||typeof r.messages[0]?.id!=='string'||!/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(r.messages[0].id))throw Error('Send outcome unknown');
 return {contacts:[{wa_id:waId}],messages:[{id:r.messages[0].id as string}]};
}
