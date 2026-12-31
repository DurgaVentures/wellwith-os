/** Separate link-only quote; no catalog, origin or native payment dependency. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {readPulpOffer,PULP_AD_PREPAID_PAISE} from './paymentLinkCampaignOffer.js';
import {assistedOrderQuote} from './assistedOrderQuote.js';
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const validHash=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
export const numeric=(s:unknown):s is string=>typeof s==='string'&&/^\d{1,64}$/.test(s);
export const integer=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>0;
const mobile=(v:unknown)=>{if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';let n=v.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';};
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
export const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const validName=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>=2&&v.trim().length<=100&&!/^(cash|walk[ -]?in( customer)?)$/i.test(v.trim());
export const revision=(snap:DocumentSnapshot)=>snap.updateTime?hash(snap.id+':'+snap.updateTime.seconds+':'+snap.updateTime.nanoseconds):'';
export class LinkPaymentReviewError extends Error{}
export function failLink(message:string):never{throw new LinkPaymentReviewError(message);}
type Recipient={name:string;addressLine1:string;addressLine2?:string;city:string;state:string;pincode:string};
type ConfirmedAddress={name:string;address:string;city:string;state:string;pincode:string};
/** Split the confirmed address without truncation or inventing a landmark.
 * Reject anything that cannot fit two exact Meta beneficiary lines. */
export function linkRecipientAddress(a:ConfirmedAddress):Recipient{
 if(!a||typeof a.address!=='string'||a.address!==a.address.trim()||a.address.length<8||a.address.length>201||/[\u0000-\u001f\u007f]/.test(a.address))failLink('Confirm the complete delivery address.');
 if(a.address.length<=100)return {name:a.name,addressLine1:a.address,city:a.city,state:a.state,pincode:a.pincode};
 for(let i=Math.min(100,a.address.length-2);i>=8;i--)if(a.address[i]===' '&&a.address[i-1]!==' '&&a.address[i+1]!==' '&&a.address.length-i-1<=100)return {name:a.name,addressLine1:a.address.slice(0,i),addressLine2:a.address.slice(i+1),city:a.city,state:a.state,pincode:a.pincode};
 return failLink('Confirm the complete delivery address.');
}
export type LinkQuoteInput={accountId:string;phoneNumberId:string;waId:string;conversationId:string;leadId:string;customerId:string;productId:string;sku:'pulp';quantity:1;address:ConfirmedAddress};
export type LinkIdentityInput=Pick<LinkQuoteInput,'accountId'|'phoneNumberId'|'waId'|'conversationId'|'leadId'|'customerId'>;
export async function readLinkIdentity(db:Firestore,tx:Transaction,c:LinkIdentityInput){
 const n=c.waId.slice(-10),customer=db.doc('customers/'+c.customerId),lead=db.doc('leads/'+c.leadId),conv=db.doc('whatsappConversations/'+c.conversationId);
 const [cust,l,v,link,directory,otherLeads,credentials,credential]=await Promise.all([
  tx.get(customer),tx.get(lead),tx.get(conv),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(n))),
  tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile').limit(5001)),
  tx.get(db.collection('leads').where('customerId','==',c.customerId).limit(2)),
  tx.get(db.collection('customerStoreCredentials').where('mobile','==',n).limit(2)),
  tx.get(db.doc('customerStoreCredentials/'+c.customerId))
 ]);
 if(directory.size>5000)failLink('Customer directory needs reviewed indexed identity protection.');
 const matches=directory.docs.filter(s=>['mobile','mobileNormalized','alternateMobile'].some(k=>mobile(s.data()[k])===n));
 const leadQueries=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('leads').where(k,'in',variants(n)).limit(2))));
 const leadIds=new Set(leadQueries.flatMap(q=>q.docs.map(d=>d.id)));
 const p=cust.data(),ld=l.data(),cv=v.data();
 if(matches.length!==1||matches[0].id!==cust.id||!p||p.status!=='active'||!['retail','online'].includes(String(p.type))||mobile(p.mobile)!==n||p.mobileNormalized!==n||!validName(p.name)||
  leadIds.size!==1||!leadIds.has(l.id)||!ld||mobile(ld.mobile)!==n||ld.customerId!==cust.id||ld.whatsappConversationId!==c.conversationId||link.data()?.leadId!==l.id||otherLeads.docs.some(x=>x.id!==l.id)||
  !cv||cv.phoneNumberId!==c.phoneNumberId||cv.waId!==c.waId||credentials.docs.some(x=>x.id!==cust.id)||credentials.size>1||
  (credential.exists&&(credential.data()?.customerId!==cust.id||mobile(credential.data()?.mobile)!==n)))failLink('Customer or CRM identity needs review.');
 // No credential creation or session: a legitimate new CRM-only customer is allowed.
 return {customer:p,customerRevision:revision(cust),credentialRevision:credential.exists?revision(credential):'none',leadRevision:revision(l),conversation:cv};
}

export function linkReviewedQuoteHash(c:LinkQuoteInput,productRevision:string,offerRevision:string,grossPaise:number,gstRate:number,hsn:string){const a=linkRecipientAddress(c.address);return hash(JSON.stringify(['wa-link-prepaid-quote-v1',c.customerId,c.productId,c.sku,1,[a.name,a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode],grossPaise,gstRate,hsn,0,'INR',productRevision,offerRevision]));}
export async function calculateLinkQuote(db:Firestore,tx:Transaction,c:LinkQuoteInput){
 const products=await tx.get(db.collection('products').where('sku','==',c.sku).limit(2));if(products.size!==1||products.docs[0].id!==c.productId||products.docs[0].data()?.status!=='active')failLink('Product identity needs review.');
 const product=products.docs[0],productRevision=revision(product),offer=await readPulpOffer(db,tx,product);if(!offer)failLink('Reviewed Pulp campaign offer is unavailable.');const a=linkRecipientAddress(c.address);
 if(typeof a.name!=='string'||a.name.trim()!==a.name||a.name.length<2||a.name.length>100||typeof a.city!=='string'||a.city.trim()!==a.city||a.city.length<2||a.city.length>70||typeof a.state!=='string'||a.state.trim()!==a.state||a.state.length<2||a.state.length>70||! /^[1-9]\d{5}$/.test(a.pincode))failLink('Confirmed delivery recipient needs review.');
 const details={name:a.name,address:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),city:a.city,state:a.state,pincode:a.pincode,alternateMobile:''};
 const q=await assistedOrderQuote(db)(tx,c.customerId,[{productId:product.id,quantity:1}],'prepaid',details),item=q.lines[0],floorPaise=Math.round(Number(product.data().minimumOnlinePrice)*100);
 if(q.lines.length!==1||!item||item.productId!==product.id||item.sku!=='pulp'||item.quantity!==1||q.shippingPaise!==0||q.codFeePaise!==0||item.unitPricePaise<PULP_AD_PREPAID_PAISE||!integer(floorPaise)||floorPaise>PULP_AD_PREPAID_PAISE||!Number.isFinite(item.gstRate)||item.gstRate<0||item.gstRate>100)failLink('Current server price or verified floor does not match the reviewed prepaid offer.');
 const offered={...item,unitPricePaise:PULP_AD_PREPAID_PAISE};return {item:offered,details,productRevision,offerRevision:offer.offerRevision,floorPaise,quoteHash:linkReviewedQuoteHash(c,productRevision,offer.offerRevision,offered.unitPricePaise,offered.gstRate,offered.hsn)};
}
export async function reviewLinkPrepaidQuote(db:Firestore,tx:Transaction,c:LinkQuoteInput,gateVersion:number,nowMs:number){
 if(!c||!numeric(c.accountId)||!numeric(c.phoneNumberId)||typeof c.waId!=='string'||!/^91[6-9]\d{9}$/.test(c.waId)||c.conversationId!==hash(c.phoneNumberId+':'+c.waId)||!id(c.customerId)||!id(c.leadId)||!id(c.productId)||c.sku!=='pulp'||c.quantity!==1||!integer(gateVersion)||!integer(nowMs))failLink('Verified link quote needs a signed conversation and customer.');
 const ident=await readLinkIdentity(db,tx,c),last=millis(ident.conversation.lastInboundAt);if(last===null||last>nowMs||nowMs-last>=24*3600000)failLink('WhatsApp customer service window is not open.');
 const q=await calculateLinkQuote(db,tx,c);return {source:'trusted-server-quote' as const,paymentMode:'razorpay_link' as const,gateVersion,productId:q.item.productId,sku:'pulp' as const,quantity:1 as const,currency:'INR' as const,unitPricePaise:q.item.unitPricePaise,shippingPaise:0,totalPaise:q.item.unitPricePaise,floorPaise:q.floorPaise,quoteHash:q.quoteHash,verifiedAtMs:nowMs,conversationId:c.conversationId,waId:c.waId,phoneNumberId:c.phoneNumberId,leadId:c.leadId,customerId:c.customerId,address:c.address,deliveryValidated:true as const,productAvailable:true as const};
}
