/** Stages verified live owner-payment evidence only. Customer collection stays
 * OFF in both compiled and private runtime settings. No payment creates/sends. */
import {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {hash,validHash,revision,millis} from './paymentLinkQuote.js';
import {verifiedPulpOffer} from './paymentLinkCampaignOffer.js';
import {validOwnerVerificationReference,verifyOwnerVerificationCapture,razorpayOwnerVerificationProvider,type LinkExpected,type LinkSignal} from './paymentLinkProvider.js';
import {paymentLinkKeyBindingDigest} from './paymentLinkRuntime.js';
const base='whatsappPaymentLinkRuntime/',singleton='whatsappOwnerPaymentVerifications/one-live-inr-v1',pilotPath='whatsappOwnerVerificationPilot/one-live-inr-v1',receiptPath='whatsappPaymentLinkReadinessReceipts/';
const key=defineSecret('RAZORPAY_KEY_ID'),secret=defineSecret('RAZORPAY_KEY_SECRET'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const safeInt=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,63}$/.test(v);
const scopeId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const nonce=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
type Provider=Pick<ReturnType<typeof razorpayOwnerVerificationProvider>,'link'|'payment'|'order'>;
type Scope={accountId:string;phoneNumberId:string;keyId:string};
async function activeActor(db:Firestore,tx:Transaction,uid:string){const a=await tx.get(db.doc('users/'+uid));if(a.data()?.status!=='active'||!['owner','super_admin'].includes(a.data()?.role))throw new HttpsError('permission-denied','Only an active owner may review payment readiness.');return a;}
async function readReviewedProof(db:Firestore,tx:Transaction,uid:string,s:Scope,now:number){
 const a=await activeActor(db,tx,uid);
 if(!numeric(s.accountId)||!numeric(s.phoneNumberId)||!/^rzp_live_[A-Za-z0-9]{4,80}$/.test(s.keyId)||!safeInt(now))return fail('Live payment configuration needs review.');
 const [pilot,record,products,offer,cfg,proof,reach]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(singleton)),tx.get(db.collection('products').where('sku','==','pulp').limit(2)),tx.get(db.doc(base+'pulpOffer')),tx.get(db.doc(base+'config')),tx.get(db.doc(base+'providerProof')),tx.get(db.doc(base+'reachability'))]);
 if(cfg.exists||proof.exists||reach.exists)return fail('A payment readiness configuration already exists. Review it separately.');
 const p=pilot.data(),r=record.data();
 if(!p||!r||p.schema!==1||p.state!=='pay_sent'||p.actorUid!==uid||p.targetUid!==uid||p.actorRevision!==p.targetRevision||!validHash(p.actorRevision)||!nonce(p.nonce)||p.accountId!==s.accountId||p.phoneNumberId!==s.phoneNumberId||typeof p.recipient!=='string'||!/^91[6-9]\d{9}$/.test(p.recipient)||p.conversationId!==hash(s.phoneNumberId+':'+p.recipient)||!validHash(p.keywordMessageId)||!validHash(p.confirmMessageId)||!wamid(p.confirmWamid)||!validHash(p.payWamidHash)||!safeInt(p.confirmAtMs)||!safeInt(p.keywordAtMs)||p.keywordAtMs>p.confirmAtMs)return fail('Complete the exact signed owner WhatsApp INR 1 payment verification first.');
 if(r.schema!==1||r.kind!=='owner_live_payment_verification'||r.state!=='verified_capture'||r.uid!==uid||r.ownerRevision!==p.actorRevision||r.pilotNonce!==p.nonce||!validOwnerVerificationReference(r.reference)||p.reference!==r.reference||r.receiptId!==r.reference||r.notSale!==true||r.currency!=='INR'||r.amountPaise!==100||r.keyBindingDigest!==hash('owner-inr1-key-v1:'+s.keyId)||!validHash(r.reviewToken))return fail('Verified owner-only live capture is not available for these credentials.');
 const receipt=await tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+r.reference)),d=receipt.data(),e=r.expected as LinkExpected;
 if(!d||d.schema!==1||d.kind!=='owner_live_payment_verification'||d.source!=='verified_razorpay_owner_inr1'||d.reference!==r.reference||d.notSale!==true||d.currency!=='INR'||d.amountPaise!==100||d.linkId!==r.linkId||d.linkId!==e?.linkId||e.reference!==r.reference||e.totalPaise!==100||!safeInt(e.createdAtMs)||!safeInt(e.expiresAtMs)||e.expiresAtMs<=e.createdAtMs||!safeInt(d.capturedAtMs)||d.capturedAtMs<e.createdAtMs-60000||d.capturedAtMs>e.expiresAtMs||d.capturedAtMs>now||!validHash(d.eventDigest)||!/^plink_[A-Za-z0-9]{1,80}$/.test(d.linkId)||!/^pay_[A-Za-z0-9]{1,80}$/.test(d.paymentId)||!/^order_[A-Za-z0-9]{1,80}$/.test(d.gatewayOrderId)||!['upi','card','netbanking','wallet'].includes(d.method))return fail('Immutable owner capture receipt needs review.');
 // The exact signed inbound marker was written only by the signed webhook.
 const messagePath='whatsappConversations/'+p.conversationId+'/messages/';
 const [keyword,confirm]=await Promise.all([tx.get(db.doc(messagePath+p.keywordMessageId)),tx.get(db.doc(messagePath+p.confirmMessageId))]);
 for(const [m,id,at] of [[keyword.data(),p.keywordMessageId,p.keywordAtMs],[confirm.data(),p.confirmMessageId,p.confirmAtMs]] as const){if(!m||m.direction!=='inbound'||m.waId!==p.recipient||m.phoneNumberId!==p.phoneNumberId||m.ownerPaymentPilotEvidenceId!==id||!wamid(m.wamid)||hash(p.phoneNumberId+':'+m.wamid)!==id||millis(m.messageAt)!==at)return fail('Signed owner test context needs review.');}
 if(products.size!==1)return fail('Exact active Pulp Product Master needs review.');
 const product=products.docs[0],reviewed=verifiedPulpOffer(product,offer);
 if(!reviewed||!scopeId(product.id))return fail('Review and save the current Pulp campaign offer before payment readiness.');
 const keyBindingDigest=paymentLinkKeyBindingDigest(s.keyId);
 const token=hash(JSON.stringify(['owner-link-readiness-v1',uid,revision(a),revision(pilot),revision(record),revision(receipt),revision(keyword),revision(confirm),r.reference,d.eventDigest,p.payWamidHash,s.accountId,s.phoneNumberId,keyBindingDigest,product.id,reviewed.productRevision,reviewed.offerRevision]));
 const signal:LinkSignal={linkId:d.linkId,paymentId:d.paymentId,orderId:d.gatewayOrderId,method:d.method,captureAtMs:d.capturedAtMs,eventDigest:d.eventDigest};
 return {token,productId:product.id,productName:product.data().name,offerVersion:reviewed.offerVersion,productRevision:reviewed.productRevision,offerRevision:reviewed.offerRevision,keyBindingDigest,reference:r.reference,acceptedPayNowHash:p.payWamidHash,expected:e,signal};
}
export async function managePaymentLinkReadiness(db:Firestore,uid:string,input:any,s:Scope,p:Provider,clock=Date.now){
 if(!input||typeof input!=='object'||Array.isArray(input)||!['status','review','commit'].includes(input.action)||Object.keys(input).sort().join(',')!==(input.action==='commit'?'action,confirmed,expectedVersion,reviewToken':'action')||input.action==='commit'&&(input.confirmed!==true||input.expectedVersion!==0||!validHash(input.reviewToken)))throw new HttpsError('invalid-argument','Review the exact owner payment proof first.');
 if(input.action==='status')return db.runTransaction(async tx=>{await activeActor(db,tx,uid);const [c,p,r]=await Promise.all([tx.get(db.doc(base+'config')),tx.get(db.doc(base+'providerProof')),tx.get(db.doc(base+'reachability'))]),cfg=c.data(),proof=p.data(),reach=r.data();if(!c.exists&&!p.exists&&!r.exists)return {state:'not_staged',version:0,collectionEnabled:false};if(!cfg||!proof||!reach||cfg.schema!==1||cfg.enabled!==false||cfg.paymentMode!=='razorpay_link'||cfg.version!==1||cfg.reviewedBy!==uid||cfg.accountId!==s.accountId||cfg.phoneNumberId!==s.phoneNumberId||proof.configVersion!==cfg.version||proof.keyBindingDigest!==paymentLinkKeyBindingDigest(s.keyId)||proof.accountId!==cfg.accountId||proof.phoneNumberId!==cfg.phoneNumberId||proof.signedCaptureVerified!==true||!validHash(proof.ownerCaptureEventDigest)||!validHash(proof.acceptedPayNowHash)||reach.configVersion!==cfg.version||reach.keyBindingDigest!==proof.keyBindingDigest||reach.accountId!==cfg.accountId||reach.phoneNumberId!==cfg.phoneNumberId)return {state:'review_required',collectionEnabled:false};const now=clock(),fresh=reach.reachable===true&&safeInt(reach.checkedAtMs)&&reach.checkedAtMs<=now&&now-reach.checkedAtMs<=300000;return {state:'staged_off',version:1,reachabilityFresh:fresh,collectionEnabled:false};},{readOnly:true});
 const replayRef=input.action==='commit'?db.doc(receiptPath+hash(uid+':'+input.reviewToken)):null;
 const review=await db.runTransaction(async tx=>{await activeActor(db,tx,uid);if(replayRef){const seen=(await tx.get(replayRef)).data();if(seen){if(seen.actorUid!==uid||seen.reviewToken!==input.reviewToken||seen.version!==1)return fail('Readiness receipt needs review.');return {replayed:true as const};}}return {replayed:false as const,proof:await readReviewedProof(db,tx,uid,s,clock())};},{readOnly:true});
 if(review.replayed)return {saved:true,replayed:true,version:1,collectionEnabled:false};
 const x=review.proof;
 if(input.action==='review')return {reviewToken:x.token,expectedVersion:0,productName:x.productName,offerVersion:x.offerVersion,ownerAmountPaise:100,prepaidPaise:74900,currency:'INR',signedCaptureVerified:true,providerCheckRequired:true,collectionEnabled:false};
 if(input.reviewToken!==x.token)return fail('Readiness evidence changed. Review again.');
 let verified;
 try{const [l,payment,o]=await Promise.all([p.link(x.signal.linkId),p.payment(x.signal.paymentId),p.order(x.signal.orderId)]);verified=verifyOwnerVerificationCapture(x.expected,x.signal,l,payment,o);}catch{return fail('The live payment connection could not be verified. No readiness was saved.');}
 if(!verified||verified.captureAtMs!==x.signal.captureAtMs)return fail('Live payment proof no longer matches the captured owner verification.');
 const checkedAtMs=clock();
 return db.runTransaction(async tx=>{await activeActor(db,tx,uid);const seen=await tx.get(replayRef!);if(seen.exists){if(seen.get('actorUid')!==uid||seen.get('reviewToken')!==input.reviewToken||seen.get('version')!==1)return fail('Readiness receipt needs review.');return {saved:true,replayed:true,version:1,collectionEnabled:false};}
  const fresh=await readReviewedProof(db,tx,uid,s,clock());if(fresh.token!==x.token||!safeInt(checkedAtMs)||clock()-checkedAtMs>60000)return fail('Readiness evidence changed. Review again.');
  const stamp=FieldValue.serverTimestamp(),scope={schema:1,mode:'live',accountId:s.accountId,phoneNumberId:s.phoneNumberId,configVersion:1,keyBindingDigest:fresh.keyBindingDigest};
  tx.create(db.doc(base+'config'),{schema:1,enabled:false,paymentMode:'razorpay_link',version:1,accountId:s.accountId,phoneNumberId:s.phoneNumberId,productId:fresh.productId,sku:'pulp',reviewedBy:uid,reviewedAt:stamp});
  tx.create(db.doc(base+'providerProof'),{...scope,lineVerified:true,linkEndpointVerified:true,ctaProviderVerified:true,signedCaptureVerified:true,protocolReviewedAtMs:checkedAtMs,ownerVerificationReference:fresh.reference,ownerCaptureEventDigest:fresh.signal.eventDigest,acceptedPayNowHash:fresh.acceptedPayNowHash,reviewToken:fresh.token,createdAt:stamp});
  tx.create(db.doc(base+'reachability'),{...scope,reachable:true,checkedAtMs,createdAt:stamp});
  tx.create(replayRef!,{actorUid:uid,reviewToken:fresh.token,version:1,productId:fresh.productId,offerVersion:fresh.offerVersion,createdAt:stamp});
  return {saved:true,replayed:false,version:1,collectionEnabled:false};
 });
}
export const manageWhatsAppPaymentLinkReadiness=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[key,secret,line]},async req=>{if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in.');const db=getFirestore(),uid=req.auth.uid;await db.runTransaction(tx=>activeActor(db,tx,uid),{readOnly:true});const keyId=key.value();if(!keyId||!secret.value())return fail('Live payment credentials need review.');return managePaymentLinkReadiness(db,uid,req.data,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line.value().trim(),keyId},razorpayOwnerVerificationProvider(keyId,secret.value()));});
