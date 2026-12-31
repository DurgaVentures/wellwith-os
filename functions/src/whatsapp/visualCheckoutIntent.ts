/** Disconnected visual prepaid checkout adapter. No registered handler,
 * production enable or provider secrets. Its only mutating harness is the
 * exact named demo Firestore; callers must not bypass the signed graph gate.
 */
import {initializeApp,getApps} from 'firebase-admin/app';
import {getFirestore,FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {hash,validHash,id,numeric,millis,revision,failLink,LinkPaymentReviewError} from './paymentLinkQuote.js';
import {readVisualLinkIdentity as readLinkIdentity} from './visualCheckoutIdentity.js';
import {validAdoptionProof,verifyStoredVisualAdoption,type VisualAdoptionProof} from './visualCheckoutAdoptionReceipt.js';
import {quoteVisualCheckout,checkoutDigest,verifyVisualCheckoutQuoteDigest,type VisualCheckoutQuoteInput,type VisualCheckoutQuote} from './visualCheckoutQuote.js';
import {inspectVisualCheckoutConfirmation,validVisualCheckoutConfirmation,type VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
export type {VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import {visualCheckoutLinkReference,validVisualCheckoutReference,parseVisualCheckoutCreatedLink,parseVisualCheckoutRecoveredLink,readSignedVisualCheckoutCapture,verifyVisualCheckoutCapture,type LinkExpected} from './visualCheckoutProvider.js';

const CAPABILITY='visual_checkout_prepaid_v1',MODE='visual_graph_v1',INTENTS='automationVisualCheckoutIntents',PROOFS='automationVisualCheckoutProviderProofs',CLAIMS='whatsappPaymentLinkClaims',RECEIPTS='whatsappPaymentLinkCaptureReceipts';
const digest=(v:unknown)=>hash(JSON.stringify(v)),eq=(a:unknown,b:unknown)=>checkoutDigest(a)===checkoutDigest(b);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
type Scope={accountId:string;phoneNumberId:string};
type Provider={create(e:LinkExpected):Promise<unknown>;recover(reference:string):Promise<unknown>;send(input:{scope:Scope;waId:string;url:string;totalPaise:number}):Promise<unknown>;link(id:string):Promise<unknown>;payment(id:string):Promise<unknown>;order(id:string):Promise<unknown>};
type Intent={schema:1;reference:string;fingerprint:string;confirmation:VisualCheckoutConfirmation;quote:VisualCheckoutQuote;quoteInput:VisualCheckoutQuoteInput;merchantAccountId:string;providerProofDigest:string;adoptionProof?:VisualAdoptionProof;expiresAtMs:number;state:string;linkId?:string;url?:string;sendWamidHash?:string;paymentId?:string;gatewayOrderId?:string};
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
const demoOnly=assertVisualCheckoutDemoDb;
const confirmationDigest=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-checkout-confirmation-v2',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
export async function reserveVisualCheckoutInTransaction(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number,auth:PrivateOwnerAuthReader){
 demoOnly(db);if(!validVisualCheckoutConfirmation(c))failLink('Invalid checkout confirmation.');
 const reference=visualCheckoutLinkReference(confirmationDigest(c)),ref=db.doc(INTENTS+'/'+reference),prior=await tx.get(ref);
 if(prior.exists){const p=prior.data() as Intent;if(!intentOkay(p,reference)||!eq(p.confirmation,c))failLink('Checkout confirmation conflict.');return {reference,state:p.state,replayed:true};}
 const a=await inspectVisualCheckoutConfirmation(db,tx,c,now,'prepaid',auth),fingerprint=checkoutDigest(['visual-checkout-intent-v1',c,a.quote.quoteDigest,a.merchantAccountId,a.providerProofDigest,a.adoptionProof??null]),expiresAtMs=Math.floor((c.eventAtMs+30*60000)/1000)*1000;
 if(expiresAtMs<=now+300000)failLink('Checkout confirmation expires too soon.');
 tx.create(ref,{schema:1,reference,fingerprint,confirmation:c,...a,expiresAtMs,state:'prepared',createdAt:FieldValue.serverTimestamp()});return {reference,state:'prepared',replayed:false};
}
function expected(p:Intent):LinkExpected{return {reference:p.reference,totalPaise:p.quote.totalPaise,createdAtMs:p.confirmation.eventAtMs,expiresAtMs:p.expiresAtMs,...(p.linkId?{linkId:p.linkId}:{})};}
function intentOkay(p:Intent|undefined,reference:string){return p&&p.schema===1&&p.reference===reference&&validVisualCheckoutConfirmation(p.confirmation)&&p.reference===visualCheckoutLinkReference(confirmationDigest(p.confirmation))&&(p.adoptionProof?validAdoptionProof(p.confirmation,p.adoptionProof):p.quote?.quoteDigest===p.confirmation.quoteDigest)&&verifyVisualCheckoutQuoteDigest(p.quote)&&p.fingerprint===checkoutDigest(['visual-checkout-intent-v1',p.confirmation,p.quote.quoteDigest,p.merchantAccountId,p.providerProofDigest,p.adoptionProof??null]);}
async function verifyCurrent(db:Firestore,tx:Transaction,p:Intent,now:number,auth:PrivateOwnerAuthReader){
 if(now>=p.expiresAtMs-300000)failLink('Checkout link expired.');
 const fresh=await inspectVisualCheckoutConfirmation(db,tx,p.confirmation,now,'prepaid',auth);if(!eq(fresh.quote,p.quote)||!eq(fresh.quoteInput,p.quoteInput)||fresh.providerProofDigest!==p.providerProofDigest||fresh.merchantAccountId!==p.merchantAccountId||!eq(fresh.adoptionProof??null,p.adoptionProof??null))failLink('Checkout review changed.');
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
export async function rehearseVisualCheckoutPipeline(db:Firestore,reference:string,provider:Provider,auth:PrivateOwnerAuthReader,clock:()=>number=Date.now){
 demoOnly(db);if(!validVisualCheckoutReference(reference))failLink('Invalid reference.');
 const ref=db.doc(INTENTS+'/'+reference),created=await claim(db,ref,reference,'create',clock(),auth);
 if(created.claimed||['create_reserved','create_unknown'].includes(created.state)){
  let parsed:null|{linkId:string;shortUrl:string}=null;try{const p=await recheck(db,ref,reference,created.state,clock(),auth);parsed=created.claimed?parseVisualCheckoutCreatedLink(expected(p),await provider.create(expected(p))):parseVisualCheckoutRecoveredLink(expected(p),await provider.recover(reference));}catch{/* Unknown provider outcome; never create again. */}
  await recordCreate(db,ref,parsed);if(!parsed)return 'create_unknown';
 }
 const sending=await claim(db,ref,reference,'send',clock(),auth);if(!sending.claimed)return sending.state;
 let outbound:string|null=null;try{const p=await recheck(db,ref,reference,'send_reserved',clock(),auth);const result=await provider.send({scope:p.confirmation.scope,waId:p.confirmation.waId,url:p.url!,totalPaise:p.quote.totalPaise});const wire=result as any;if(Array.isArray(wire?.contacts)&&wire.contacts.length===1&&wire.contacts[0]?.wa_id===p.confirmation.waId&&Array.isArray(wire.messages)&&wire.messages.length===1&&wamid(wire.messages[0]?.id))outbound=wire.messages[0].id;}catch{/* Unknown delivery; never resend. */}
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
  if(p.adoptionProof&&!await verifyStoredVisualAdoption(db,tx,p.confirmation,p.adoptionProof,p.quote))reason=reason??'adoption_review';
  const products=await tx.getAll(...p.quote.lines.map(x=>db.doc('products/'+x.productId)));
  if(products.some((x,n)=>!x.exists||x.get('status')!=='active'||revision(x)!==p.quote.lines[n].productRevision))reason=reason??'quote_review';
  if(p.quote.offerRevision!==null){const o=await tx.get(db.doc('whatsappPaymentLinkRuntime/pulpOffer'));if(revision(o)!==p.quote.offerRevision)reason=reason??'quote_review';}
  const outcome=reason?'capture_review':'capture_applied';
  if(!lc.exists)tx.create(linkClaim,{reference,linkId:verified.linkId});tx.create(paymentClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(gatewayClaim,{reference,paymentId:verified.paymentId,gatewayOrderId:verified.orderId});tx.create(receipt,{...record,outcome,...(reason?{reason}:{})});tx.update(ref,{state:reason?'capture_review':'captured',linkId:verified.linkId,paymentId:verified.paymentId,gatewayOrderId:verified.orderId,captureReceiptId:receipt.id,updatedAt:stamp,...(reason?{reviewReason:reason}:{})});
  if(!reason&&identity){const q=p.quote,a=q.address;tx.create(orderRef,{customerId:q.customerId,customerName:String(identity.customer.name),customerMobile:p.confirmation.waId.slice(-10),deliveryName:a.name,deliveryAddress:[a.addressLine1,a.addressLine2??'',a.city,a.state,a.pincode].filter(Boolean).join(', '),deliveryAddressLine:[a.addressLine1,a.addressLine2??''].filter(Boolean).join(' '),deliveryCity:a.city,deliveryState:a.state,deliveryPincode:a.pincode,items:q.lines.map(x=>({productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPrice:x.unitPaise/100,lineTotal:x.linePaise/100,gstRate:x.gstRate,hsn:x.hsn,pricingBasis:x.pricingBasis})),combo:null,subtotal:q.subtotalPaise/100,deliveryCharge:q.shippingPaise/100,total:q.totalPaise/100,currency:'INR',status:'paid_pending_stock_check',source:'whatsapp_visual_prepaid_checkout',payment:{provider:'razorpay',orderId:verified.orderId,paymentId:verified.paymentId,status:'captured',method:verified.method,verifiedAt:stamp},visualCheckout:{reference,fingerprint:p.fingerprint,quoteDigest:q.quoteDigest,signedQuoteDigest:p.confirmation.quoteDigest,...(p.adoptionProof?{adoptionReceiptId:p.adoptionProof.receiptId}:{}),confirmationMessageId:p.confirmation.messageId,workflowId:p.confirmation.workflowId,runId:p.confirmation.runId,leadId:q.leadId,captureReceiptId:receipt.id},paidAt:stamp,createdAt:stamp,updatedAt:stamp});}
  return outcome;
 });
}
