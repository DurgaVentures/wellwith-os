/** Read-only canonical acquisition classification for a fresh signed WA order.
 * No customer, lead, credential, price, message or order is written here.
 * Existing customer pricing is available only through the exact established
 * lead/customer/line link; a matching number alone never grants history. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction,DocumentSnapshot} from 'firebase-admin/firestore';
import {inspectIdentity} from './crmLeadWorkflow.js';
import {readLinkIdentity,revision} from './paymentLinkQuote.js';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {readProductPricePin,sameProductPricePin,type ProductPricePin} from './visualCheckoutProductPrice.js';
import {parseCheckoutQuote,type CheckoutMode} from './automationCheckoutModel.js';
import type {SubmittedAddress} from './visualAddressForm.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const mobile=(v:unknown)=>typeof v==='string'?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n];
type Scope={accountId:string;phoneNumberId:string};
type ScopeInput={scope:Scope;waId:string;conversationId:string};
export type NewCheckoutIdentity={kind:'new_unclaimed';proposedCustomerId:string;existingLeadId:string|null;leadRevision:string|null;leadLinkExists:boolean;identityPlanDigest:string};
export type VisualCheckoutIdentity=NewCheckoutIdentity|{kind:'existing_verified';customerId:string;leadId:string}|{kind:'held';reason:string};
const held=(reason:string):VisualCheckoutIdentity=>({kind:'held',reason});
const goodScope=(i:ScopeInput)=>i?.scope?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(i.scope.phoneNumberId)&&/^91[6-9]\d{9}$/.test(i.waId)&&i.conversationId===hash(i.scope.phoneNumberId+':'+i.waId);
export async function inspectVisualCheckoutIdentity(db:Firestore,tx:Transaction,i:ScopeInput):Promise<VisualCheckoutIdentity>{
 if(!goodScope(i))return held('invalid_signed_identity');
 const n=i.waId.slice(-10),canonical='online_'+n,alternate='mobile_'+n,customerRefs=[canonical,alternate],convRef=db.doc('whatsappConversations/'+i.conversationId),linkRef=db.doc('whatsappWorkflowLeadLinks/'+hash(n));
 const [conv,link,directory,one,two,credOne,credTwo,fenceOne,fenceTwo,credentials,...leadQueries]=await Promise.all([
  tx.get(convRef),tx.get(linkRef),tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile').limit(5001)),tx.get(db.doc('customers/'+canonical)),tx.get(db.doc('customers/'+alternate)),tx.get(db.doc('customerStoreCredentials/'+canonical)),tx.get(db.doc('customerStoreCredentials/'+alternate)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+canonical)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+alternate)),tx.get(db.collection('customerStoreCredentials').where('mobile','in',variants(n)).limit(3)),...['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('leads').where(k,'in',variants(n)).limit(3)))
 ]);
 if(conv.get('waId')!==i.waId||conv.get('phoneNumberId')!==i.scope.phoneNumberId)return held('conversation_identity_changed');
 if(directory.size>5000)return held('identity_directory_requires_index');
 const customerMatches=directory.docs.filter(d=>['mobile','mobileNormalized','alternateMobile'].some(k=>mobile(d.get(k))===n));
 const leads=new Map<string,DocumentSnapshot>();for(const q of leadQueries)for(const d of q.docs)leads.set(d.id,d);
 if(customerMatches.length>1||leads.size>1||credentials.size>1)return held('ambiguous_customer_or_lead');
 const match=customerMatches[0],lead=[...leads.values()][0];
 if(one.exists&&match?.id!==one.id||two.exists&&match?.id!==two.id)return held('canonical_customer_conflict');
 if(link.exists&&(!id(link.get('leadId'))||link.get('leadId')!==lead?.id))return held('canonical_lead_conflict');
 const canonicalLead=await inspectIdentity(db,tx,n);
 if(canonicalLead.kind==='blocked'||canonicalLead.kind==='existing'&&canonicalLead.leadId!==lead?.id||canonicalLead.kind==='new'&&lead)return held('lead_identity_conflict');
 if(match){
  if(credOne.exists&&match.id!==canonical||credTwo.exists&&match.id!==alternate||fenceOne.exists&&match.id!==canonical||fenceTwo.exists&&match.id!==alternate||credentials.docs.some(d=>d.id!==match.id))return held('existing_customer_credential_or_fence_conflict');
  if(!lead||!link.exists||lead.get('source')!=='WhatsApp'||lead.get('customerId')!==match.id||lead.get('whatsappConversationId')!==i.conversationId||mobile(lead.get('mobile'))!==n)return held('existing_customer_requires_verified_link');
  try{await readLinkIdentity(db,tx,{accountId:i.scope.accountId,phoneNumberId:i.scope.phoneNumberId,waId:i.waId,conversationId:i.conversationId,customerId:match.id,leadId:lead.id});return {kind:'existing_verified',customerId:match.id,leadId:lead.id};}catch{return held('existing_customer_identity_review');}
 }
 if(one.exists||two.exists||credOne.exists||credTwo.exists||!credentials.empty||fenceOne.exists||fenceTwo.exists||canonicalLead.kind==='new'&&canonicalLead.customer)return held('residual_customer_identity');
 // The standard new-customer price is not a way to overwrite or claim any
 // orphaned historical identity. Inspect the same canonical pricing keys.
 const history=await Promise.all([
  tx.get(db.collection('sales').where('customerMobile','in',variants(n)).limit(1)),tx.get(db.collection('sales').where('customerId','in',customerRefs).limit(1)),tx.get(db.collection('customerStoreOrders').where('customerId','in',customerRefs).limit(1)),tx.get(db.collection('customerStoreOrders').where('customerMobile','in',variants(n)).limit(1)),tx.get(db.collection('previousPurchases').where('customerId','in',customerRefs).limit(1))
 ]);
 if(history.some(x=>!x.empty))return held('historical_identity_review');
 if(lead&&(!id(lead.id)||lead.get('source')!=='WhatsApp'||lead.get('customerId')&&String(lead.get('customerId')).trim()||lead.get('whatsappConversationId')!==i.conversationId||mobile(lead.get('mobile'))!==n||!['new','contacted','follow_up'].includes(String(lead.get('stage'))) ||!hex(revision(lead))))return held('existing_lead_requires_review');
 const identity={kind:'new_unclaimed' as const,proposedCustomerId:canonical,existingLeadId:lead?.id??null,leadRevision:lead?revision(lead):null,leadLinkExists:link.exists};
 return {...identity,identityPlanDigest:checkoutDigest(['visual-new-customer-v1',i.scope,i.conversationId,hash(i.waId),identity])};
}
export type NewCheckoutTerms={schema:1;productId:string;sku:string;name:string;productRevision:string;quantity:number;paymentMode:CheckoutMode;unitPaise:number;gstRate:number;hsn:string;subtotalPaise:number;shippingPaise:number;totalPaise:number;paidNowPaise:number;collectiblePaise:number};
export async function provisionalNewCheckoutQuote(db:Firestore,tx:Transaction,i:ScopeInput&{address:SubmittedAddress;addressDigest:string;config:unknown;productPrice:ProductPricePin}){
 const identity=await inspectVisualCheckoutIdentity(db,tx,i);if(identity.kind!=='new_unclaimed')return {identity,terms:null,quoteDigest:null};
 const c=parseCheckoutQuote(i.config),a=i.address;
 if(!c?.productId||!a||a.mobile!==i.waId.slice(-10)||!Number.isSafeInteger(a.quantity)||a.quantity<1||a.quantity>20||hash(JSON.stringify({name:a.name,address:a.address,city:a.city,state:a.state,pincode:a.pincode,quantity:a.quantity,mobile:a.mobile}))!==i.addressDigest||!i.productPrice||i.productPrice.productId!==c.productId)return {identity:held('invalid_provisional_quote'),terms:null,quoteDigest:null};
 const p=await tx.get(db.doc('products/'+c.productId)),pin=readProductPricePin(p),gstRate=p.get('gstRate'),hsn=String(p.get('hsnCode')??'');
 if(!pin||!sameProductPricePin(i.productPrice,pin)||typeof gstRate!=='number'||!Number.isFinite(gstRate)||gstRate<0||gstRate>100)return {identity:held('product_price_changed'),terms:null,quoteDigest:null};
 const unitPaise=c.paymentMode==='cod'?pin.mrpPaise:pin.standardOnlinePaise,subtotalPaise=unitPaise*a.quantity;
 if(!Number.isSafeInteger(subtotalPaise)||subtotalPaise<=49900||subtotalPaise>100000000)return {identity:held('delivery_quote_requires_review'),terms:null,quoteDigest:null};
 const terms:NewCheckoutTerms={schema:1,productId:pin.productId,sku:pin.sku,name:pin.name,productRevision:pin.productRevision,quantity:a.quantity,paymentMode:c.paymentMode,unitPaise,gstRate,hsn,subtotalPaise,shippingPaise:0,totalPaise:subtotalPaise,paidNowPaise:c.paymentMode==='cod'?0:subtotalPaise,collectiblePaise:c.paymentMode==='cod'?subtotalPaise:0};
 return {identity,terms,quoteDigest:checkoutDigest(['visual-new-customer-provisional-quote-v1',identity.identityPlanDigest,i.addressDigest,terms])};
}
