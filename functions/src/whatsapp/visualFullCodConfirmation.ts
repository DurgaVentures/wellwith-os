import {readVisualCheckoutCommitLock,writeVisualCheckoutCommitLock} from './visualCheckoutOpenIntent.js';
import {CUSTOMER_CHECKOUT_EXECUTION_SCOPE} from './visualCheckoutCustomerExecution.js';
import {enqueueVisualCheckoutAcknowledgement} from './visualCheckoutAcknowledgement.js';
/** Exact signed COD confirmation on the same existing visual worker. Creates
 * one unpaid pending-stock order only; no Razorpay or paid transition. Staff
 * fulfilment remains in the existing acceptance and receipt workflow. */
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {hash,validHash,id,numeric,millis,failLink} from './paymentLinkQuote.js';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {assertVisualCheckoutMutationDb,type VisualCheckoutConfirmation} from './visualCheckoutIntent.js';
import {quoteVisualFullCod,verifyFullCodQuote,fullCodUnpaidPayment,fullCodOrderId,fullCodImmutableOrderDigest,type VisualFullCodQuoteInput} from './visualFullCodModel.js';
import {readAutomationControl,automationRevisionAllowed} from './conversationAutomationControl.js';
import {inspectVisualCheckoutConfirmation,validVisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
const confirmationDigest=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-full-cod-confirmation-v1',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
export async function rehearseVisualFullCodConfirmation(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number,auth:PrivateOwnerAuthReader){
 assertVisualCheckoutMutationDb(db,c);if(!validVisualCheckoutConfirmation(c))failLink('COD rehearsal requires the exact signed confirmation.');
 const confirmation=confirmationDigest(c),orderId=fullCodOrderId(confirmation),orderRef=db.doc('customerStoreOrders/'+orderId),receiptRef=db.doc('automationVisualCodConfirmationReceipts/'+confirmation);
 const [previous,receipt]=await Promise.all([tx.get(orderRef),tx.get(receiptRef)]);
 if(previous.exists||receipt.exists){if(!previous.exists||!receipt.exists||receipt.get('orderId')!==orderId||receipt.get('confirmationMessageId')!==c.messageId||receipt.get('signedQuoteDigest')!==c.quoteDigest||previous.get('visualCheckout.confirmationDigest')!==confirmation||previous.get('source')!=='whatsapp_visual_full_cod_checkout')failLink('COD confirmation already used or inconsistent.');return {orderId,replayed:true};}
 const live=c.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE,lock=live?await readVisualCheckoutCommitLock(db,tx,c):null;if(live&&!lock)failLink('A prior checkout is pending or requires review.');
 const {quote:q,adoptionProof,customerActivation}=await inspectVisualCheckoutConfirmation(db,tx,c,now,'cod',auth);if(!verifyFullCodQuote(q))failLink('COD quote does not reconcile.');
 const stamp=FieldValue.serverTimestamp(),a=q.address;
 const order={customerId:q.customerId,customerName:a.name,customerMobile:c.waId.slice(-10),deliveryName:a.name,deliveryAddress:[a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode].filter(Boolean).join(', '),deliveryAddressLine:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),deliveryCity:a.city,deliveryState:a.state,deliveryPincode:a.pincode,items:q.lines.map(x=>({productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPrice:x.unitPaise/100,lineTotal:x.linePaise/100,gstRate:x.gstRate,hsn:x.hsn,pricingBasis:x.pricingBasis})),combo:null,subtotal:q.subtotalPaise/100,deliveryCharge:q.shippingPaise/100,total:q.totalPaise/100,currency:'INR',status:'cod_pending_stock_check',source:'whatsapp_visual_full_cod_checkout',payment:fullCodUnpaidPayment(q.totalPaise),visualCheckout:{...(customerActivation?{executionScope:customerActivation.executionScope,customerActivationProofDigest:customerActivation.activationProofDigest}:{}),confirmationDigest:confirmation,quoteDigest:q.quoteDigest,signedQuoteDigest:c.quoteDigest,...(adoptionProof?{adoptionReceiptId:adoptionProof.receiptId}:{}),confirmationMessageId:c.messageId,workflowId:c.workflowId,runId:c.runId,leadId:q.leadId},createdAt:stamp,updatedAt:stamp};tx.create(orderRef,order);
 tx.create(receiptRef,{schema:1,source:'signed_visual_cod_confirmation',orderId,confirmationDigest:confirmation,confirmationMessageId:c.messageId,quoteDigest:q.quoteDigest,signedQuoteDigest:c.quoteDigest,...(customerActivation?{executionScope:customerActivation.executionScope,customerActivationProofDigest:customerActivation.activationProofDigest}:{}),...(adoptionProof?{adoptionReceiptId:adoptionProof.receiptId}:{}),immutableOrderDigest:fullCodImmutableOrderDigest(order),createdAt:stamp});
 if(lock)writeVisualCheckoutCommitLock(tx,lock,{mode:'cod',orderId,confirmationDigest:confirmation});
 enqueueVisualCheckoutAcknowledgement(db,tx,c,customerActivation,orderId,'cod',receiptRef.id,q.totalPaise);
 return {orderId,replayed:false};
}
