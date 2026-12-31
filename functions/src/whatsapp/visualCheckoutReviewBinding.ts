/** Private signed checkout preview preparation; no writes or provider calls.
 * Caller must already have verified HMAC, active owner capability, immutable
 * graph/session and the exact current native form reply within the same tx.
 * Raw address remains in one private claim envelope, never in chat payload,
 * queue payload, logs or accepted-message proof. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {parseCheckoutQuote,type CheckoutMode} from './automationCheckoutModel.js';
import type {SubmittedAddress} from './visualAddressForm.js';
import type {Scope,ChoiceProof} from './visualSignedReplyAdapter.js';
import {quoteVisualCheckout,verifyVisualCheckoutQuoteDigest} from './visualCheckoutQuote.js';
import {inspectVisualCheckoutIdentity,provisionalNewCheckoutQuote} from './visualCheckoutIdentityAcquisition.js';
import type {ProductPricePin} from './visualCheckoutProductPrice.js';
import {quoteVisualFullCod,verifyFullCodQuote} from './visualFullCodModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const digest=(v:unknown)=>hash(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
type OwnerRunProof={ownerChallengeId:string;ownerProofDigest:string;executionScope?:never;customerActivationProofDigest?:never};
type CustomerRunProof={executionScope:'customer_checkout_live';customerActivationProofDigest:string;ownerChallengeId?:never;ownerProofDigest?:never};
type Run={scope:Scope;workflowId:string;version:number;epoch:number;runId:string;runtimeDigest:string;conversationId:string;waIdHash:string}&(OwnerRunProof|CustomerRunProof);
type ReviewedIdentity={identityKind:'verified_existing';customerId:string;leadId:string}|{identityKind:'new_unclaimed';identityPlanDigest:string;proposedCustomerId:string;existingLeadId:string|null};
export type PreparedAddressReview=Run&ReviewedIdentity&{schema:1;address:SubmittedAddress;addressDigest:string;expiresAtMs:number};
export type UnboundQuoteReview=Run&ReviewedIdentity&{schema:1;productId:string;quantity:number;paymentMode:CheckoutMode;expiresAtMs:number;quoteDigest:string;addressEventId:string;addressDigest:string};
export type PrivateQuoteReview=UnboundQuoteReview&{confirmNonceHash:string};
const sameRun=(r:Run):Run=>({scope:r.scope,workflowId:r.workflowId,version:r.version,epoch:r.epoch,runId:r.runId,runtimeDigest:r.runtimeDigest,conversationId:r.conversationId,waIdHash:r.waIdHash,...(r.executionScope==='customer_checkout_live'?{executionScope:r.executionScope,customerActivationProofDigest:r.customerActivationProofDigest}:{ownerChallengeId:r.ownerChallengeId,ownerProofDigest:r.ownerProofDigest})});
const valid=(r:Run,waId:string)=>r?.scope?.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(r.scope.phoneNumberId)&&/^91[6-9]\d{9}$/.test(waId)&&r.conversationId===hash(r.scope.phoneNumberId+':'+waId)&&r.waIdHash===hash(waId)&&uuid(r.workflowId)&&pos(r.version)&&pos(r.epoch)&&hex(r.runId)&&hex(r.runtimeDigest)&&(r.executionScope==='customer_checkout_live'?hex(r.customerActivationProofDigest)&&r.ownerChallengeId===undefined&&r.ownerProofDigest===undefined:r.executionScope===undefined&&r.customerActivationProofDigest===undefined&&hex(r.ownerChallengeId)&&hex(r.ownerProofDigest));
const money=(p:number)=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:p%100?2:0,maximumFractionDigits:2});
export async function prepareVisualCheckoutReview(db:Firestore,tx:Transaction,input:{run:Run;waId:string;eventId:string;eventAtMs:number;expiresAtMs:number;now:number;address:SubmittedAddress;addressDigest:string;config:unknown;productPrice?:ProductPricePin}){
 const {run,waId,eventId,eventAtMs,expiresAtMs,now}=input,c=parseCheckoutQuote(input.config),raw=input.address,address=raw&&{name:raw.name,address:raw.address,city:raw.city,state:raw.state,pincode:raw.pincode,quantity:raw.quantity,mobile:raw.mobile};
 if(!valid(run,waId)||!hex(eventId)||!pos(eventAtMs)||!pos(now)||eventAtMs>now||now-eventAtMs>300000||!pos(expiresAtMs)||expiresAtMs<=now||expiresAtMs-eventAtMs>(run.executionScope==='customer_checkout_live'?24*3600000:15*60000)||!c?.productId||!address||digest(address)!==input.addressDigest||address.mobile!==waId.slice(-10)||!Number.isSafeInteger(address.quantity)||address.quantity<1||address.quantity>20)return null;
 const lookup={scope:run.scope,waId,conversationId:run.conversationId},provisional=input.productPrice?await provisionalNewCheckoutQuote(db,tx,{...lookup,address,addressDigest:input.addressDigest,config:input.config,productPrice:input.productPrice}):null;
 const identity=provisional?.identity??await inspectVisualCheckoutIdentity(db,tx,lookup);
 if(identity.kind==='held')return null;
 let reviewedIdentity:ReviewedIdentity,quoteDigest:string,item:{name:string;quantity:number},shippingPaise:number,totalPaise:number,collectiblePaise:number;
 if(identity.kind==='new_unclaimed'){
  if(!provisional?.terms||!provisional.quoteDigest||provisional.identity.kind!=='new_unclaimed')return null;
  reviewedIdentity={identityKind:'new_unclaimed',identityPlanDigest:identity.identityPlanDigest,proposedCustomerId:identity.proposedCustomerId,existingLeadId:identity.existingLeadId};
  const q=provisional.terms;quoteDigest=provisional.quoteDigest;item={name:q.name,quantity:q.quantity};shippingPaise=q.shippingPaise;totalPaise=q.totalPaise;collectiblePaise=q.collectiblePaise;
 }else{
  const {customerId,leadId}=identity,checkoutAddress={name:address.name,address:address.address,city:address.city,state:address.state,pincode:address.pincode},common={accountId:run.scope.accountId,phoneNumberId:run.scope.phoneNumberId,waId,conversationId:run.conversationId,customerId,leadId,items:[{productId:c.productId,quantity:address.quantity}],address:checkoutAddress};
  const q=c.paymentMode==='prepaid'?await quoteVisualCheckout(db,tx,{...common,paymentMode:'prepaid'}):await quoteVisualFullCod(db,tx,{...common,paymentMode:'cod'});
  if(q.lines.length!==1||q.lines[0].productId!==c.productId||q.lines[0].quantity!==address.quantity||q.paymentMode==='prepaid'&&!verifyVisualCheckoutQuoteDigest(q)||q.paymentMode==='cod'&&!verifyFullCodQuote(q))return null;
  reviewedIdentity={identityKind:'verified_existing',customerId,leadId};quoteDigest=q.quoteDigest;item=q.lines[0];shippingPaise=q.shippingPaise;totalPaise=q.totalPaise;collectiblePaise=q.paymentMode==='cod'?q.collectiblePaise:0;
 }
 const body='Order review / ಆರ್ಡರ್ ಪರಿಶೀಲನೆ\n'+item.name+' × '+item.quantity+'\n'+(shippingPaise?'Delivery / ವಿತರಣೆ: '+money(shippingPaise)+'\n':'')+'Total / ಒಟ್ಟು: '+money(totalPaise)+'\n'+(c.paymentMode==='cod'?'Pay now / ಈಗ ಪಾವತಿ: ₹0\nPay on delivery / ತಲುಪಿದಾಗ ಪಾವತಿ: '+money(collectiblePaise):'Online payment / ಆನ್‌ಲೈನ್ ಪಾವತಿ: '+money(totalPaise))+'\nDelivery details confirmed / ವಿಳಾಸ ದೃಢೀಕರಿಸಲಾಗಿದೆ';
 if(body.length>1024||/[\x00-\x08\x0b-\x1f\x7f]/.test(body)||body.includes('{{')||body.includes('}}'))return null;
 const proofExpiry=Math.min(expiresAtMs,eventAtMs+15*60000),provenance=sameRun(run),addressReview:PreparedAddressReview={...provenance,schema:1,address:{name:address.name,address:address.address,city:address.city,state:address.state,pincode:address.pincode,quantity:address.quantity,mobile:address.mobile},addressDigest:input.addressDigest,...reviewedIdentity,expiresAtMs:proofExpiry};
 const quoteReview={...provenance,schema:1 as const,productId:c.productId,quantity:address.quantity,paymentMode:c.paymentMode,...reviewedIdentity,expiresAtMs:proofExpiry,quoteDigest,addressEventId:eventId,addressDigest:input.addressDigest};
 return {addressReview,quoteReview,body,buttons:[{id:'confirm_order',title:'Confirm Order'},{id:'edit_address',title:'Edit Address'},{id:'main_menu',title:'Main Menu'}]};
}
export function bindVisualCheckoutQuote(review:UnboundQuoteReview,choices:ChoiceProof[]):PrivateQuoteReview|null{
 const expected=['confirm_order','edit_address','main_menu'];
 if(!review||!Array.isArray(choices)||choices.length!==3||!choices.every((x,i)=>x.choiceId===expected[i]&&hex(x.nonceHash))||new Set(choices.map(x=>x.nonceHash)).size!==3)return null;
 return {...review,confirmNonceHash:choices[0].nonceHash};
}
