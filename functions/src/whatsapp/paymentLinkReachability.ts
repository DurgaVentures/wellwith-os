/** Bounded on-demand GET probe. No scheduled polling, payment creation or send.
 * Current collection release remains OFF. Immutable owner proof is never rewritten. */
import {randomBytes} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {WHATSAPP_PAYMENT_LINK_ENABLED,validatePaymentLinkGate} from './paymentLinkRuntimeConfig.js';
import {verifiedPulpOffer} from './paymentLinkCampaignOffer.js';
import {hash,validHash,revision,millis} from './paymentLinkQuote.js';
import {razorpayPaymentLinkProvider} from './paymentLinkProvider.js';
const key=defineSecret('RAZORPAY_KEY_ID'),secret=defineSecret('RAZORPAY_KEY_SECRET');
export const linkRefreshSecrets=[key,secret];
const base='whatsappPaymentLinkRuntime/',path='whatsappWorkflowRuntime/adInquiryEvidence';
type Scope={kind:'owner';uid:string;role:string;productId:string;adId:string}|{kind:'inbound';conversationId:string;messageId:string}|{kind:'reply';replyHash:string}|{kind:'confirmation';digest:string};
type Result='fresh'|'refreshed'|'retry'|'ignored';
const owner=(x:any)=>x?.status==='active'&&['owner','super_admin'].includes(x.role);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const keyDigest=(k:string)=>hash('wa-link-key-binding-v1:'+k);
async function inspect(db:Firestore,tx:Transaction,scope:Scope,line:string,k:string,now:number){
 const [cfg,proof,reach,g,products,offer,lease]=await Promise.all([tx.get(db.doc(base+'config')),tx.get(db.doc(base+'providerProof')),tx.get(db.doc(base+'reachability')),tx.get(db.doc(path)),tx.get(db.collection('products').where('sku','==','pulp').limit(2)),tx.get(db.doc(base+'pulpOffer')),tx.get(db.doc(base+'reachabilityLease'))]);
 const c=cfg.data(),p=proof.data(),state=g.data(),product=products.docs[0],review=product&&verifiedPulpOffer(product,offer);
 if(!c||!p||!review||products.size!==1||c.productId!==product.id||!/^\d{1,32}$/.test(String(c.reviewedAdId??''))||c.activationVersion!==1||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.phoneNumberId!==line||!/^rzp_live_[A-Za-z0-9]{4,80}$/.test(k)||p.keyBindingDigest!==keyDigest(k)||!validHash(p.ownerCaptureEventDigest)||!validHash(p.acceptedPayNowHash))return null;
 const gate=validatePaymentLinkGate({accountId:c.accountId,phoneNumberId:line,productId:product.id,sku:'pulp',adId:c.reviewedAdId},now,c,p,product.data(),review.productRevision,review.offerRevision,review.offerVersion,reach.data());
 if(!gate.ready&&gate.blocker!=='provider_reachability_stale')return null;
 let actorUid:string,sourceRevision:string;
 if(scope.kind==='owner'){if(!id(scope.uid)||scope.productId!==product.id||scope.adId!==c.reviewedAdId)return null;actorUid=scope.uid;sourceRevision='owner';}
 else{
  if(!state||state.enabled!==true||state.prepaidEnabled!==true||state.paymentMode!=='razorpay_link'||state.prepaidProviderReady!==true||state.quoteRuntimeReviewed!==true||state.dispatchReviewed!==true||state.phoneNumberId!==line||state.accountId!==c.accountId||state.product?.productId!==product.id||state.product?.sku!=='pulp'||!Array.isArray(state.adIds)||state.adIds.length!==1||state.adIds[0]!==c.reviewedAdId||!validHash(state.providerBindingHash)||!id(state.enabledBy))return null;
  const binding=hash(JSON.stringify(['wa-link-gate-v2',c.version,c.activationVersion,c.reviewedAdId,p.keyBindingDigest,review.productRevision,review.offerRevision]));if(state.providerBindingHash!==binding)return null;
  actorUid=state.enabledBy;
  let conversationId:string,messageId:string,expectedRevision:string;
  if(scope.kind==='inbound'){conversationId=scope.conversationId;messageId=scope.messageId;expectedRevision='inbound';}
  else if(scope.kind==='reply'){if(!validHash(scope.replyHash))return null;const item=await tx.get(db.doc('whatsappAdOrderOutbox/'+scope.replyHash)),q=item.data();if(!q||q.state!=='queued'||q.gateVersion!==state.version||q.replyHash!==scope.replyHash)return null;conversationId=q.conversationId;messageId=q.messageId;expectedRevision=revision(item);}
  else {if(!validHash(scope.digest))return null;const item=await tx.get(db.doc('whatsappPaymentLinkConfirmations/'+scope.digest)),q=item.data();if(!q||q.source!=='signed-whatsapp-webhook'||q.paymentMode!=='razorpay_link'||q.gateVersion!==state.version||q.providerBindingHash!==binding)return null;conversationId=q.conversationId;messageId=q.messageId;expectedRevision=revision(item);}
  if(!validHash(conversationId)||!validHash(messageId))return null;
  const conv=db.doc('whatsappConversations/'+conversationId);const [e,m,v,stop,istop]=await Promise.all([tx.get(db.doc('whatsappAdInboundEvidence/'+messageId)),tx.get(conv.collection('messages').doc(messageId)),tx.get(conv),tx.get(db.doc('whatsappAdStops/'+conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+conversationId))]);
  const ev=e.data(),msg=m.data(),cv=v.data(),at=millis(msg?.messageAt);
  if(stop.exists||istop.exists||!ev||!msg||!cv||ev.kind==='stop'||ev.source!=='signed_whatsapp_webhook'||ev.gateVersion!==state.version||ev.providerBindingHash!==binding||ev.accountId!==c.accountId||ev.phoneNumberId!==line||ev.conversationId!==conversationId||ev.messageId!==messageId||msg.adInquiryEvidenceId!==messageId||msg.direction!=='inbound'||msg.phoneNumberId!==line||typeof msg.waId!=='string'||msg.waId!==cv.waId||ev.waIdHash!==hash(msg.waId)||cv.ctwaLatestInboundId!==messageId||at===null||at!==ev.eventAtMs||at>now||now-at>=86400000)return null;
  sourceRevision=hash(JSON.stringify([revision(g),revision(e),revision(m),revision(v),expectedRevision]));
 }
 const a=await tx.get(db.doc('users/'+actorUid));if(!owner(a.data())||scope.kind==='owner'&&a.data()?.role!==scope.role)return null;
 return {scopeHash:hash(JSON.stringify([revision(cfg),revision(proof),review.productRevision,review.offerRevision,revision(a),sourceRevision,scope])),fresh:gate.ready&&typeof reach.data()?.checkedAtMs==='number'&&now-reach.data()!.checkedAtMs<=240000,version:c.version,keyBindingDigest:p.keyBindingDigest,accountId:c.accountId,line,lease};
}
/** Core injected GET only, not registered. Caller checks release gate. */
export async function refreshPaymentLinkReachability(db:Firestore,scope:Scope,line:string,k:string,probe:(reference:string)=>Promise<unknown>,clock=Date.now):Promise<Result>{
 const nonce=randomBytes(16).toString('hex');
 const reserved=await db.runTransaction(async tx=>{const now=clock(),x=await inspect(db,tx,scope,line,k,now);if(!x)return {result:'ignored' as const};if(x.fresh)return {result:'fresh' as const};const l=x.lease.data();if(l&&l.version===x.version&&l?.keyBindingDigest===x.keyBindingDigest&&typeof l.untilMs==='number'&&l.untilMs>now)return {result:'retry' as const};tx.set(x.lease.ref,{version:x.version,keyBindingDigest:x.keyBindingDigest,nonce,untilMs:now+20000,createdAt:FieldValue.serverTimestamp()});return {result:'probe' as const,x};});
 if(reserved.result!=='probe')return reserved.result;
 let okay=false;try{const value=await probe('wwl_'+randomBytes(15).toString('hex')) as any;okay=Array.isArray(value?.payment_links)&&value.payment_links.length===0;}catch{/* no raw provider data */}
 const now=clock();return db.runTransaction(async tx=>{const x=await inspect(db,tx,scope,line,k,now),l=x?.lease.data();if(!x||x.scopeHash!==reserved.x.scopeHash||!l||l.nonce!==nonce||l.untilMs<now)return 'retry';if(x.fresh)return 'fresh';if(!okay){tx.update(x.lease.ref,{untilMs:now+30000});return 'retry';}tx.set(db.doc(base+'reachability'),{schema:1,mode:'live',accountId:x.accountId,phoneNumberId:line,configVersion:x.version,keyBindingDigest:x.keyBindingDigest,reachable:true,checkedAtMs:now,updatedAt:FieldValue.serverTimestamp()});tx.delete(x.lease.ref);return 'refreshed';});
}
export async function refreshReleasedPaymentLink(db:Firestore,scope:Scope,line:string):Promise<Result>{
 if(!WHATSAPP_PAYMENT_LINK_ENABLED)return 'ignored';
 const k=key.value(),s=secret.value();if(!k||!s)return 'ignored';return refreshPaymentLinkReachability(db,scope,line,k,razorpayPaymentLinkProvider(k,s).recover);
}
