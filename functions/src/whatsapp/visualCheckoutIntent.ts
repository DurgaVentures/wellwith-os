/** Disconnected visual prepaid checkout adapter. No registered handler,
 * production enable or provider secrets. Its only mutating harness is the
 * exact named demo Firestore; callers must not bypass the signed graph gate.
 */
import {initializeApp,getApps} from 'firebase-admin/app';
import {getFirestore,FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {hash,validHash,id,numeric,millis,revision,readLinkIdentity,failLink,LinkPaymentReviewError} from './paymentLinkQuote.js';
import {quoteVisualCheckout,checkoutDigest,verifyVisualCheckoutQuoteDigest,type VisualCheckoutQuoteInput,type VisualCheckoutQuote} from './visualCheckoutQuote.js';
import {readAutomationControl,automationRevisionAllowed} from './conversationAutomationControl.js';
import {visualCheckoutLinkReference,validVisualCheckoutReference,parseVisualCheckoutCreatedLink,parseVisualCheckoutRecoveredLink,readSignedVisualCheckoutCapture,verifyVisualCheckoutCapture,type LinkExpected} from './paymentLinkProvider.js';

const CAPABILITY='visual_checkout_prepaid_v1',MODE='visual_graph_v1',INTENTS='automationVisualCheckoutIntents',PROOFS='automationVisualCheckoutProviderProofs',CLAIMS='whatsappPaymentLinkClaims',RECEIPTS='whatsappPaymentLinkCaptureReceipts';
const digest=(v:unknown)=>hash(JSON.stringify(v)),eq=(a:unknown,b:unknown)=>checkoutDigest(a)===checkoutDigest(b);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
type Scope={accountId:string;phoneNumberId:string};
export type VisualCheckoutConfirmation={scope:Scope;waId:string;conversationId:string;workflowId:string;version:number;epoch:number;runId:string;graphDigest:string;runtimeDigest:string;addressEventId:string;messageId:string;outboundWamid:string;eventAtMs:number;controlRevision:number;quoteDigest:string};
type Provider={create(e:LinkExpected):Promise<unknown>;recover(reference:string):Promise<unknown>;send(input:{scope:Scope;waId:string;url:string;totalPaise:number}):Promise<unknown>;link(id:string):Promise<unknown>;payment(id:string):Promise<unknown>;order(id:string):Promise<unknown>};
type Intent={schema:1;reference:string;fingerprint:string;confirmation:VisualCheckoutConfirmation;quote:VisualCheckoutQuote;quoteInput:VisualCheckoutQuoteInput;merchantAccountId:string;providerProofDigest:string;expiresAtMs:number;state:string;linkId?:string;url?:string;sendWamidHash?:string;paymentId?:string;gatewayOrderId?:string};
let demo:Firestore|undefined;
export function visualCheckoutDemoDb(){
 if(process.env.GCLOUD_PROJECT!=='demo-wa-visual-checkout'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18571')failLink('Visual checkout mutations require the isolated emulator.');
 if(!demo){const name='visual-checkout-synthetic';if(getApps().some(x=>x.name===name))failLink('Unexpected existing demo app.');demo=getFirestore(initializeApp({projectId:'demo-wa-visual-checkout'},name));demo.settings({host:'127.0.0.1:18571',ssl:false});}
 return demo;
}
function demoOnly(db:Firestore){if(db!==visualCheckoutDemoDb())failLink('Visual checkout runtime is not released.');}
const scopeKey=(s:Scope)=>digest(['automation-authoring-v1',s.accountId,s.phoneNumberId]);
const sourcePath=(c:VisualCheckoutConfirmation,id:string)=>'whatsappConversations/'+c.conversationId+'/messages/'+id;
const confirmationDigest=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-checkout-confirmation-v1',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.messageId,c.quoteDigest]);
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
 const [headSnap,rootSnap,pubSnap,sessionSnap,addressSnap,confirmSnap,bindingSnap,sourceSnap,outboundSnap,convSnap,proofSnap,...stops]=await Promise.all([
  tx.get(db.doc('automationWorkflowRuntime/'+sc)),tx.get(rootRef),tx.get(rootRef.collection('versions').doc('published-'+c.version)),tx.get(db.doc('automationVisualWorkflowSessions/'+c.conversationId)),tx.get(claim(c.addressEventId)),tx.get(claim(c.messageId)),tx.get(db.doc('whatsappLinearWorkflowAccepted/'+hash(c.scope.phoneNumberId+':'+c.outboundWamid))),tx.get(db.doc(sourcePath(c,c.messageId))),tx.get(db.doc(sourcePath(c,hash(c.scope.phoneNumberId+':'+c.outboundWamid)))),tx.get(db.doc('whatsappConversations/'+c.conversationId)),tx.get(db.doc(PROOFS+'/'+sc)),...['automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops'].map(p=>tx.get(db.doc(p+'/'+c.conversationId)))]);
 const h=headSnap.data(),r=rootSnap.data(),pub=pubSnap.data(),session=sessionSnap.data(),a=addressSnap.data(),conf=confirmSnap.data(),binding=bindingSnap.data(),msg=sourceSnap.data(),out=outboundSnap.data(),conv=convSnap.data(),proof=proofSnap.data();
 if(!h||h.schema!==1||h.mode!==MODE||h.enabled!==true||!eq(h.scope,c.scope)||h.workflowId!==c.workflowId||h.version!==c.version||h.epoch!==c.epoch||h.digest!==c.graphDigest||h.runtimeDigest!==c.runtimeDigest||h.executionScope!=='single_verified_owner'||h.recipientHash!==hash(c.waId)||!pos(h.enabledAtMs)||c.eventAtMs<=h.enabledAtMs||!pos(h.expiresAtMs)||h.expiresAtMs<=now||!id(h.activatedBy)||!r||r.scopeKey!==sc||!eq(r.scope,c.scope)||r.archived===true||r.deletionLocked===true||r.activationState!=='active'||r.activeVersion!==c.version||r.activationEpoch!==c.epoch||r.publishedDigest!==c.graphDigest||r.publishedRuntimeDigest!==c.runtimeDigest||!pub||pub.kind!=='published_review'||pub.capability!==CAPABILITY||pub.scopeKey!==sc||pub.publicationVersion!==c.version||pub.digest!==c.graphDigest||pub.runtimeDigest!==c.runtimeDigest||pub.sourceDraftRevision!==r.publishedDraftRevision||!id(pub.createdBy))failLink('Reviewed visual checkout activation is unavailable.');
 const [owner,publisher]=await Promise.all([tx.get(db.doc('users/'+h.activatedBy)),tx.get(db.doc('users/'+pub.createdBy))]);if([owner.data(),publisher.data()].some(x=>x?.status!=='active'||!['owner','super_admin'].includes(x.role)))failLink('Reviewed owner access changed.');
 if(!proof||proof.schema!==1||proof.protocol!==CAPABILITY||!eq(proof.scope,c.scope)||proof.workflowId!==c.workflowId||proof.version!==c.version||proof.epoch!==c.epoch||proof.reviewed!==true||!validHash(proof.providerProofDigest)||proof.providerProofDigest!==h.providerProofDigest||typeof proof.merchantAccountId!=='string'||!/^acc_[A-Za-z0-9]{1,80}$/.test(proof.merchantAccountId))failLink('Exact payment provider review unavailable.');
 if(!session||!exactRun(session,c)||session.lastInboundId!==c.messageId||session.lastInboundAtMs!==c.eventAtMs||!pos(session.expiresAtMs)||session.expiresAtMs<=now||stops.some(s=>s.exists))failLink('Current checkout session unavailable.');
 if(!a||!signedClaim(a,c,c.addressEventId)||a.sourceEvidence?.kind!=='address_form'||!validHash(a.sourceEvidence?.addressDigest)||!pos(a.eventAtMs)||a.eventAtMs>=c.eventAtMs||!exactRun(a.addressReview,c)||a.addressReview.schema!==1||a.addressReview.addressDigest!==a.sourceEvidence.addressDigest||!pos(a.addressReview.expiresAtMs)||a.addressReview.expiresAtMs<=now)failLink('Signed address review unavailable.');
 if(!conf||!binding||!signedClaim(conf,c,c.messageId)||conf.eventAtMs!==c.eventAtMs||conf.sourceEvidence?.kind!=='button'||conf.sourceEvidence?.contextWamid!==c.outboundWamid||!validHash(conf.sourceEvidence?.nonceHash)||!exactRun(binding,c)||binding.schema!==2||binding.mode!==MODE||binding.outboundWamid!==c.outboundWamid||!binding.quoteReview||binding.quoteReview.quoteDigest!==c.quoteDigest||binding.quoteReview.addressEventId!==c.addressEventId||binding.quoteReview.addressDigest!==a.addressReview.addressDigest||binding.quoteReview.confirmNonceHash!==conf.sourceEvidence.nonceHash||!Array.isArray(binding.choices)||!binding.choices.some((x:any)=>x.nonceHash===conf.sourceEvidence.nonceHash&&x.choiceId==='confirm_order'))failLink('Signed contextual order confirmation unavailable.');
 const qi=binding.quoteReview.quoteInput as VisualCheckoutQuoteInput,reviewed=a.addressReview.address;
 const signedAddress=reviewed&&{name:reviewed.name,address:reviewed.address,city:reviewed.city,state:reviewed.state,pincode:reviewed.pincode,quantity:reviewed.quantity,mobile:reviewed.mobile};
 const checkoutAddress=reviewed&&{name:reviewed.name,address:reviewed.address,city:reviewed.city,state:reviewed.state,pincode:reviewed.pincode};
 if(!signedAddress||digest(signedAddress)!==a.addressReview.addressDigest||signedAddress.mobile!==c.waId.slice(-10)||!qi||!Array.isArray(qi.items)||qi.items.length!==1||qi.items[0].quantity!==signedAddress.quantity||qi.paymentMode!=='prepaid'||qi.accountId!==c.scope.accountId||qi.phoneNumberId!==c.scope.phoneNumberId||qi.conversationId!==c.conversationId||qi.waId!==c.waId||qi.customerId!==a.addressReview.customerId||qi.leadId!==a.addressReview.leadId||!eq(qi.address,checkoutAddress))failLink('Reviewed address/customer/quote changed.');
 if(!conv||conv.phoneNumberId!==c.scope.phoneNumberId||conv.waId!==c.waId||millis(conv.lastInboundAt)!==c.eventAtMs||now-c.eventAtMs>=24*3600000||!msg||msg.direction!=='inbound'||msg.phoneNumberId!==c.scope.phoneNumberId||msg.waId!==c.waId||!wamid(msg.wamid)||hash(c.scope.phoneNumberId+':'+msg.wamid)!==c.messageId||msg.visualWorkflowClaimId!==c.messageId||msg.automationSuppressed===true||msg.type!=='interactive'||typeof msg.content?.replyId!=='string'||hash(msg.content.replyId)!==conf.sourceEvidence.nonceHash||millis(msg.messageAt)!==c.eventAtMs||msg.automationControlRevision!==c.controlRevision||!out||out.direction!=='outbound'||out.wamid!==c.outboundWamid||out.phoneNumberId!==c.scope.phoneNumberId||out.waId!==c.waId||!['sent','delivered','read'].includes(out.status)||millis(out.messageAt)===null||millis(out.messageAt)!>c.eventAtMs)failLink('Signed inbound/outbound context does not match.');
 if(!automationRevisionAllowed(await readAutomationControl(db,tx,c.conversationId),c.controlRevision,c.eventAtMs,millis(out.messageAt)))failLink('Conversation is paused or stopped.');
 const quote=await quoteVisualCheckout(db,tx,qi);if(quote.quoteDigest!==c.quoteDigest)failLink('Price, identity or product changed. Obtain a new confirmation.');
 return {quote,quoteInput:qi,merchantAccountId:proof.merchantAccountId as string,providerProofDigest:proof.providerProofDigest as string};
}
export async function reserveVisualCheckoutInTransaction(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number){
 demoOnly(db);if(!validConfirmation(c))failLink('Invalid checkout confirmation.');
 const reference=visualCheckoutLinkReference(confirmationDigest(c)),ref=db.doc(INTENTS+'/'+reference),prior=await tx.get(ref);
 if(prior.exists){const p=prior.data() as Intent;if(!eq(p.confirmation,c))failLink('Checkout confirmation conflict.');return {reference,state:p.state,replayed:true};}
 const a=await inspect(db,tx,c,now),fingerprint=checkoutDigest(['visual-checkout-intent-v1',c,a.quote.quoteDigest,a.merchantAccountId,a.providerProofDigest]),expiresAtMs=Math.floor((c.eventAtMs+30*60000)/1000)*1000;
 if(expiresAtMs<=now+300000)failLink('Checkout confirmation expires too soon.');
 tx.create(ref,{schema:1,reference,fingerprint,confirmation:c,...a,expiresAtMs,state:'prepared',createdAt:FieldValue.serverTimestamp()});return {reference,state:'prepared',replayed:false};
}
function expected(p:Intent):LinkExpected{return {reference:p.reference,totalPaise:p.quote.totalPaise,createdAtMs:p.confirmation.eventAtMs,expiresAtMs:p.expiresAtMs,...(p.linkId?{linkId:p.linkId}:{})};}
function intentOkay(p:Intent|undefined,reference:string){return p&&p.schema===1&&p.reference===reference&&validConfirmation(p.confirmation)&&p.reference===visualCheckoutLinkReference(confirmationDigest(p.confirmation))&&p.quote?.quoteDigest===p.confirmation.quoteDigest&&verifyVisualCheckoutQuoteDigest(p.quote)&&p.fingerprint===checkoutDigest(['visual-checkout-intent-v1',p.confirmation,p.quote.quoteDigest,p.merchantAccountId,p.providerProofDigest]);}
async function verifyCurrent(db:Firestore,tx:Transaction,p:Intent,now:number){
 if(now>=p.expiresAtMs-300000)failLink('Checkout link expired.');
 const fresh=await inspect(db,tx,p.confirmation,now);if(!eq(fresh.quote,p.quote)||!eq(fresh.quoteInput,p.quoteInput)||fresh.providerProofDigest!==p.providerProofDigest||fresh.merchantAccountId!==p.merchantAccountId)failLink('Checkout review changed.');
}
async function claim(db:Firestore,ref:FirebaseFirestore.DocumentReference,reference:string,phase:'create'|'send',now:number){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!intentOkay(p,reference)||!p)failLink('Checkout intent unavailable.');
 const wanted=phase==='create'?'prepared':'link_created';if(p.state!==wanted)return {state:p.state,claimed:false as const,p};await verifyCurrent(db,tx,p,now);
 tx.update(ref,{state:phase+'_reserved',updatedAt:FieldValue.serverTimestamp()});return {state:phase+'_reserved',claimed:true as const,p};});
}
async function recheck(db:Firestore,ref:FirebaseFirestore.DocumentReference,reference:string,state:string,now:number){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!intentOkay(p,reference)||!p||p.state!==state)failLink('Checkout state changed.');await verifyCurrent(db,tx,p,now);return p;});
}
async function recordCreate(db:Firestore,ref:FirebaseFirestore.DocumentReference,parsed:{linkId:string;shortUrl:string}|null){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!p||!['create_reserved','create_unknown'].includes(p.state))return;
 tx.update(ref,parsed?{state:'link_created',linkId:parsed.linkId,url:parsed.shortUrl,updatedAt:FieldValue.serverTimestamp()}:{state:'create_unknown',updatedAt:FieldValue.serverTimestamp()});});
}
export async function rehearseVisualCheckoutPipeline(db:Firestore,reference:string,provider:Provider,clock:()=>number=Date.now){
 demoOnly(db);if(!validVisualCheckoutReference(reference))failLink('Invalid reference.');
 const ref=db.doc(INTENTS+'/'+reference),created=await claim(db,ref,reference,'create',clock());
 if(created.claimed||['create_reserved','create_unknown'].includes(created.state)){
  let parsed:null|{linkId:string;shortUrl:string}=null;try{const p=await recheck(db,ref,reference,created.state,clock());parsed=created.claimed?parseVisualCheckoutCreatedLink(expected(p),await provider.create(expected(p))):parseVisualCheckoutRecoveredLink(expected(p),await provider.recover(reference));}catch{/* Unknown provider outcome; never create again. */}
  await recordCreate(db,ref,parsed);if(!parsed)return 'create_unknown';
 }
 const sending=await claim(db,ref,reference,'send',clock());if(!sending.claimed)return sending.state;
 let outbound:string|null=null;try{const p=await recheck(db,ref,reference,'send_reserved',clock());const result=await provider.send({scope:p.confirmation.scope,waId:p.confirmation.waId,url:p.url!,totalPaise:p.quote.totalPaise});const wire=result as any;if(Array.isArray(wire?.contacts)&&wire.contacts.length===1&&wire.contacts[0]?.wa_id===p.confirmation.waId&&Array.isArray(wire.messages)&&wire.messages.length===1&&wamid(wire.messages[0]?.id))outbound=wire.messages[0].id;}catch{/* Unknown delivery; never resend. */}
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(p?.state!=='send_reserved')return p?.state??'held';const state=outbound?'sent':'send_unknown';tx.update(ref,{state,...(outbound?{sendWamidHash:hash(outbound)}:{}),updatedAt:FieldValue.serverTimestamp()});return state;});
}
export async function rehearseVisualCheckoutCapture(db:Firestore,reference:string,raw:Buffer,signature:string,secret:string,eventId:string,provider:Provider,now:number){
 demoOnly(db);if(!validVisualCheckoutReference(reference))return 'held';const ref=db.doc(INTENTS+'/'+reference),prior=(await ref.get()).data() as Intent|undefined;
 if(!prior||!intentOkay(prior,reference)||!['create_reserved','create_unknown','link_created','send_reserved','send_unknown','sent','captured','capture_review'].includes(prior.state))return 'held';
 const e=expected(prior),signal=readSignedVisualCheckoutCapture(raw,signature,secret,eventId,e,now,prior.merchantAccountId);if(!signal)return 'held';
 let proof;try{const [l,p,o]=await Promise.all([provider.link(signal.linkId),provider.payment(signal.paymentId),provider.order(signal.orderId)]);proof=verifyVisualCheckoutCapture(e,signal,l,p,o);}catch{return 'provider_unavailable';}if(!proof)return 'held';
 const verified=proof,receipt=db.doc(RECEIPTS+'/'+verified.eventDigest),paymentClaim=db.doc(CLAIMS+'/'+hash('payment:'+verified.paymentId)),gatewayClaim=db.doc(CLAIMS+'/'+hash('order:'+verified.orderId)),linkClaim=db.doc(CLAIMS+'/'+hash('link:'+verified.linkId)),orderRef=db.doc('customerStoreOrders/wav_'+reference.slice(4));
 return db.runTransaction(async tx=>{
  const [curr,seen,pc,gc,lc,order,foreignP,foreignG]=await Promise.all([tx.get(ref),tx.get(receipt),tx.get(paymentClaim),tx.get(gatewayClaim),tx.get(linkClaim),tx.get(orderRef),tx.get(db.collection('customerStoreOrders').where('payment.paymentId','==',verified.paymentId).limit(2)),tx.get(db.collection('customerStoreOrders').where('payment.orderId','==',verified.orderId).limit(2))]);
  const p=curr.data() as Intent|undefined;if(!p||!intentOkay(p,reference)||p.fingerprint!==prior.fingerprint||verified.totalPaise!==p.quote.totalPaise)return 'held';
  if(seen.exists)return seen.get('reference')===reference&&seen.get('paymentId')===verified.paymentId?String(seen.get('outcome')):'held';
  const stamp=FieldValue.serverTimestamp(),record={reference,orderId:orderRef.id,linkId:verified.linkId,paymentId:verified.paymentId,gatewayOrderId:verified.orderId,verifiedTotalPaise:verified.totalPaise,method:verified.method,capturedAtMs:verified.captureAtMs,source:'verified_visual_razorpay_checkout',createdAt:stamp};
  if([pc,gc,lc].some(x=>x.exists&&x.get('reference')!==reference)||[...foreignP.docs,...foreignG.docs].some(x=>x.id!==orderRef.id)||p.linkId&&p.linkId!==verified.linkId){tx.create(receipt,{...record,outcome:'held_foreign_payment'});return 'held_foreign_payment';}
  if(['captured','capture_review'].includes(p.state)){if(p.paymentId!==verified.paymentId||p.gatewayOrderId!==verified.orderId||!pc.exists||!gc.exists||!lc.exists)return 'held';const outcome=p.state==='captured'?'already_captured':'capture_review';tx.create(receipt,{...record,outcome});return outcome;}
  if(order.exists||pc.exists||gc.exists)return 'held';
  let reason:string|null=verified.captureAtMs>p.expiresAtMs?'late_capture':!['send_reserved','send_unknown','sent'].includes(p.state)?'link_delivery_unverified':null;
  // Capture reconciliation must not be stopped by a subsequent pause or
  // disabled flow: funds already captured require a durable receipt/review.
  let identity:Awaited<ReturnType<typeof readLinkIdentity>>|null=null;
  try{identity=await readLinkIdentity(db,tx,p.quoteInput);if(identity.customerRevision!==p.quote.customerRevision||identity.leadRevision!==p.quote.leadRevision||identity.credentialRevision!==p.quote.credentialRevision)reason=reason??'identity_review';}catch(error){if(!(error instanceof LinkPaymentReviewError))throw error;reason=reason??'identity_review';}
  const products=await tx.getAll(...p.quote.lines.map(x=>db.doc('products/'+x.productId)));
  if(products.some((x,n)=>!x.exists||x.get('status')!=='active'||revision(x)!==p.quote.lines[n].productRevision))reason=reason??'quote_review';
  if(p.quote.offerRevision!==null){const o=await tx.get(db.doc('whatsappPaymentLinkRuntime/pulpOffer'));if(revision(o)!==p.quote.offerRevision)reason=reason??'quote_review';}
  const outcome=reason?'capture_review':'capture_applied';
  if(!lc.exists)tx.create(linkClaim,{reference,linkId:verified.linkId});tx.create(paymentClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(gatewayClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(receipt,{...record,outcome,...(reason?{reason}:{})});tx.update(ref,{state:reason?'capture_review':'captured',linkId:verified.linkId,paymentId:verified.paymentId,gatewayOrderId:verified.orderId,captureReceiptId:receipt.id,updatedAt:stamp,...(reason?{reviewReason:reason}:{})});
  if(!reason&&identity){const q=p.quote,a=q.address;tx.create(orderRef,{customerId:q.customerId,customerName:String(identity.customer.name),customerMobile:p.confirmation.waId.slice(-10),deliveryName:a.name,deliveryAddress:[a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode].filter(Boolean).join(', '),deliveryAddressLine:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),deliveryCity:a.city,deliveryState:a.state,deliveryPincode:a.pincode,items:q.lines.map(x=>({productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPrice:x.unitPaise/100,lineTotal:x.linePaise/100,gstRate:x.gstRate,hsn:x.hsn,pricingBasis:x.pricingBasis})),combo:null,subtotal:q.subtotalPaise/100,deliveryCharge:q.shippingPaise/100,total:q.totalPaise/100,currency:'INR',status:'paid_pending_stock_check',source:'whatsapp_visual_prepaid_checkout',payment:{provider:'razorpay',orderId:verified.orderId,paymentId:verified.paymentId,status:'captured',method:verified.method,verifiedAt:stamp},visualCheckout:{reference,fingerprint:p.fingerprint,quoteDigest:q.quoteDigest,confirmationMessageId:p.confirmation.messageId,workflowId:p.confirmation.workflowId,runId:p.confirmation.runId,leadId:q.leadId,captureReceiptId:receipt.id},paidAt:stamp,createdAt:stamp,updatedAt:stamp});}
  return outcome;
 });
}
