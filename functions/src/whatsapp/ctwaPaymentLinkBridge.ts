import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {readPaymentLinkGate} from './paymentLinkRuntimeConfig.js';
import {reviewLinkPrepaidQuote,LinkPaymentReviewError} from './paymentLinkQuote.js';
import {validAddress,sameOffer,type Gate,type State} from './ctwaPrepaidConversationPlan.js';
import type {PrepaidReadinessCheck} from './ctwaConfiguration.js';
/** Only the independently reviewed Razorpay link gate and authoritative current
 * quote can drive this flow. Production requires exact privately activated ad and current provider proof. */
export async function paymentLinkCtwaReadiness(db:Firestore,tx:Transaction,input:Parameters<PrepaidReadinessCheck>[1]){
 const r=await readPaymentLinkGate(db,tx,input,Date.now());
 if(r.ready&&r.product.label.length>120)return {ready:false as const,blocker:'product_identity_review'};
 return r;
}
export async function paymentLinkCtwaQuote(db:Firestore,tx:Transaction,state:State,gate:Gate){
 if(state.paymentMode!=='razorpay_link'||gate.paymentMode!=='razorpay_link'||state.providerBindingHash!==gate.providerBindingHash||!sameOffer(state.offer,gate.offer)||!state.customerId||state.product.sku!=='pulp'||!validAddress(state.address)||state.accountId!==gate.accountId||state.phoneNumberId!==gate.phoneNumberId||state.product.productId!==gate.product.productId||state.product.sku!==gate.product.sku||state.product.quantity!==1)return null;
 const now=Date.now(),provider=await readPaymentLinkGate(db,tx,{accountId:state.accountId,phoneNumberId:state.phoneNumberId,productId:state.product.productId,sku:state.product.sku,adId:gate.adIds[0]},now);
 if(!provider.ready||provider.versionHash!==gate.providerBindingHash||!sameOffer(provider.offer,gate.offer)||provider.product.productId!==state.product.productId||provider.product.sku!==state.product.sku)return null;
 try{const q=await reviewLinkPrepaidQuote(db,tx,{accountId:state.accountId,phoneNumberId:state.phoneNumberId,waId:state.waId,conversationId:state.conversationId,leadId:state.leadId,customerId:state.customerId,productId:state.product.productId,sku:state.product.sku,quantity:1,address:state.address},gate.version,now);return {...q,providerBindingHash:provider.versionHash,offerRevision:provider.offer.revision};}catch(error){if(error instanceof LinkPaymentReviewError)return null;throw error;}
}
