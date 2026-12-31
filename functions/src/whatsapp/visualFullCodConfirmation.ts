/** Isolated signed COD confirmation rehearsal: no Razorpay and no live
 * order, invoice, dispatch or provider calls. The visual worker remains the
 * sole signed evidence writer. Release must consolidate shared proof guard
 * with prepaid when registering either checkout path. */
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {hash,validHash,id,numeric,millis,failLink} from './paymentLinkQuote.js';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {visualCheckoutDemoDb,type VisualCheckoutConfirmation} from './visualCheckoutIntent.js';
import {quoteVisualFullCod,verifyFullCodQuote,fullCodUnpaidPayment,fullCodOrderId,fullCodImmutableOrderDigest,type VisualFullCodQuoteInput} from './visualFullCodModel.js';
import {readAutomationControl,automationRevisionAllowed} from './conversationAutomationControl.js';
const CAPABILITY='visual_checkout_full_cod_v1',MODE='visual_graph_v1';
type Scope=VisualCheckoutConfirmation['scope'];
const digest=(v:unknown)=>hash(JSON.stringify(v)),eq=(a:unknown,b:unknown)=>checkoutDigest(a)===checkoutDigest(b);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const scopeKey=(s:Scope)=>digest(['automation-authoring-v1',s.accountId,s.phoneNumberId]);
const sourcePath=(c:VisualCheckoutConfirmation,id:string)=>'whatsappConversations/'+c.conversationId+'/messages/'+id;
const confirmationDigest=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-full-cod-confirmation-v1',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
function validConfirmation(c:VisualCheckoutConfirmation){
 return c&&c.scope&&numeric(c.scope.accountId)&&numeric(c.scope.phoneNumberId)&&/^91[6-9]\d{9}$/.test(c.waId)&&c.conversationId===hash(c.scope.phoneNumberId+':'+c.waId)&&uuid(c.workflowId)&&pos(c.version)&&pos(c.epoch)&&validHash(c.runId)&&validHash(c.graphDigest)&&validHash(c.runtimeDigest)&&validHash(c.addressEventId)&&validHash(c.messageId)&&c.addressEventId!==c.messageId&&wamid(c.outboundWamid)&&pos(c.eventAtMs)&&Number.isSafeInteger(c.controlRevision)&&c.controlRevision>=0&&validHash(c.quoteDigest);
}
function exactRun(r:any,c:VisualCheckoutConfirmation){return r&&eq(r.scope,c.scope)&&r.workflowId===c.workflowId&&r.version===c.version&&r.epoch===c.epoch&&r.runId===c.runId&&r.runtimeDigest===c.runtimeDigest&&r.conversationId===c.conversationId&&r.waIdHash===hash(c.waId);}
function signedClaim(r:any,c:VisualCheckoutConfirmation,messageId:string){return r&&r.schema===2&&r.mode===MODE&&r.source==='signed_whatsapp_webhook'&&eq(r.scope,c.scope)&&r.conversationId===c.conversationId&&r.waIdHash===hash(c.waId)&&r.messageId===messageId&&r.runId===c.runId&&r.runtimeDigest===c.runtimeDigest;}
/** Independently bind exact stored signed context/one-use address+quote proof.
 * The existing visual worker still owns graph parsing and validated signed
 * claim creation. This adapter never invents a receipt or consumes a client
 * supplied price/address without the persisted reviewed evidence. */
async function inspect(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number){
 if(!validConfirmation(c)||!pos(now)||c.eventAtMs>now||now-c.eventAtMs>15*60000)failLink('Visual checkout confirmation stale or invalid.');
 const sc=scopeKey(c.scope),rootRef=db.doc('automationWorkflows/'+c.workflowId),claim=(m:string)=>db.doc('automationVisualWorkflowClaims/'+m);
 const [headSnap,rootSnap,pubSnap,sessionSnap,addressSnap,confirmSnap,bindingSnap,sourceSnap,outboundSnap,convSnap,...stops]=await Promise.all([
  tx.get(db.doc('automationWorkflowRuntime/'+sc)),tx.get(rootRef),tx.get(rootRef.collection('versions').doc('published-'+c.version)),tx.get(db.doc('automationVisualWorkflowSessions/'+c.conversationId)),tx.get(claim(c.addressEventId)),tx.get(claim(c.messageId)),tx.get(db.doc('whatsappLinearWorkflowAccepted/'+hash(c.scope.phoneNumberId+':'+c.outboundWamid))),tx.get(db.doc(sourcePath(c,c.messageId))),tx.get(db.doc(sourcePath(c,hash(c.scope.phoneNumberId+':'+c.outboundWamid)))),tx.get(db.doc('whatsappConversations/'+c.conversationId)),...['automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops'].map(p=>tx.get(db.doc(p+'/'+c.conversationId)))]);
 const h=headSnap.data(),r=rootSnap.data(),pub=pubSnap.data(),session=sessionSnap.data(),a=addressSnap.data(),conf=confirmSnap.data(),binding=bindingSnap.data(),msg=sourceSnap.data(),out=outboundSnap.data(),conv=convSnap.data();
 if(!h||h.schema!==1||h.mode!==MODE||h.enabled!==true||!eq(h.scope,c.scope)||h.workflowId!==c.workflowId||h.version!==c.version||h.epoch!==c.epoch||h.digest!==c.graphDigest||h.runtimeDigest!==c.runtimeDigest||h.executionScope!=='single_verified_owner'||h.recipientHash!==hash(c.waId)||!pos(h.enabledAtMs)||c.eventAtMs<=h.enabledAtMs||!pos(h.expiresAtMs)||h.expiresAtMs<=now||!id(h.activatedBy)||!r||r.scopeKey!==sc||!eq(r.scope,c.scope)||r.archived===true||r.deletionLocked===true||r.activationState!=='active'||r.activeVersion!==c.version||r.activationEpoch!==c.epoch||r.publishedDigest!==c.graphDigest||r.publishedRuntimeDigest!==c.runtimeDigest||!pub||pub.kind!=='published_review'||pub.capability!==CAPABILITY||pub.scopeKey!==sc||pub.publicationVersion!==c.version||pub.digest!==c.graphDigest||pub.runtimeDigest!==c.runtimeDigest||pub.sourceDraftRevision!==r.publishedDraftRevision||!id(pub.createdBy))failLink('Reviewed visual checkout activation is unavailable.');
 const [owner,publisher]=await Promise.all([tx.get(db.doc('users/'+h.activatedBy)),tx.get(db.doc('users/'+pub.createdBy))]);if([owner.data(),publisher.data()].some(x=>x?.status!=='active'||!['owner','super_admin'].includes(x.role)))failLink('Reviewed owner access changed.');

 if(!session||!exactRun(session,c)||session.lastInboundId!==c.messageId||session.lastInboundAtMs!==c.eventAtMs||!pos(session.expiresAtMs)||session.expiresAtMs<=now||stops.some(s=>s.exists))failLink('Current checkout session unavailable.');
 if(!a||!signedClaim(a,c,c.addressEventId)||a.sourceEvidence?.kind!=='address_form'||!validHash(a.sourceEvidence?.addressDigest)||!pos(a.eventAtMs)||a.eventAtMs>=c.eventAtMs||!exactRun(a.addressReview,c)||a.addressReview.schema!==1||a.addressReview.addressDigest!==a.sourceEvidence.addressDigest||!pos(a.addressReview.expiresAtMs)||a.addressReview.expiresAtMs<=now)failLink('Signed address review unavailable.');
 if(!conf||!binding||!signedClaim(conf,c,c.messageId)||conf.eventAtMs!==c.eventAtMs||conf.sourceEvidence?.kind!=='button'||conf.sourceEvidence?.contextWamid!==c.outboundWamid||!validHash(conf.sourceEvidence?.nonceHash)||!exactRun(binding,c)||binding.schema!==2||binding.mode!==MODE||binding.outboundWamid!==c.outboundWamid||!binding.quoteReview||binding.quoteReview.quoteDigest!==c.quoteDigest||binding.quoteReview.addressEventId!==c.addressEventId||binding.quoteReview.addressDigest!==a.addressReview.addressDigest||binding.quoteReview.confirmNonceHash!==conf.sourceEvidence.nonceHash||!Array.isArray(binding.choices)||!binding.choices.some((x:any)=>x.nonceHash===conf.sourceEvidence.nonceHash&&x.choiceId==='confirm_order'))failLink('Signed contextual order confirmation unavailable.');
 const qi=binding.quoteReview.quoteInput as VisualFullCodQuoteInput,reviewed=a.addressReview.address;
 const signedAddress=reviewed&&{name:reviewed.name,address:reviewed.address,city:reviewed.city,state:reviewed.state,pincode:reviewed.pincode,quantity:reviewed.quantity,mobile:reviewed.mobile};
 const checkoutAddress=reviewed&&{name:reviewed.name,address:reviewed.address,city:reviewed.city,state:reviewed.state,pincode:reviewed.pincode};
 if(!signedAddress||digest(signedAddress)!==a.addressReview.addressDigest||signedAddress.mobile!==c.waId.slice(-10)||!qi||!Array.isArray(qi.items)||qi.items.length!==1||qi.items[0].quantity!==signedAddress.quantity||qi.paymentMode!=='cod'||qi.accountId!==c.scope.accountId||qi.phoneNumberId!==c.scope.phoneNumberId||qi.conversationId!==c.conversationId||qi.waId!==c.waId||qi.customerId!==a.addressReview.customerId||qi.leadId!==a.addressReview.leadId||!eq(qi.address,checkoutAddress))failLink('Reviewed address/customer/quote changed.');
 if(!conv||conv.phoneNumberId!==c.scope.phoneNumberId||conv.waId!==c.waId||millis(conv.lastInboundAt)!==c.eventAtMs||now-c.eventAtMs>=24*3600000||!msg||msg.direction!=='inbound'||msg.phoneNumberId!==c.scope.phoneNumberId||msg.waId!==c.waId||!wamid(msg.wamid)||hash(c.scope.phoneNumberId+':'+msg.wamid)!==c.messageId||msg.visualWorkflowClaimId!==c.messageId||msg.automationSuppressed===true||msg.type!=='interactive'||typeof msg.content?.replyId!=='string'||hash(msg.content.replyId)!==conf.sourceEvidence.nonceHash||millis(msg.messageAt)!==c.eventAtMs||msg.automationControlRevision!==c.controlRevision||!out||out.direction!=='outbound'||out.wamid!==c.outboundWamid||out.phoneNumberId!==c.scope.phoneNumberId||out.waId!==c.waId||!['sent','delivered','read'].includes(out.status)||millis(out.messageAt)===null||millis(out.messageAt)!>c.eventAtMs)failLink('Signed inbound/outbound context does not match.');
 if(!automationRevisionAllowed(await readAutomationControl(db,tx,c.conversationId),c.controlRevision,c.eventAtMs,millis(out.messageAt)))failLink('Conversation is paused or stopped.');
 const quote=await quoteVisualFullCod(db,tx,qi);if(quote.quoteDigest!==c.quoteDigest)failLink('Price, identity or product changed. Obtain a new confirmation.');
 return {quote,quoteInput:qi};
}

export async function rehearseVisualFullCodConfirmation(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number){
 if(db!==visualCheckoutDemoDb()||!validConfirmation(c))failLink('COD rehearsal requires the exact isolated emulator.');
 const confirmation=confirmationDigest(c),orderId=fullCodOrderId(confirmation),orderRef=db.doc('customerStoreOrders/'+orderId),receiptRef=db.doc('automationVisualCodConfirmationReceipts/'+confirmation);
 const [previous,receipt]=await Promise.all([tx.get(orderRef),tx.get(receiptRef)]);
 if(previous.exists||receipt.exists){if(!previous.exists||!receipt.exists||receipt.get('orderId')!==orderId||receipt.get('confirmationMessageId')!==c.messageId||receipt.get('quoteDigest')!==c.quoteDigest||previous.get('visualCheckout.confirmationDigest')!==confirmation||previous.get('source')!=='whatsapp_visual_full_cod_checkout')failLink('COD confirmation already used or inconsistent.');return {orderId,replayed:true};}
 const {quote:q}=await inspect(db,tx,c,now);if(!verifyFullCodQuote(q))failLink('COD quote does not reconcile.');
 const stamp=FieldValue.serverTimestamp(),a=q.address;
 const order={customerId:q.customerId,customerName:a.name,customerMobile:c.waId.slice(-10),deliveryName:a.name,deliveryAddress:[a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode].filter(Boolean).join(', '),deliveryAddressLine:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),deliveryCity:a.city,deliveryState:a.state,deliveryPincode:a.pincode,items:q.lines.map(x=>({productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPrice:x.unitPaise/100,lineTotal:x.linePaise/100,gstRate:x.gstRate,hsn:x.hsn,pricingBasis:x.pricingBasis})),combo:null,subtotal:q.subtotalPaise/100,deliveryCharge:q.shippingPaise/100,total:q.totalPaise/100,currency:'INR',status:'cod_pending_stock_check',source:'whatsapp_visual_full_cod_checkout',payment:fullCodUnpaidPayment(q.totalPaise),visualCheckout:{confirmationDigest:confirmation,quoteDigest:q.quoteDigest,confirmationMessageId:c.messageId,workflowId:c.workflowId,runId:c.runId,leadId:q.leadId},createdAt:stamp,updatedAt:stamp};tx.create(orderRef,order);
 tx.create(receiptRef,{schema:1,source:'signed_visual_cod_confirmation',orderId,confirmationDigest:confirmation,confirmationMessageId:c.messageId,quoteDigest:q.quoteDigest,immutableOrderDigest:fullCodImmutableOrderDigest(order),createdAt:stamp});
 return {orderId,replayed:false};
}
