/** COD quote/accounting design only. This module has no provider, order,
 * inventory, invoice or settlement mutation. Do not use a deposit as full paid. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {id,hash,revision,validHash,readLinkIdentity,failLink,type LinkIdentityInput} from './paymentLinkQuote.js';
import {validateVisualCheckoutAddress,type CheckoutAddress,type CheckoutCartItem} from './visualCheckoutQuote.js';
export const COD_ADVANCE_PAISE=10000;
export type CodDepositAccounting={totalPaise:number;advanceDuePaise:number;collectiblePaise:number;advanceCapturedPaise:0;settledPaise:0;state:'quote_only'};
export function codDepositSplit(totalPaise:number,shippingPaise:number):CodDepositAccounting{
 if(!Number.isSafeInteger(totalPaise)||totalPaise<=COD_ADVANCE_PAISE||totalPaise>100000000||shippingPaise!==0)failLink('COD requires a verified total, delivery charge and collectible balance.');
 return {totalPaise,advanceDuePaise:COD_ADVANCE_PAISE,collectiblePaise:totalPaise-COD_ADVANCE_PAISE,advanceCapturedPaise:0,settledPaise:0,state:'quote_only'};
}
export async function reviewVisualCodDeposit(db:Firestore,tx:Transaction,i:LinkIdentityInput&{items:CheckoutCartItem[];address:CheckoutAddress}){
 if(!i||!id(i.customerId)||!id(i.leadId)||i.conversationId!==hash(i.phoneNumberId+':'+i.waId)||!/^91[6-9]\d{9}$/.test(i.waId)||!Array.isArray(i.items)||!i.items.length||i.items.length>20||i.items.some(x=>!x||!id(x.productId)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>100)||new Set(i.items.map(x=>x.productId)).size!==i.items.length)failLink('Verified COD checkout identity required.');
 const address=validateVisualCheckoutAddress(i.address),cart=[...i.items].sort((a,b)=>a.productId.localeCompare(b.productId));
 const [identity,products]=await Promise.all([readLinkIdentity(db,tx,i),tx.getAll(...cart.map(x=>db.doc('products/'+x.productId)))]);
 const lines=products.map((s,n)=>{const p=s.data(),mrp=typeof p?.mrp==='number'&&Number.isFinite(p.mrp)&&Math.round(p.mrp*100)/100===p.mrp?Math.round(p.mrp*100):0,rev=revision(s);if(!p||p.status!=='active'||!validHash(rev)||!Number.isSafeInteger(mrp)||mrp<=0||typeof p.sku!=='string'||!p.sku.trim())failLink('COD requires an explicit active Product Master MRP.');return {productId:s.id,sku:p.sku,quantity:cart[n].quantity,unitMrpPaise:mrp,linePaise:mrp*cart[n].quantity,productRevision:rev};});
 const total=lines.reduce((sum,x)=>sum+x.linePaise,0);if(total<=49900)failLink('COD requires a verified delivery charge for this order.');
 const quote={schema:1 as const,paymentMode:'cod_advance_review' as const,currency:'INR' as const,customerId:i.customerId,leadId:i.leadId,conversationId:i.conversationId,customerRevision:identity.customerRevision,leadRevision:identity.leadRevision,address,lines,shippingPaise:0,...codDepositSplit(total,0)};
 return {...quote,quoteDigest:hash(JSON.stringify(['visual-cod-deposit-review-v1',quote]))};
}
