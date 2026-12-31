/** Full COD: no advance, no gateway capture, no paid sale until a verified
 * collection receipt. This pure model does not write any business records. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {id,hash,numeric,revision,validHash,failLink} from './paymentLinkQuote.js';
import {readVisualLinkIdentity as readLinkIdentity,type LinkIdentityInput} from './visualCheckoutIdentity.js';
import {validateVisualCheckoutAddress,checkoutDigest,type CheckoutAddress,type CheckoutCartItem,type VisualCheckoutLine} from './visualCheckoutQuote.js';
export type VisualFullCodQuoteInput=LinkIdentityInput&{items:CheckoutCartItem[];address:CheckoutAddress;paymentMode:'cod'};
const validAmount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=100000000;
const paise=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&Math.round(n*100)/100===n?Math.round(n*100):0;
export async function quoteVisualFullCod(db:Firestore,tx:Transaction,i:VisualFullCodQuoteInput){
 if(!i||i.paymentMode!=='cod'||!numeric(i.accountId)||!numeric(i.phoneNumberId)||!id(i.customerId)||!id(i.leadId)||i.conversationId!==hash(i.phoneNumberId+':'+i.waId)||!/^91[6-9]\d{9}$/.test(i.waId)||!Array.isArray(i.items)||!i.items.length||i.items.length>20||i.items.some(x=>!x||!id(x.productId)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>100)||new Set(i.items.map(x=>x.productId)).size!==i.items.length)failLink('Verified COD checkout identity required.');
 const address=validateVisualCheckoutAddress(i.address),cart=[...i.items].sort((a,b)=>a.productId.localeCompare(b.productId));
 const [identity,products]=await Promise.all([readLinkIdentity(db,tx,i),tx.getAll(...cart.map(x=>db.doc('products/'+x.productId)))]);
 const lines:VisualCheckoutLine[]=products.map((s,n)=>{const p=s.data(),mrp=paise(p?.mrp),rev=revision(s),quantity=cart[n].quantity,rate=p?.gstRate;
 if(!p||p.status!=='active'||!validHash(rev)||!validAmount(mrp)||!validAmount(mrp*quantity)||typeof p.sku!=='string'||!p.sku.trim()||p.sku.length>100||typeof p.name!=='string'||!p.name.trim()||p.name.length>250||typeof rate!=='number'||!Number.isFinite(rate)||rate<0||rate>100)failLink('COD requires an explicit active Product Master MRP and tax.');
 return {productId:s.id,sku:p.sku,name:p.name,quantity,unitPaise:mrp,linePaise:mrp*quantity,gstRate:rate,hsn:String(p.hsnCode??''),pricingBasis:'cod_mrp',productRevision:rev};});
 const subtotalPaise=lines.reduce((sum,x)=>sum+x.linePaise,0);if(!validAmount(subtotalPaise)||subtotalPaise<=49900)failLink('COD requires a verified delivery charge for this order.');
 const quote={schema:1 as const,paymentMode:'cod' as const,currency:'INR' as const,customerId:i.customerId,leadId:i.leadId,accountId:i.accountId,phoneNumberId:i.phoneNumberId,conversationId:i.conversationId,waId:i.waId,customerRevision:identity.customerRevision,credentialRevision:identity.credentialRevision,leadRevision:identity.leadRevision,address,lines,subtotalPaise,shippingPaise:0,totalPaise:subtotalPaise,advancePaise:0,collectiblePaise:subtotalPaise};
 return {...quote,quoteDigest:checkoutDigest(['visual-full-cod-quote-v1',quote])};
}
export type VisualFullCodQuote=Awaited<ReturnType<typeof quoteVisualFullCod>>;
export function verifyFullCodQuote(q:VisualFullCodQuote){
 if(!q||q.schema!==1||q.paymentMode!=='cod'||q.currency!=='INR'||q.advancePaise!==0||!validAmount(q.totalPaise)||q.shippingPaise!==0||q.subtotalPaise!==q.totalPaise||q.collectiblePaise!==q.totalPaise||!Array.isArray(q.lines)||!q.lines.length||q.lines.some(x=>x.pricingBasis!=='cod_mrp'||!validAmount(x.unitPaise)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.linePaise!==x.unitPaise*x.quantity)||q.lines.reduce((n,x)=>n+x.linePaise,0)!==q.totalPaise||!validHash(q.quoteDigest))return false;
 const {quoteDigest,...rest}=q;return checkoutDigest(['visual-full-cod-quote-v1',rest])===quoteDigest;
}
export const fullCodOrderId=(confirmationDigest:string)=>{if(!validHash(confirmationDigest))failLink('Invalid COD confirmation identity.');return 'wac_'+confirmationDigest;};
export function fullCodUnpaidPayment(totalPaise:number){if(!validAmount(totalPaise))failLink('Invalid COD amount.');return {provider:'cod' as const,method:'cod' as const,status:'awaiting_collection' as const,paidPaise:0,collectiblePaise:totalPaise};}
/** Acceptance projection, not a new acceptance callable. Existing ONL invoice
 * transaction must call this only for exact signed COD orders and preserve its
 * existing stock/GST/sequence/permissions. */
export function fullCodAcceptanceProjection(order:Record<string,any>,verifiedTotalPaise:number){
 if(!validAmount(verifiedTotalPaise)||order.status!=='cod_pending_stock_check'||order.source!=='whatsapp_visual_full_cod_checkout'||order.currency!=='INR'||paise(order.total)!==verifiedTotalPaise||order.payment?.provider!=='cod'||order.payment?.method!=='cod'||order.payment?.status!=='awaiting_collection'||order.payment?.paidPaise!==0||order.payment?.collectiblePaise!==verifiedTotalPaise||order.payment.paymentId!==undefined||order.payment.orderId!==undefined||order.paidAt!==undefined||!validHash(order.visualCheckout?.quoteDigest)||!validHash(order.visualCheckout?.confirmationDigest)||!validHash(order.visualCheckout?.confirmationMessageId))failLink('Only exact unpaid signed COD orders can be accepted.');
 const amount=verifiedTotalPaise/100;
 return {sale:{paymentMode:'COD',paymentStatus:'unpaid',paidAmount:0,balanceDue:amount,sourcePaymentId:null},dispatch:{codAmount:amount,shippingCharge:0},history:{orderType:'unpaid_cod_online_order',previousStatus:'cod_pending_stock_check'},payment:fullCodUnpaidPayment(verifiedTotalPaise)};
}

/** Exact immutable accepted order fields, bound to private signed receipt. */
export function fullCodImmutableOrderDigest(o:Record<string,any>){return checkoutDigest(['full-cod-order-v1',o.source,o.currency,o.customerId,o.customerName,o.customerMobile,o.deliveryName,o.deliveryAddress,o.deliveryAddressLine,o.deliveryCity,o.deliveryState,o.deliveryPincode,o.items,o.subtotal,o.deliveryCharge,o.total,o.visualCheckout]);}
export function verifyFullCodReceipt(orderId:string,order:Record<string,any>,receipt:Record<string,any>|undefined){
 const v=order.visualCheckout;if(!v||!validHash(v.confirmationDigest)||fullCodOrderId(v.confirmationDigest)!==orderId||!receipt||receipt.schema!==1||receipt.source!=='signed_visual_cod_confirmation'||receipt.orderId!==orderId||receipt.confirmationDigest!==v.confirmationDigest||receipt.confirmationMessageId!==v.confirmationMessageId||receipt.quoteDigest!==v.quoteDigest||receipt.immutableOrderDigest!==fullCodImmutableOrderDigest(order))failLink('Signed COD order receipt does not match.');return true;
}

/** Read-only verified COD collection status. An actual existing staff receipt,
 * exact sale/order binding, receipt request record and fully reconciled gross
 * amount are required. No delivery status is monetary evidence. */
export type CodCollectionState='awaiting_collection'|'verified_receipt'|'collection_review'|'reversal_review';
export async function readFullCodCollection(db:Firestore,tx:Transaction,orderId:string,order:Record<string,any>):Promise<{state:CodCollectionState;collectiblePaise:number;receivedPaise:number;receiptNo?:string}>{
 const gross=paise(order.total),base={collectiblePaise:gross,receivedPaise:0};
 if(['rto','returned','cancelled','rejected'].includes(order.status))return {state:'reversal_review',...base};
 if(!id(order.saleId)||!order.invoiceNo)return {state:'awaiting_collection',...base};
 const [sale,dispatch]=await Promise.all([tx.get(db.doc('sales/'+order.saleId)),tx.get(db.doc('dispatchOrders/'+order.saleId))]);const s=sale.data(),d=dispatch.data();
 if(!s||!d||order.saleId!=='online_'+orderId||s.sourceOrderId!==orderId||s.customerId!==order.customerId||s.invoiceNo!==order.invoiceNo||s.paymentMode!=='COD'||s.status!=='completed'||paise(s.total)!==gross||d.sourceOrderId!==orderId||d.saleId!==order.saleId||d.invoiceNo!==order.invoiceNo||paise(d.codAmount)!==gross)return {state:'collection_review',...base};
 if(s.paidAmount===0&&paise(s.balanceDue)===gross&&s.paymentStatus==='unpaid'&&!s.lastReceiptId)return {state:'awaiting_collection',...base};
 if(s.paymentStatus!=='paid'||paise(s.paidAmount)!==gross||s.balanceDue!==0||s.creditNoteAmount||(typeof s.lastReceiptId!=='string'||!s.lastReceiptId||s.lastReceiptId.length>450||s.lastReceiptId.includes('/')))return {state:'collection_review',...base};
 const r=(await tx.get(db.doc('customerReceipts/'+s.lastReceiptId))).data();const requests=await tx.get(db.collection('customerReceiptRequests').where('receiptId','==',s.lastReceiptId).limit(2));
 if(!r||requests.size!==1||r.saleId!==order.saleId||r.customerId!==order.customerId||r.invoiceNo!==order.invoiceNo||paise(r.amount)!==gross||typeof r.referenceNo!=='string'||!r.referenceNo.trim()||typeof r.receiptNo!=='string'||!r.receiptNo||requests.docs[0].get('uid')!==r.createdBy||requests.docs[0].get('receiptNo')!==r.receiptNo||requests.docs[0].get('invoiceNo')!==r.invoiceNo)return {state:'collection_review',...base};
 const expected=hash(JSON.stringify({customerId:r.customerId,saleId:r.saleId,amount:gross,paymentMode:r.paymentMode,referenceNo:r.referenceNo}));if(requests.docs[0].get('digest')!==expected)return {state:'collection_review',...base};
 return {state:'verified_receipt',collectiblePaise:0,receivedPaise:gross,receiptNo:r.receiptNo};
}
