/** Product-neutral visual checkout quote. Read-only; only canonical verified
 * identity and server Product Master/previous-purchase pricing are used. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {priceCustomerCart} from '../customerStore/checkoutPricing.js';
import {readPulpOffer} from './paymentLinkCampaignOffer.js';
import {hash,id,numeric,validHash,revision,linkRecipientAddress,failLink} from './paymentLinkQuote.js';
import {readVisualLinkIdentity as readLinkIdentity,type LinkIdentityInput} from './visualCheckoutIdentity.js';

export type CheckoutAddress={name:string;address:string;city:string;state:string;pincode:string};
export type CheckoutCartItem={productId:string;quantity:number};
export type VisualCheckoutQuoteInput=LinkIdentityInput&{items:CheckoutCartItem[];address:CheckoutAddress;paymentMode:'prepaid';reviewedOffer?:'pulp'};
export type VisualCheckoutLine={productId:string;sku:string;name:string;quantity:number;unitPaise:number;linePaise:number;gstRate:number;hsn:string;pricingBasis:string;productRevision:string};
function canonical(value:unknown):unknown{
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical((value as Record<string,unknown>)[k])]));
 return value;
}
export const checkoutDigest=(value:unknown)=>hash(JSON.stringify(canonical(value))??'undefined');
const validAmount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=100000000;
const paise=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&Math.round(n*100)/100===n?Math.round(n*100):0;
const nonempty=(v:unknown,max:number)=>typeof v==='string'&&v.trim()===v&&v.length>=2&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
function identityInput(i:LinkIdentityInput){return i&&numeric(i.accountId)&&numeric(i.phoneNumberId)&&/^91[6-9]\d{9}$/.test(i.waId)&&i.conversationId===hash(i.phoneNumberId+':'+i.waId)&&id(i.customerId)&&id(i.leadId);}
export function validateVisualCheckoutAddress(a:CheckoutAddress){
 if(!a||!nonempty(a.name,100)||!nonempty(a.city,70)||!nonempty(a.state,70)||!/^[1-9]\d{5}$/.test(a.pincode))failLink('Confirm the complete delivery address.');
 return linkRecipientAddress(a);
}
function cartItems(v:CheckoutCartItem[]){
 if(!Array.isArray(v)||!v.length||v.length>20||v.some(i=>!i||!id(i.productId)||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100)||new Set(v.map(i=>i.productId)).size!==v.length)failLink('Select valid products and quantities.');
 return [...v].sort((a,b)=>a.productId.localeCompare(b.productId));
}
export async function quoteVisualCheckout(db:Firestore,tx:Transaction,i:VisualCheckoutQuoteInput){
 if(!identityInput(i)||i.paymentMode!=='prepaid'||i.reviewedOffer!==undefined&&i.reviewedOffer!=='pulp')failLink('Verified checkout identity and payment method required.');
 const address=validateVisualCheckoutAddress(i.address),cart=cartItems(i.items);
 const [identity,products]=await Promise.all([readLinkIdentity(db,tx,i),tx.getAll(...cart.map(x=>db.doc('products/'+x.productId)))]);
 const prices=await priceCustomerCart(db,i.customerId,identity.customer,products,new Map(cart.map(x=>[x.productId,x.quantity])),null,tx,true);
 let offerRevision:string|null=null;
 if(i.reviewedOffer==='pulp'&&(cart.length!==1||cart[0].quantity!==1||products[0].data()?.sku!=='pulp'))failLink('Reviewed product offer does not match the selected cart.');
 const offer=i.reviewedOffer==='pulp'?await readPulpOffer(db,tx,products[0]):null;if(i.reviewedOffer==='pulp'&&!offer)failLink('Reviewed offer changed. Obtain a new quote.');if(offer)offerRevision=offer.offerRevision;
 const lines:VisualCheckoutLine[]=prices.map((x,n)=>{
  const p=products[n].data(),productRevision=revision(products[n]),base=paise(x.unitPrice);
  // A reviewed promotion may improve the eligible price, never increase a
  // returning customer's lower verified price or violate Product Master floor.
  const unit=offer?Math.min(base,offer.prepaidPaise):base;
  if(!p||products[n].id!==x.productId||!validHash(productRevision)||p.status!=='active'||!nonempty(x.name,250)||typeof x.sku!=='string'||!x.sku.trim()||x.sku.length>100||!validAmount(unit)||!Number.isFinite(x.gstRate)||x.gstRate<0||x.gstRate>100||!validAmount(unit*x.quantity))failLink('Product Master price or identity needs review.');
  if(offer&&unit<offer.floorPaise)failLink('Reviewed price is below the permitted minimum.');
  return {productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPaise:unit,linePaise:unit*x.quantity,gstRate:x.gstRate,hsn:String(p.hsnCode??x.hsn??''),pricingBasis:offer&&unit<base?'reviewed_pulp_offer':x.pricingBasis,productRevision};
 });
 const subtotalPaise=lines.reduce((n,x)=>n+x.linePaise,0);
 if(!validAmount(subtotalPaise)||subtotalPaise<=49900)failLink('Delivery charge requires a verified shipment quote for this order.');
 const quote={schema:1 as const,paymentMode:'prepaid' as const,currency:'INR' as const,customerId:i.customerId,leadId:i.leadId,accountId:i.accountId,phoneNumberId:i.phoneNumberId,conversationId:i.conversationId,waId:i.waId,customerRevision:identity.customerRevision,credentialRevision:identity.credentialRevision,leadRevision:identity.leadRevision,address,lines,offerRevision,subtotalPaise,shippingPaise:0,totalPaise:subtotalPaise};
 return {...quote,quoteDigest:checkoutDigest(['visual-checkout-quote-v1',quote])};
}
export type VisualCheckoutQuote=Awaited<ReturnType<typeof quoteVisualCheckout>>;

export function verifyVisualCheckoutQuoteDigest(q:VisualCheckoutQuote){if(!q||!validHash(q.quoteDigest))return false;const {quoteDigest,...rest}=q;return checkoutDigest(['visual-checkout-quote-v1',rest])===quoteDigest;}
