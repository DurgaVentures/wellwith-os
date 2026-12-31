import {readVisualCheckoutCommitLock,writeVisualCheckoutCommitLock,visualUnpaidClosureDigest,readVerifiedVisualUnpaidClosure,type VisualUnpaidClosure} from './visualCheckoutOpenIntent.js';
import {enqueueVisualCheckoutAcknowledgement} from './visualCheckoutAcknowledgement.js';
/** Product-neutral prepaid checkout. Production mutation requires the exact
 * current customer activation, signed confirmation and independently reviewed
 * credential/account binding. Isolated owner/demo proofs remain fenced. */
import {initializeApp,getApps} from 'firebase-admin/app';
import {getFirestore,FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {hash,validHash,id,numeric,millis,revision,failLink,LinkPaymentReviewError} from './paymentLinkQuote.js';
import {readVisualLinkIdentity as readLinkIdentity} from './visualCheckoutIdentity.js';
import {validAdoptionProof,verifyStoredVisualAdoption,type VisualAdoptionProof} from './visualCheckoutAdoptionReceipt.js';
import {quoteVisualCheckout,checkoutDigest,verifyVisualCheckoutQuoteDigest,type VisualCheckoutQuoteInput,type VisualCheckoutQuote} from './visualCheckoutQuote.js';
import {inspectVisualCheckoutConfirmation,validVisualCheckoutConfirmation,type VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import {CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationPath,exactCustomerCheckoutActivation,customerCheckoutScopeKey,readCurrentCustomerCheckoutActivation,type CustomerCheckoutActivation} from './visualCheckoutCustomerExecution.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
export type {VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import {visualCheckoutLinkReference,validVisualCheckoutReference,parseVisualCheckoutCreatedLink,parseVisualCheckoutRecoveredLink,inspectVisualCheckoutUnpaidLink,readSignedVisualCheckoutCapture,verifyVisualCheckoutCapture,type LinkExpected} from './visualCheckoutProvider.js';

const CAPABILITY='visual_checkout_prepaid_v1',MODE='visual_graph_v1',INTENTS='automationVisualCheckoutIntents',PROOFS='automationVisualCheckoutProviderProofs',CLAIMS='whatsappPaymentLinkClaims',RECEIPTS='whatsappPaymentLinkCaptureReceipts';
const digest=(v:unknown)=>hash(JSON.stringify(v)),eq=(a:unknown,b:unknown)=>checkoutDigest(a)===checkoutDigest(b);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
type Scope={accountId:string;phoneNumberId:string};
export type VisualCheckoutProvider={create(e:LinkExpected):Promise<unknown>;recover(reference:string):Promise<unknown>;send(input:{scope:Scope;waId:string;url:string;totalPaise:number}):Promise<unknown>;link(id:string):Promise<unknown>;payment(id:string):Promise<unknown>;order(id:string):Promise<unknown>};
type Intent={schema:1;reference:string;fingerprint:string;confirmation:VisualCheckoutConfirmation;quote:VisualCheckoutQuote;quoteInput:VisualCheckoutQuoteInput;merchantAccountId:string;providerProofDigest:string;keyBindingDigest?:string;customerActivation?:CustomerCheckoutActivation;adoptionProof?:VisualAdoptionProof;expiresAtMs:number;expiryPolicy?:'customer_6h_v1';state:string;linkId?:string;url?:string;sendWamidHash?:string;paymentId?:string;gatewayOrderId?:string};
let demo:Firestore|undefined;
export function visualCheckoutDemoDb(){
 if(process.env.GCLOUD_PROJECT!=='demo-wa-visual-checkout'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18571')failLink('Visual checkout mutations require the isolated emulator.');
 if(!demo){const name='visual-checkout-synthetic';if(getApps().some(x=>x.name===name))failLink('Unexpected existing demo app.');demo=getFirestore(initializeApp({projectId:'demo-wa-visual-checkout'},name));demo.settings({host:'127.0.0.1:18571',ssl:false});}
 return demo;
}
/** Only named foundation fixture or exact registered loopback worker transport.
 * No release switch, no general emulator/production fallback. */
export function assertVisualCheckoutDemoDb(db:Firestore){
 if(process.env.GCLOUD_PROJECT==='demo-wa-visual-checkout'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:18571'&&db===visualCheckoutDemoDb())return;
 const project='demo-visual-checkout-transport',app=getApps().find(x=>x.name==='[DEFAULT]');
 if(process.env.GCLOUD_PROJECT===project&&(!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT===project)&&process.env.FUNCTIONS_EMULATOR==='true'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&process.env.FIREBASE_AUTH_EMULATOR_HOST==='127.0.0.1:9099'&&app&&(!app.options.projectId||app.options.projectId===project)&&getFirestore(app)===db)return;
 failLink('Visual checkout runtime is not released.');
}
/** Financial routes are independent of the send-release switch. Exact customer
 * intent/activation proof is still required on every write. Captures already
 * funded must reconcile after the live workflow is stopped. */
export const VISUAL_CHECKOUT_CUSTOMER_FINANCIAL_RELEASE_ENABLED=true;
export function customerVisualCheckoutFinancialDb(db:Firestore){
 const app=getApps().find(x=>x.name==='[DEFAULT]');if(!app||getFirestore(app)!==db)return false;
 const prod=process.env.GCLOUD_PROJECT==='wellwithosnew'&&(!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT==='wellwithosnew')&&(!app.options.projectId||app.options.projectId==='wellwithosnew')&&process.env.FUNCTIONS_EMULATOR!=='true'&&!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST;
 const demoProject='demo-visual-checkout-customer-transport',test=process.env.GCLOUD_PROJECT===demoProject&&(!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT===demoProject)&&(!app.options.projectId||app.options.projectId===demoProject)&&process.env.FUNCTIONS_EMULATOR==='true'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&process.env.FIREBASE_AUTH_EMULATOR_HOST==='127.0.0.1:9099';
 return VISUAL_CHECKOUT_CUSTOMER_FINANCIAL_RELEASE_ENABLED&&prod||test;
}
export function assertVisualCheckoutMutationDb(db:Firestore,c:VisualCheckoutConfirmation){
 if(c?.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE){if(validHash(c.customerActivationProofDigest)&&customerVisualCheckoutFinancialDb(db))return;failLink('Exact customer financial checkout scope unavailable.');}
 assertVisualCheckoutDemoDb(db);
}
export const visualCheckoutKeyBindingDigest=(keyId:string)=>(/^rzp_live_[A-Za-z0-9]{4,80}$/.test(keyId)?hash('owner-inr1-key-v1:'+keyId):null);
const intentFingerprint=(c:VisualCheckoutConfirmation,q:VisualCheckoutQuote,merchant:string,proof:string,adoption?:VisualAdoptionProof,activation?:CustomerCheckoutActivation,keyDigest?:string,expiry?:{policy:'customer_6h_v1';at:number})=>checkoutDigest(['visual-checkout-intent-v1',c,q.quoteDigest,merchant,proof,adoption??null,...(activation?[activation,keyDigest??null]:[]),...(expiry?[expiry]:[])]);
function validCustomerIntent(p:Intent){
 if(p.confirmation.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE)return p.customerActivation===undefined&&p.keyBindingDigest===undefined;
 const a=p.customerActivation;
 return !!a&&exactCustomerCheckoutActivation(a,p.confirmation.scope)&&a.activationProofDigest===p.confirmation.customerActivationProofDigest&&a.workflowId===p.confirmation.workflowId&&a.version===p.confirmation.version&&a.epoch===p.confirmation.epoch&&a.graphDigest===p.confirmation.graphDigest&&a.runtimeDigest===p.confirmation.runtimeDigest&&p.keyBindingDigest===a.keyBindingDigest&&p.merchantAccountId===a.merchantAccountId&&p.providerProofDigest===a.providerProofDigest;
}
async function immutableCustomerActivation(db:Firestore,tx:Transaction,p:Intent){
 if(p.confirmation.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE)return true;
 const recorded=(await tx.get(db.doc(customerActivationPath(p.confirmation.scope,p.confirmation.epoch)))).data();
 const a=exactCustomerCheckoutActivation(recorded,p.confirmation.scope);return !!a&&eq(canonicalActivation(a),p.customerActivation);
}
export function canonicalActivation(a:CustomerCheckoutActivation):CustomerCheckoutActivation{ return {schema:a.schema,executionScope:a.executionScope,scope:{accountId:a.scope.accountId,phoneNumberId:a.scope.phoneNumberId},workflowId:a.workflowId,version:a.version,epoch:a.epoch,graphDigest:a.graphDigest,runtimeDigest:a.runtimeDigest,activatedBy:a.activatedBy,enabledAtMs:a.enabledAtMs,merchantAccountId:a.merchantAccountId,keyBindingDigest:a.keyBindingDigest,providerProofDigest:a.providerProofDigest,activationProofDigest:a.activationProofDigest}; }
const providerKeyMatches=(p:Intent,keyId?:string)=>p.confirmation.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!!keyId&&visualCheckoutKeyBindingDigest(keyId)===p.keyBindingDigest;

const confirmationDigest=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-checkout-confirmation-v2',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
export async function reserveVisualCheckoutInTransaction(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number,auth:PrivateOwnerAuthReader){
 assertVisualCheckoutMutationDb(db,c);if(!validVisualCheckoutConfirmation(c))failLink('Invalid checkout confirmation.');
 const reference=visualCheckoutLinkReference(confirmationDigest(c)),ref=db.doc(INTENTS+'/'+reference),prior=await tx.get(ref);
 if(prior.exists){const p=prior.data() as Intent;if(!intentOkay(p,reference)||!eq(p.confirmation,c))failLink('Checkout confirmation conflict.');return {reference,state:p.state,replayed:true};}
 const live=c.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE,lock=live?await readVisualCheckoutCommitLock(db,tx,c):null;
 if(live&&!lock)failLink('A prior checkout is pending or requires review.');
 const a0=await inspectVisualCheckoutConfirmation(db,tx,c,now,'prepaid',auth),a={...a0,...(a0.customerActivation?{customerActivation:canonicalActivation(a0.customerActivation)}:{})},expiresAtMs=Math.floor((c.eventAtMs+(live?360:30)*60000)/1000)*1000,expiry=live?{policy:'customer_6h_v1' as const,at:expiresAtMs}:undefined,fingerprint=intentFingerprint(c,a.quote,a.merchantAccountId,a.providerProofDigest,a.adoptionProof,a.customerActivation,a.keyBindingDigest,expiry);
 if(expiresAtMs<=now+300000)failLink('Checkout confirmation expires too soon.');
 tx.create(ref,{schema:1,reference,fingerprint,confirmation:c,...a,expiresAtMs,...(expiry?{expiryPolicy:expiry.policy}:{}),state:'prepared',createdAt:FieldValue.serverTimestamp()});if(lock)writeVisualCheckoutCommitLock(tx,lock,{mode:'prepaid',reference,confirmationDigest:confirmationDigest(c)});return {reference,state:'prepared',replayed:false};
}
function expected(p:Intent):LinkExpected&{expiryPolicy?:'customer_6h_v1'}{return {reference:p.reference,totalPaise:p.quote.totalPaise,createdAtMs:p.confirmation.eventAtMs,expiresAtMs:p.expiresAtMs,...(p.expiryPolicy?{expiryPolicy:p.expiryPolicy}:{}),...(p.linkId?{linkId:p.linkId}:{})};}
function intentOkay(p:Intent|undefined,reference:string){return p&&p.schema===1&&p.reference===reference&&validVisualCheckoutConfirmation(p.confirmation)&&p.reference===visualCheckoutLinkReference(confirmationDigest(p.confirmation))&&(p.adoptionProof?validAdoptionProof(p.confirmation,p.adoptionProof):p.quote?.quoteDigest===p.confirmation.quoteDigest)&&verifyVisualCheckoutQuoteDigest(p.quote)&&validCustomerIntent(p)&&((p.expiryPolicy===undefined&&pos(p.expiresAtMs)&&p.expiresAtMs>p.confirmation.eventAtMs&&p.expiresAtMs-p.confirmation.eventAtMs<=60*60000)||(p.expiryPolicy==='customer_6h_v1'&&p.confirmation.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE&&p.expiresAtMs===Math.floor((p.confirmation.eventAtMs+360*60000)/1000)*1000))&&p.fingerprint===intentFingerprint(p.confirmation,p.quote,p.merchantAccountId,p.providerProofDigest,p.adoptionProof,p.customerActivation,p.keyBindingDigest,p.expiryPolicy?{policy:p.expiryPolicy,at:p.expiresAtMs}:undefined);}
async function verifyCurrent(db:Firestore,tx:Transaction,p:Intent,now:number,auth:PrivateOwnerAuthReader){
 if(now>=p.expiresAtMs-300000)failLink('Checkout link expired.');
 const fresh=await inspectVisualCheckoutConfirmation(db,tx,p.confirmation,now,'prepaid',auth);if(!eq(fresh.quote,p.quote)||!eq(fresh.quoteInput,p.quoteInput)||fresh.providerProofDigest!==p.providerProofDigest||fresh.merchantAccountId!==p.merchantAccountId||!eq(fresh.adoptionProof??null,p.adoptionProof??null)||!eq(fresh.customerActivation?canonicalActivation(fresh.customerActivation):null,p.customerActivation??null)||fresh.keyBindingDigest!==p.keyBindingDigest)failLink('Checkout review changed.');
}
async function claim(db:Firestore,ref:FirebaseFirestore.DocumentReference,reference:string,phase:'create'|'send',now:number,auth:PrivateOwnerAuthReader){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!intentOkay(p,reference)||!p)failLink('Checkout intent unavailable.');
 const wanted=phase==='create'?'prepared':'link_created';if(p.state!==wanted)return {state:p.state,claimed:false as const,p};await verifyCurrent(db,tx,p,now,auth);
 tx.update(ref,{state:phase+'_reserved',updatedAt:FieldValue.serverTimestamp()});return {state:phase+'_reserved',claimed:true as const,p};});
}
async function recheck(db:Firestore,ref:FirebaseFirestore.DocumentReference,reference:string,state:string,now:number,auth:PrivateOwnerAuthReader){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!intentOkay(p,reference)||!p||p.state!==state)failLink('Checkout state changed.');await verifyCurrent(db,tx,p,now,auth);return p;});
}
async function recordCreate(db:Firestore,ref:FirebaseFirestore.DocumentReference,parsed:{linkId:string;shortUrl:string}|null){
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(!p||!['create_reserved','create_unknown'].includes(p.state))return;
 tx.update(ref,parsed?{state:'link_created',linkId:parsed.linkId,url:parsed.shortUrl,updatedAt:FieldValue.serverTimestamp()}:{state:'create_unknown',updatedAt:FieldValue.serverTimestamp()});});
}
export async function rehearseVisualCheckoutPipeline(db:Firestore,reference:string,provider:VisualCheckoutProvider,auth:PrivateOwnerAuthReader,clock:()=>number=Date.now,keyId?:string){
 if(!validVisualCheckoutReference(reference))failLink('Invalid reference.');
 const ref=db.doc(INTENTS+'/'+reference),initial=(await ref.get()).data() as Intent|undefined;if(!initial||!intentOkay(initial,reference)||!providerKeyMatches(initial,keyId))failLink('Exact checkout credentials unavailable.');assertVisualCheckoutMutationDb(db,initial.confirmation);
 const created=await claim(db,ref,reference,'create',clock(),auth);
 if(created.claimed||['create_reserved','create_unknown'].includes(created.state)){
  let parsed:null|{linkId:string;shortUrl:string}=null;try{const p=await recheck(db,ref,reference,created.state,clock(),auth);parsed=created.claimed?parseVisualCheckoutCreatedLink(expected(p),await provider.create(expected(p))):parseVisualCheckoutRecoveredLink(expected(p),await provider.recover(reference));}catch{/* Unknown provider outcome; never create again. */}
  await recordCreate(db,ref,parsed);if(!parsed)return 'create_unknown';
 }
 const sending=await claim(db,ref,reference,'send',clock(),auth);if(!sending.claimed)return sending.state;
 let outbound:string|null=null;try{const p=await recheck(db,ref,reference,'send_reserved',clock(),auth);const result=await provider.send({scope:p.confirmation.scope,waId:p.confirmation.waId,url:p.url!,totalPaise:p.quote.totalPaise});const wire=result as any;if(Array.isArray(wire?.contacts)&&wire.contacts.length===1&&wire.contacts[0]?.wa_id===p.confirmation.waId&&Array.isArray(wire.messages)&&wire.messages.length===1&&wamid(wire.messages[0]?.id))outbound=wire.messages[0].id;}catch{/* Unknown delivery; never resend. */}
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(p?.state!=='send_reserved')return p?.state??'held';const state=outbound?'sent':'send_unknown';tx.update(ref,{state,...(outbound?{sendWamidHash:hash(outbound)}:{}),updatedAt:FieldValue.serverTimestamp()});return state;});
}
export async function rehearseVisualCheckoutCapture(db:Firestore,reference:string,raw:Buffer,signature:string,secret:string,eventId:string,provider:VisualCheckoutProvider,now:number,keyId?:string){
 if(!validVisualCheckoutReference(reference))return 'held';const ref=db.doc(INTENTS+'/'+reference),prior=(await ref.get()).data() as Intent|undefined;
 if(!prior||!intentOkay(prior,reference)||!['create_reserved','create_unknown','link_created','send_reserved','send_unknown','sent','cancel_reserved','cancel_unknown','closed_unpaid','captured','capture_review'].includes(prior.state))return 'held';
 assertVisualCheckoutMutationDb(db,prior.confirmation);if(!providerKeyMatches(prior,keyId))return 'provider_unavailable';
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
  let reason:string|null=!await immutableCustomerActivation(db,tx,p)?'activation_review':verified.captureAtMs>p.expiresAtMs?'late_capture':p.state==='closed_unpaid'?'payment_after_unpaid_closure':!(['send_reserved','send_unknown','sent'].includes(p.state)||['cancel_reserved','cancel_unknown'].includes(p.state)&&validHash(p.sendWamidHash))?'link_delivery_unverified':null;
  // Capture reconciliation must not be stopped by a subsequent pause or
  // disabled flow: funds already captured require a durable receipt/review.
  let identity:Awaited<ReturnType<typeof readLinkIdentity>>|null=null;
  try{identity=await readLinkIdentity(db,tx,p.quoteInput);if(identity.customerRevision!==p.quote.customerRevision||identity.leadRevision!==p.quote.leadRevision||identity.credentialRevision!==p.quote.credentialRevision)reason=reason??'identity_review';}catch(error){if(!(error instanceof LinkPaymentReviewError))throw error;reason=reason??'identity_review';}
  if(p.adoptionProof&&!await verifyStoredVisualAdoption(db,tx,p.confirmation,p.adoptionProof,p.quote))reason=reason??'adoption_review';
  const products=await tx.getAll(...p.quote.lines.map(x=>db.doc('products/'+x.productId)));
  if(products.some((x,n)=>!x.exists||x.get('status')!=='active'||revision(x)!==p.quote.lines[n].productRevision))reason=reason??'quote_review';
  if(p.quote.offerRevision!==null){const o=await tx.get(db.doc('whatsappPaymentLinkRuntime/pulpOffer'));if(revision(o)!==p.quote.offerRevision)reason=reason??'quote_review';}
  const outcome=reason?'capture_review':'capture_applied';
  if(!lc.exists)tx.create(linkClaim,{reference,linkId:verified.linkId});tx.create(paymentClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(gatewayClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(receipt,{...record,outcome,...(reason?{reason}:{})});tx.update(ref,{state:reason?'capture_review':'captured',linkId:verified.linkId,paymentId:verified.paymentId,gatewayOrderId:verified.orderId,captureReceiptId:receipt.id,updatedAt:stamp,...(reason?{reviewReason:reason}:{})});
  if(!reason&&identity){const q=p.quote,a=q.address;tx.create(orderRef,{customerId:q.customerId,customerName:String(identity.customer.name),customerMobile:p.confirmation.waId.slice(-10),deliveryName:a.name,deliveryAddress:[a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode].filter(Boolean).join(', '),deliveryAddressLine:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),deliveryCity:a.city,deliveryState:a.state,deliveryPincode:a.pincode,items:q.lines.map(x=>({productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPrice:x.unitPaise/100,lineTotal:x.linePaise/100,gstRate:x.gstRate,hsn:x.hsn,pricingBasis:x.pricingBasis})),combo:null,subtotal:q.subtotalPaise/100,deliveryCharge:q.shippingPaise/100,total:q.totalPaise/100,currency:'INR',status:'paid_pending_stock_check',source:'whatsapp_visual_prepaid_checkout',payment:{provider:'razorpay',orderId:verified.orderId,paymentId:verified.paymentId,status:'captured',method:verified.method,verifiedAt:stamp},visualCheckout:{reference,fingerprint:p.fingerprint,quoteDigest:q.quoteDigest,signedQuoteDigest:p.confirmation.quoteDigest,...(p.adoptionProof?{adoptionReceiptId:p.adoptionProof.receiptId}:{}),confirmationMessageId:p.confirmation.messageId,workflowId:p.confirmation.workflowId,runId:p.confirmation.runId,leadId:q.leadId,captureReceiptId:receipt.id,...(p.customerActivation?{executionScope:CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationProofDigest:p.customerActivation.activationProofDigest}:{})},paidAt:stamp,createdAt:stamp,updatedAt:stamp});enqueueVisualCheckoutAcknowledgement(db,tx,p.confirmation,p.customerActivation,orderRef.id,'prepaid',receipt.id,q.totalPaise);}
  return outcome;
 });
}

/** Private continuation seam, invoked only from the existing signed worker.
 * No new callable or scheduler; the caller supplies its existing transaction
 * guard for the exact admitted current control event. Financial provenance
 * and immutable current credential/account are independently rechecked. */
type ContinuationAction={reference:string;fingerprint:string;jobId:string;messageId:string;scope:Scope;conversationId:string;waId:string;action:'resume'|'switch';currentActivation:CustomerCheckoutActivation};
type ContinuationProvider=Pick<VisualCheckoutProvider,'link'>&{cancel(id:string):Promise<unknown>};
type ContinuationGuard=(tx:Transaction)=>Promise<boolean>;
type ContinuationResult={state:'pending';reference:string;url:string;totalPaise:number}|{state:'closed_unpaid'|'captured'|'held';reference:string};
export async function processVisualCheckoutContinuation(db:Firestore,a:ContinuationAction,provider:ContinuationProvider,keyId:string,guard:ContinuationGuard,clock:()=>number=Date.now):Promise<ContinuationResult>{
 const held={state:'held' as const,reference:a.reference};
 if(!customerVisualCheckoutFinancialDb(db)||!validVisualCheckoutReference(a.reference)||!validHash(a.fingerprint)||!validHash(a.jobId)||!validHash(a.messageId)||!validHash(a.currentActivation?.activationProofDigest)||!['resume','switch'].includes(a.action)||a.conversationId!==hash(a.scope.phoneNumberId+':'+a.waId))return held;
 const ref=db.doc(INTENTS+'/'+a.reference),read=async(tx:Transaction)=>{
  const p=(await tx.get(ref)).data() as Intent|undefined;
  if(!p||!intentOkay(p,a.reference)||p.fingerprint!==a.fingerprint||p.confirmation.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!providerKeyMatches(p,keyId)||p.confirmation.conversationId!==a.conversationId||p.confirmation.waId!==a.waId||p.confirmation.scope.accountId!==a.scope.accountId||p.confirmation.scope.phoneNumberId!==a.scope.phoneNumberId||p.merchantAccountId!==a.currentActivation.merchantAccountId||p.keyBindingDigest!==a.currentActivation.keyBindingDigest||!validHash(p.sendWamidHash)||!p.linkId||!p.url||!await immutableCustomerActivation(db,tx,p)||!await guard(tx))return null;
  const head=(await tx.get(db.doc('automationWorkflowRuntime/'+customerCheckoutScopeKey(a.scope)))).data(),active=await readCurrentCustomerCheckoutActivation(db,tx,a.scope,head,clock());if(!active||active.activationProofDigest!==a.currentActivation.activationProofDigest||active.merchantAccountId!==p.merchantAccountId||active.keyBindingDigest!==p.keyBindingDigest||p.state==='closed_unpaid'&&!await readVerifiedVisualUnpaidClosure(db,tx,p as any))return null;
  return p;
 };
 const initial=await db.runTransaction(read);if(!initial)return held;
 if(initial.state==='captured')return {state:'captured',reference:a.reference};
 if(!['sent','cancel_reserved','cancel_unknown','closed_unpaid'].includes(initial.state))return held;
 const inspect=async(p:Intent)=>{try{return inspectVisualCheckoutUnpaidLink(expected(p),await provider.link(p.linkId!),clock());}catch{return null;}};
 const commitClosed=async(p:Intent,proof:NonNullable<Awaited<ReturnType<typeof inspect>>>):Promise<ContinuationResult>=>{
  if(proof.state!=='closed_unpaid')return held;
  return db.runTransaction(async tx=>{const current=await read(tx);if(!current)return held;if(current.state==='captured')return {state:'captured',reference:a.reference};if(!['sent','cancel_reserved','cancel_unknown','closed_unpaid'].includes(current.state)||current.fingerprint!==p.fingerprint||current.linkId!==proof.linkId)return held;
   if(current.state==='closed_unpaid')return {state:'closed_unpaid',reference:a.reference};const receipt:VisualUnpaidClosure={schema:1,reference:a.reference,fingerprint:current.fingerprint,linkId:proof.linkId,keyBindingDigest:current.keyBindingDigest!,merchantAccountId:current.merchantAccountId,totalPaise:current.quote.totalPaise,expiresAtMs:current.expiresAtMs,status:proof.status,providerTerminalAtMs:proof.providerTerminalAtMs,verifiedAtMs:clock(),actionJobId:a.jobId,actionMessageId:a.messageId};
   const id=visualUnpaidClosureDigest(receipt),r=db.doc('automationVisualCheckoutUnpaidReceipts/'+id),old=await tx.get(r);if(old.exists)return held;
   tx.create(r,receipt);tx.update(ref,{state:'closed_unpaid',unpaidClosureId:id,updatedAt:FieldValue.serverTimestamp()});return {state:'closed_unpaid',reference:a.reference};
  });
 };
 const before=await inspect(initial);if(!before)return held;
 if(before.state==='closed_unpaid')return commitClosed(initial,before);
 if(a.action==='resume'){
  if(initial.state!=='sent'||before.shortUrl!==initial.url||clock()>=initial.expiresAtMs)return held;
  return db.runTransaction(async tx=>{const current=await read(tx);if(!current)return held;if(current.state==='captured')return {state:'captured',reference:a.reference};return current.state==='sent'&&current.fingerprint===initial.fingerprint&&current.url===before.shortUrl?{state:'pending',reference:a.reference,url:before.shortUrl,totalPaise:current.quote.totalPaise}:held;});
 }
 if(initial.state!=='sent')return held; // uncertain cancellation: GET above only.
 const attempt=checkoutDigest(['visual-switch-payment-v1',a.reference,a.jobId,a.messageId,a.currentActivation.activationProofDigest]);
 const reserved=await db.runTransaction(async tx=>{const p=await read(tx);if(!p||p.state!=='sent'||p.fingerprint!==initial.fingerprint)return false;tx.update(ref,{state:'cancel_reserved',cancelAttemptId:attempt,cancelJobId:a.jobId,cancelMessageId:a.messageId,updatedAt:FieldValue.serverTimestamp()});return true;});if(!reserved)return held;
 const prepared=await db.runTransaction(async tx=>{const p=await read(tx);if(!p||p.state!=='cancel_reserved'||(p as any).cancelAttemptId!==attempt)return null;tx.update(ref,{cancelProviderStarted:true,updatedAt:FieldValue.serverTimestamp()});return p;});
 if(!prepared)return held;
 try{await provider.cancel(prepared.linkId!);}catch{/* never issue a second POST */}
 const after=await inspect(prepared);if(after?.state==='closed_unpaid')return commitClosed(prepared,after);
 return db.runTransaction(async tx=>{const p=(await tx.get(ref)).data() as Intent|undefined;if(p?.state==='captured')return {state:'captured',reference:a.reference};if(p?.state==='cancel_reserved'&&(p as any).cancelAttemptId===attempt)tx.update(ref,{state:'cancel_unknown',updatedAt:FieldValue.serverTimestamp()});return held;});
}
