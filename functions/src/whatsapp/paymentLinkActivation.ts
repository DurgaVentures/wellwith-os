/** Separate protected activation. Never creates a link, customer order or send.
 * Compile release is armed; private config and CTWA enrollment remain OFF until explicit review.
 * Private payment configuration and the CTWA enrollment gate are distinct. */
import {randomBytes} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {WHATSAPP_PAYMENT_LINK_ENABLED,WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED} from './paymentLinkRuntimeConfig.js';
import {verifiedPulpOffer} from './paymentLinkCampaignOffer.js';
import {hash,revision,validHash} from './paymentLinkQuote.js';
import {validOwnerVerificationReference,razorpayPaymentLinkProvider} from './paymentLinkProvider.js';
const base='whatsappPaymentLinkRuntime/',key=defineSecret('RAZORPAY_KEY_ID'),secret=defineSecret('RAZORPAY_KEY_SECRET'),phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const fail=(s:string):never=>{throw new HttpsError('failed-precondition',s);},numeric=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,31}$/.test(x),active=(x:any)=>x?.status==='active'&&['owner','super_admin'].includes(x.role);
type Scope={accountId:string;line:string;keyId:string};
async function inspect(db:Firestore,tx:Transaction,uid:string,role:string,adId:string,s:Scope){
 const [actor,cfg,proof,products,offer,crm,ctwa]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc(base+'config')),tx.get(db.doc(base+'providerProof')),tx.get(db.collection('products').where('sku','==','pulp').limit(2)),tx.get(db.doc(base+'pulpOffer')),tx.get(db.doc('whatsappWorkflowRuntime/crmLead')),tx.get(db.doc('whatsappWorkflowRuntime/adInquiryEvidence'))]);
 const a=actor.data(),c=cfg.data(),p=proof.data(),g=crm.data();if(!active(a)||a?.role!==role)throw new HttpsError('permission-denied','Only an active owner may review activation.');
 if(!numeric(adId)||!numeric(s.accountId)||!numeric(s.line)||!/^rzp_live_[A-Za-z0-9]{4,80}$/.test(s.keyId))return fail('Exact actual ad ID and business line required.');
 if(!c||c.schema!==1||c.enabled!==false||c.paymentMode!=='razorpay_link'||c.version!==1||c.reviewedBy!==uid||c.accountId!==s.accountId||c.phoneNumberId!==s.line||c.activationVersion!==undefined||ctwa.data()?.enabled===true)return fail('Existing OFF payment configuration requires review.');
 if(!p||p.schema!==1||p.mode!=='live'||p.configVersion!==c.version||p.accountId!==c.accountId||p.phoneNumberId!==c.phoneNumberId||p.keyBindingDigest!==hash('wa-link-key-binding-v1:'+s.keyId)||p.lineVerified!==true||p.linkEndpointVerified!==true||p.ctaProviderVerified!==true||p.signedCaptureVerified!==true||!validOwnerVerificationReference(p.ownerVerificationReference)||!validHash(p.ownerCaptureEventDigest)||!validHash(p.acceptedPayNowHash))return fail('Verified owner payment proof requires review.');
 const [receipt,pilot,single]=await Promise.all([tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+p.ownerVerificationReference)),tx.get(db.doc('whatsappOwnerVerificationPilot/one-live-inr-v1')),tx.get(db.doc('whatsappOwnerPaymentVerifications/one-live-inr-v1'))]),r=receipt.data(),x=pilot.data(),v=single.data();
 if(!r||r.source!=='verified_razorpay_owner_inr1'||r.reference!==p.ownerVerificationReference||r.eventDigest!==p.ownerCaptureEventDigest||r.notSale!==true||r.amountPaise!==100||r.currency!=='INR'||x?.state!=='pay_sent'||x.actorUid!==uid||x.targetUid!==uid||x.reference!==r.reference||x.payWamidHash!==p.acceptedPayNowHash||x.accountId!==s.accountId||x.phoneNumberId!==s.line||v?.state!=='verified_capture'||v.uid!==uid||v.reference!==r.reference||v.pilotNonce!==x.nonce||v.keyBindingDigest!==hash('owner-inr1-key-v1:'+s.keyId))return fail('Immutable signed owner proof requires review.');
 const product=products.docs[0],review=product&&verifiedPulpOffer(product,offer);if(!review||products.size!==1||product.id!==c.productId)return fail('Current reviewed Pulp offer changed.');
 if(!g||g.enabled!==true||typeof g.enabledBy!=='string'||typeof g.draftId!=='string'||!g.enabledBy||g.enabledBy.includes('/')||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(g.draftId)||!Number.isSafeInteger(g.draftRevision)||g.draftRevision<1)return fail('Existing reviewed CRM workflow required.');
 const [crmActor,draft]=await Promise.all([tx.get(db.doc('users/'+g.enabledBy)),tx.get(db.doc('whatsappWorkflowDrafts/'+g.draftId))]);if(!active(crmActor.data())||draft.get('status')!=='draft'||draft.get('revision')!==g.draftRevision)return fail('Existing reviewed CRM workflow required.');
 const token=hash(JSON.stringify(['link-activation-v1',uid,role,adId,revision(actor),revision(cfg),revision(proof),revision(receipt),revision(pilot),revision(single),revision(crm),revision(crmActor),revision(draft),revision(ctwa),review.productRevision,review.offerRevision,s.accountId,s.line,p.keyBindingDigest]));
 return {token,c,p,productId:product.id};
}
export async function managePaymentLinkActivation(db:Firestore,uid:string,role:string,input:any,s:Scope,probe:(reference:string)=>Promise<unknown>,clock=Date.now){
 if(!input||!['review','commit'].includes(input.action)||!numeric(input.adId)||Object.keys(input).sort().join(',')!==(input.action==='review'?'action,adId':'action,adId,confirmed,expectedActivationVersion,reviewToken')||input.action==='commit'&&(input.confirmed!==true||input.expectedActivationVersion!==0||!validHash(input.reviewToken)))throw new HttpsError('invalid-argument','Exact actual ad ID and reviewed activation required.');
 const ref=input.action==='commit'?db.doc('whatsappPaymentLinkActivationReceipts/'+hash(uid+':'+input.reviewToken)):null;
 const state=await db.runTransaction(async tx=>{const a=(await tx.get(db.doc('users/'+uid))).data();if(!active(a)||a?.role!==role)throw new HttpsError('permission-denied','Only an active owner may review activation.');if(ref){const prior=(await tx.get(ref)).data();if(prior){if(prior.actorUid!==uid||prior.adId!==input.adId||prior.reviewToken!==input.reviewToken||prior.activationVersion!==1)return fail('Activation receipt requires review.');return {replayed:true as const};}}return {replayed:false as const,proof:await inspect(db,tx,uid,role,input.adId,s)};},{readOnly:true});
 if(state.replayed)return {saved:true,replayed:true,activationVersion:1,ctwaEnrollmentChanged:false};
 const x=state.proof;if(input.action==='review')return {reviewToken:x.token,adId:input.adId,expectedActivationVersion:0,prepaidPaise:74900,currency:'INR',ctwaEnrollmentChanged:false};
 if(input.reviewToken!==x.token)return fail('Reviewed activation changed.');
 let okay=false;try{const r=await probe('wwl_'+randomBytes(15).toString('hex')) as any;okay=Array.isArray(r?.payment_links)&&r.payment_links.length===0;}catch{/* no raw provider data */}if(!okay)return fail('Live payment connection unavailable.');
 const checked=clock();return db.runTransaction(async tx=>{const a=(await tx.get(db.doc('users/'+uid))).data();if(!active(a)||a?.role!==role)throw new HttpsError('permission-denied','Only an active owner may review activation.');const old=(await tx.get(ref!)).data();if(old){if(old.actorUid!==uid||old.adId!==input.adId||old.reviewToken!==input.reviewToken)return fail('Activation receipt requires review.');return {saved:true,replayed:true,activationVersion:1,ctwaEnrollmentChanged:false};}
  const fresh=await inspect(db,tx,uid,role,input.adId,s);if(fresh.token!==x.token||!Number.isSafeInteger(checked)||clock()-checked>60000)return fail('Reviewed activation changed.');
  const stamp=FieldValue.serverTimestamp();tx.update(db.doc(base+'config'),{enabled:true,reviewedAdId:input.adId,activationVersion:1,activatedBy:uid,activatedAt:stamp});
  tx.set(db.doc(base+'reachability'),{schema:1,mode:'live',accountId:s.accountId,phoneNumberId:s.line,configVersion:fresh.c.version,keyBindingDigest:fresh.p.keyBindingDigest,reachable:true,checkedAtMs:checked,updatedAt:stamp});
  tx.create(ref!,{actorUid:uid,adId:input.adId,reviewToken:x.token,activationVersion:1,createdAt:stamp});return {saved:true,replayed:false,activationVersion:1,ctwaEnrollmentChanged:false};
 });
}
export const manageWhatsAppPaymentLinkActivation=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[key,secret,phone]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in.');
 const uid=req.auth.uid,role=String(req.auth.token.role??''),db=getFirestore(),input=req.data;
 const verifyActor=async()=>{const a=(await db.doc('users/'+uid).get()).data();if(!active(a)||a?.role!==role)throw new HttpsError('permission-denied','Only an active owner may review activation.');};
 await verifyActor();
 const releaseEnabled=WHATSAPP_PAYMENT_LINK_ENABLED&&WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED;
 if(input?.action==='status'){
  if(Object.keys(input).join(',')!=='action')throw new HttpsError('invalid-argument','Exact activation status request required.');
  return db.runTransaction(async tx=>{const [a,c]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc(base+'config'))]);if(!active(a.data())||a.data()?.role!==role)throw new HttpsError('permission-denied','Only an active owner may review activation.');const x=c.data();const exact=x?.schema===1&&x.reviewedBy===uid&&x.accountId===WHATSAPP_BUSINESS_ACCOUNT_ID&&x.phoneNumberId===phone.value().trim()&&x.paymentMode==='razorpay_link'&&x.version===1;return {state:!c.exists?'not_staged':!exact?'review_required':x.enabled===false?'off':x.enabled===true&&x.activationVersion===1&&numeric(x.reviewedAdId)?'enabled':'review_required',createSendReleaseEnabled:releaseEnabled,captureReconciliationEnabled:WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED,...(exact&&x.enabled===true&&numeric(x.reviewedAdId)?{reviewedAdId:x.reviewedAdId}:{}),ctwaEnrollmentChanged:false};},{readOnly:true});
 }
 if(!WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED)return fail('Protected capture reconciliation release is OFF.');
 if(input?.action==='commit'&&!releaseEnabled)return fail('Protected customer create/send release is OFF. No activation was saved.');
 const k=key.value(),s=secret.value();if(!k||!s)return fail('Live payment credentials need review.');
 const result=await managePaymentLinkActivation(db,uid,role,input,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,line:phone.value().trim(),keyId:k},reference=>razorpayPaymentLinkProvider(k,s).recover(reference));
 return {...result,createSendReleaseEnabled:releaseEnabled,captureReconciliationEnabled:WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED};
});
