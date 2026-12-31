/** Exact immutable provisional adoption receipt/terms proof. No write, no
 * provider, no account acquisition. Reused by signed confirm and capture. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {validHash,id,failLink} from './paymentLinkQuote.js';
import type {VisualCheckoutConfirmation,VisualCheckoutSignedContext} from './visualCheckoutSignedProof.js';
export type NewCheckoutTerms={schema:1;productId:string;sku:string;name:string;productRevision:string;quantity:number;paymentMode:'prepaid'|'cod';unitPaise:number;gstRate:number;hsn:string;subtotalPaise:number;shippingPaise:number;totalPaise:number;paidNowPaise:number;collectiblePaise:number};
export type VisualAdoptionProof={receiptId:string;identityPlanDigest:string;addressDigest:string;proposedCustomerId:string;existingLeadId:string|null;termsDigest:string};
export const visualCheckoutAdoptionId=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-new-adoption-v1',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
const fingerprint=(c:VisualCheckoutConfirmation,p:Omit<VisualAdoptionProof,'termsDigest'|'receiptId'>,productId:string,qty:number,mode:'prepaid'|'cod')=>checkoutDigest(['visual-new-adoption-proof-v1',c,p.identityPlanDigest,p.proposedCustomerId,p.existingLeadId,p.addressDigest,productId,qty,mode]);
export function canonicalQuoteMatchesNewTerms(terms:NewCheckoutTerms,quote:Record<string,any>){
 const line=Array.isArray(quote.lines)&&quote.lines.length===1?quote.lines[0]:null;
 return !!terms&&!!line&&quote.paymentMode===terms.paymentMode&&quote.currency==='INR'&&line.productId===terms.productId&&line.sku===terms.sku&&line.name===terms.name&&line.productRevision===terms.productRevision&&line.quantity===terms.quantity&&line.unitPaise===terms.unitPaise&&line.linePaise===terms.subtotalPaise&&line.gstRate===terms.gstRate&&line.hsn===terms.hsn&&quote.subtotalPaise===terms.subtotalPaise&&quote.shippingPaise===terms.shippingPaise&&quote.totalPaise===terms.totalPaise&&(terms.paymentMode==='cod'?quote.advancePaise===0&&quote.collectiblePaise===terms.collectiblePaise:line.pricingBasis==='product_master_online_price'&&terms.paidNowPaise===terms.totalPaise&&terms.collectiblePaise===0);
}
function validTerms(t:any,productId:string,qty:number,mode:'prepaid'|'cod'):t is NewCheckoutTerms{
 return !!t&&t.schema===1&&t.paymentMode===mode&&t.productId===productId&&id(t.productId)&&typeof t.sku==='string'&&t.sku.trim()&&t.sku.length<=100&&typeof t.name==='string'&&t.name.trim()&&t.name.length<=250&&validHash(t.productRevision)&&t.quantity===qty&&Number.isSafeInteger(qty)&&qty>0&&qty<=20&&Number.isSafeInteger(t.unitPaise)&&t.unitPaise>0&&typeof t.gstRate==='number'&&Number.isFinite(t.gstRate)&&t.gstRate>=0&&t.gstRate<=100&&typeof t.hsn==='string'&&t.hsn.length<=100&&t.subtotalPaise===t.unitPaise*qty&&Number.isSafeInteger(t.subtotalPaise)&&t.subtotalPaise>49900&&t.totalPaise===t.subtotalPaise&&t.totalPaise<=100000000&&t.shippingPaise===0&&t.paidNowPaise===(mode==='prepaid'?t.totalPaise:0)&&t.collectiblePaise===(mode==='cod'?t.totalPaise:0);
}
export function validAdoptionProof(c:VisualCheckoutConfirmation,p:VisualAdoptionProof){
 return !!p&&p.receiptId===visualCheckoutAdoptionId(c)&&validHash(p.identityPlanDigest)&&validHash(p.addressDigest)&&validHash(p.termsDigest)&&p.proposedCustomerId==='online_'+c.waId.slice(-10)&&(p.existingLeadId===null||id(p.existingLeadId));
}
async function readReceipt(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,p:Omit<VisualAdoptionProof,'termsDigest'>,productId:string,qty:number,mode:'prepaid'|'cod'){
 const receipt=(await tx.get(db.doc('automationVisualCheckoutIdentityReceipts/'+p.receiptId))).data();
 if(!receipt||receipt.schema!==1||receipt.fingerprint!==fingerprint(c,p,productId,qty,mode)||receipt.customerId!==p.proposedCustomerId||!id(receipt.leadId)||p.existingLeadId!==null&&receipt.leadId!==p.existingLeadId||receipt.quoteDigest!==c.quoteDigest||receipt.addressDigest!==p.addressDigest||receipt.identityPlanDigest!==p.identityPlanDigest||receipt.confirmationMessageId!==c.messageId||receipt.addressEventId!==c.addressEventId||receipt.workflowId!==c.workflowId||receipt.runId!==c.runId||!validTerms(receipt.terms,productId,qty,mode)||checkoutDigest(['visual-new-customer-provisional-quote-v1',p.identityPlanDigest,p.addressDigest,receipt.terms])!==c.quoteDigest)failLink('Exact canonical customer adoption receipt is unavailable.');
 return {customerId:receipt.customerId as string,leadId:receipt.leadId as string,terms:receipt.terms as NewCheckoutTerms,proof:{...p,termsDigest:checkoutDigest(receipt.terms)}};
}
export async function readVisualAdoptionForConfirmation(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,context:Extract<VisualCheckoutSignedContext,{identityKind:'new_unclaimed'}>){
 if(context.reviewedOffer!==undefined||context.proposedCustomerId!=='online_'+c.waId.slice(-10))failLink('Fresh customer must retain reviewed standard pricing.');
 return readReceipt(db,tx,c,{receiptId:visualCheckoutAdoptionId(c),identityPlanDigest:context.identityPlanDigest,addressDigest:context.addressDigest,proposedCustomerId:context.proposedCustomerId,existingLeadId:context.existingLeadId},context.productId,context.quantity,context.paymentMode);
}
/** Reconciliation after owner window expires must still account for actual
 * captured money. This checks immutable adoption proof without re-opening a
 * stopped conversation or claiming a new owner event. */
export async function verifyStoredVisualAdoption(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,p:VisualAdoptionProof,quote:Record<string,any>){
 if(!validAdoptionProof(c,p)||!Array.isArray(quote.lines)||quote.lines.length!==1)return false;
 try{const x=await readReceipt(db,tx,c,p,quote.lines[0].productId,quote.lines[0].quantity,quote.paymentMode);return x.proof.termsDigest===p.termsDigest&&x.customerId===quote.customerId&&x.leadId===quote.leadId&&canonicalQuoteMatchesNewTerms(x.terms,quote);}catch{return false;}
}
