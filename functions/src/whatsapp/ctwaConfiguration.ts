import {WHATSAPP_PAYMENT_LINK_ENABLED} from './paymentLinkRuntimeConfig.js';
import {refreshReleasedPaymentLink,linkRefreshSecrets} from './paymentLinkReachability.js';
import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {paymentLinkCtwaReadiness} from './ctwaPaymentLinkBridge.js';
import {PROPOSED_PREFILL,WELCOME_BODY,BUTTONS,validReviewedOffer,type Product,type ReviewedOffer} from './ctwaPrepaidConversationPlan.js';
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const path='whatsappWorkflowRuntime/adInquiryEvidence';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const numeric=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,31}$/.test(x);
const docId=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
type Readiness={ready:true;product:Product;versionHash:string;offer:ReviewedOffer}|{ready:false;blocker:string};
export type PrepaidReadinessCheck=(tx:Transaction,input:{accountId:string;phoneNumberId:string;productId:string;sku:string;adId:string})=>Promise<Readiness>;
type Actor={uid:string;role:string};
const readVersion=(x:FirebaseFirestore.DocumentData|undefined)=>x===undefined?0:Number.isSafeInteger(x.version)&&x.version>=0?x.version:null;
function requireActor(a:Actor,p:FirebaseFirestore.DocumentData|undefined){if(!a.uid||!['owner','super_admin'].includes(a.role)||p?.status!=='active'||p.role!==a.role)throw new HttpsError('permission-denied','Only an active owner or super administrator can manage prepaid ordering.');}
function proposal(input:any){if(!numeric(input.adId)||!docId(input.productId)||typeof input.sku!=='string'||!input.sku.trim()||input.sku.length>100||input.sku!==input.sku.trim())throw new HttpsError('invalid-argument','Enter the reviewed specific ad ID and exact product SKU.');return {adId:input.adId,productId:input.productId,sku:input.sku};}
async function crmReady(db:Firestore,tx:Transaction){
 const state=(await tx.get(db.doc('whatsappWorkflowRuntime/crmLead'))).data();
 if(state?.enabled!==true||!docId(state.enabledBy)||!uuid(state.draftId)||!Number.isSafeInteger(state.draftRevision)||state.draftRevision<1)return false;
 const [actor,draft]=await Promise.all([tx.get(db.doc('users/'+state.enabledBy)),tx.get(db.doc('whatsappWorkflowDrafts/'+state.draftId))]);
 const p=actor.data();return p?.status==='active'&&['owner','super_admin'].includes(p.role)&&draft.get('status')==='draft'&&draft.get('revision')===state.draftRevision;
}
const publicState=(d:FirebaseFirestore.DocumentData|undefined)=>({...(d?.legacyBusinessRetired===true?{legacyBusinessRetired:true}:{}),paymentMode:'razorpay_link' as const,enabled:d?.paymentMode==='razorpay_link'&&d?.enabled===true&&d?.prepaidEnabled===true,version:readVersion(d),adId:typeof d?.adIds?.[0]==='string'?d.adIds[0]:'',productId:typeof d?.product?.productId==='string'?d.product.productId:'',sku:typeof d?.product?.sku==='string'?d.product.sku:'',...(validReviewedOffer(d?.offer)?{offer:d.offer}:{}),copy:WELCOME_BODY,prefill:PROPOSED_PREFILL,buttons:[BUTTONS.ww_order_now,BUTTONS.ww_product_info,BUTTONS.ww_talk_team],prepaidOnly:true});
export async function manageCtwaConfig(db:Firestore,actor:Actor,input:any,phoneNumberId:string,providerReadiness?:PrepaidReadinessCheck,requirePlannedAd=false){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpsError('invalid-argument','Invalid request.');
 const action=input.action,ref=db.doc(path),profile=db.doc('users/'+actor.uid);
 if(action==='status'){
  if(Object.keys(input).length!==1)throw new HttpsError('invalid-argument','Invalid status request.');
  return db.runTransaction(async tx=>{const [p,d,recent,runs]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(db.collection('whatsappAdOrderOutbox').orderBy('createdAt','desc').limit(20)),tx.get(db.collection('whatsappAdOrderRuns').orderBy('createdAt','desc').limit(20))]);requireActor(actor,p.data());return {...publicState(d.data()),retirementGuardReady:true,readiness:providerReadiness?'review_required':'payment_link_not_ready',recent:recent.docs.map(x=>({state:String(x.get('state')??''),stage:String(x.get('stage')??''),createdAt:x.get('createdAt') instanceof Timestamp?x.get('createdAt').toDate().toISOString():''})),recentRuns:runs.docs.map(x=>({result:String(x.get('result')??''),createdAt:x.get('createdAt') instanceof Timestamp?x.get('createdAt').toDate().toISOString():''}))};},{readOnly:true});
 }
 if(action==='review'){
  if(Object.keys(input).sort().join(',')!=='action,adId,productId,sku')throw new HttpsError('invalid-argument','Review exact ad and product.');
  const choice=proposal(input);
  return db.runTransaction(async tx=>{
   const [p,d]=await Promise.all([tx.get(profile),tx.get(ref)]);requireActor(actor,p.data());if(d.get('legacyBusinessRetired')===true)throw new HttpsError('failed-precondition','Legacy ad ordering was retired. Use Workflow Canvas.');
   if(!numeric(phoneNumberId))throw new HttpsError('failed-precondition','Configured WhatsApp line requires review.');
   const current=readVersion(d.data());if(current===null)throw new HttpsError('failed-precondition','Existing configuration version requires review.');
   const providerResult=d.get('enabled')===true&&d.get('paymentMode')!=='razorpay_link'?{ready:false as const,blocker:'other_payment_mode_active'}:providerReadiness?await providerReadiness(tx,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId,productId:choice.productId,sku:choice.sku,adId:choice.adId}):{ready:false as const,blocker:'payment_link_not_ready'};
   const planned=providerResult.ready&&requirePlannedAd?await tx.get(db.doc('whatsappPaymentLinkRuntime/config')):null;
   const provider=planned&&(planned.get('enabled')!==true||planned.get('reviewedAdId')!==choice.adId||planned.get('activationVersion')!==1)?{ready:false as const,blocker:'ad_activation_review_required'}:providerResult.ready&&!validReviewedOffer(providerResult.offer)?{ready:false as const,blocker:'campaign_offer_unverified'}:providerResult.ready&&!await crmReady(db,tx)?{ready:false as const,blocker:'crm_workflow_not_ready'}:providerResult;
   return {...publicState(d.data()),proposal:choice,ready:provider.ready,blocker:provider.ready?'':provider.blocker,...(provider.ready?{offer:provider.offer,reviewHash:hash(JSON.stringify(['ctwa-link-owner-review-v1',actor.uid,current,WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId,choice,provider.product,provider.offer,provider.versionHash,WELCOME_BODY,PROPOSED_PREFILL]))}:{}),expectedVersion:current};
  },{readOnly:true});
 }
 const enable=action==='enable';
 if(!enable&&action!=='disable')throw new HttpsError('invalid-argument','Choose enable or disable.');
 if(Object.keys(input).sort().join(',')!==(enable?'action,adId,expectedVersion,productId,requestId,reviewHash,sku':'action,expectedVersion,requestId')||!uuid(input.requestId)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)throw new HttpsError('invalid-argument','Invalid exact reviewed configuration request.');
 const choice=enable?proposal(input):null;
 if(enable&&(!providerReadiness||!numeric(phoneNumberId)||typeof input.reviewHash!=='string'||!(/^[a-f0-9]{64}$/).test(input.reviewHash)))throw new HttpsError('failed-precondition','Razorpay payment-link capability has not been verified.');
 const receipt=db.doc('whatsappAdConfigReceipts/'+hash(actor.uid+':'+input.requestId)),fingerprint=hash(JSON.stringify([action,input.expectedVersion,choice,input.reviewHash??'']));
 return db.runTransaction(async tx=>{
  const [p,d,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);requireActor(actor,p.data());
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Request ID already used.');return {...publicState(d.data()),replayed:true,applied:{enabled:prior.get('action')==='enable',version:prior.get('version')}};}
  if(d.get('legacyBusinessRetired')===true)throw new HttpsError('failed-precondition','Legacy ad ordering was retired. Use Workflow Canvas.');
  const current=readVersion(d.data());if(d.get('enabled')===true&&d.get('paymentMode')!=='razorpay_link')throw new HttpsError('failed-precondition','A different payment mode is active. Review it separately.');if(current===null||current!==input.expectedVersion)throw new HttpsError('aborted','Configuration changed. Review again.');
  if(current>=Number.MAX_SAFE_INTEGER-1)throw new HttpsError('failed-precondition','Version requires review.');
  const stamp=FieldValue.serverTimestamp(),nextVersion=current+1;
  if(enable){
   if(requirePlannedAd){const p=await tx.get(db.doc('whatsappPaymentLinkRuntime/config'));if(p.get('enabled')!==true||p.get('reviewedAdId')!==choice!.adId||p.get('activationVersion')!==1)throw new HttpsError('failed-precondition','Exact ad activation review required.');}
   if(!await crmReady(db,tx))throw new HttpsError('failed-precondition','Existing CRM workflow requires review.');
   const provider=await providerReadiness!(tx,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId,productId:choice!.productId,sku:choice!.sku,adId:choice!.adId});
   if(!provider.ready||!validReviewedOffer(provider.offer)||provider.product.productId!==choice!.productId||provider.product.sku!==choice!.sku||provider.product.quantity!==1||typeof provider.versionHash!=='string'||!(/^[a-f0-9]{64}$/).test(provider.versionHash))throw new HttpsError('failed-precondition','Razorpay payment-link readiness and current product require review.');
   const expected=hash(JSON.stringify(['ctwa-link-owner-review-v1',actor.uid,current,WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId,choice,provider.product,provider.offer,provider.versionHash,WELCOME_BODY,PROPOSED_PREFILL]));
   if(expected!==input.reviewHash)throw new HttpsError('aborted','Reviewed configuration changed. Review again.');
   tx.set(ref,{paymentMode:'razorpay_link',enabled:true,prepaidEnabled:true,prepaidProviderReady:true,quoteRuntimeReviewed:true,dispatchReviewed:true,copyReviewed:true,productVerified:true,version:nextVersion,accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId,adIds:[choice!.adId],exactPrefill:PROPOSED_PREFILL,product:provider.product,offer:provider.offer,providerBindingHash:provider.versionHash,enabledBy:actor.uid,enabledAt:stamp,updatedAt:stamp});
  }else{
   tx.set(ref,{paymentMode:'razorpay_link',enabled:false,prepaidEnabled:false,prepaidProviderReady:false,quoteRuntimeReviewed:false,dispatchReviewed:false,version:nextVersion,disabledBy:actor.uid,disabledAt:stamp,updatedAt:stamp},{merge:true});
  }
  tx.create(receipt,{fingerprint,action,version:nextVersion,actorUid:actor.uid,createdAt:stamp});
  tx.create(db.doc('whatsappAdConfigAudit/'+receipt.id),{action,version:nextVersion,actorUid:actor.uid,adId:choice?.adId??'',productId:choice?.productId??'',reviewHash:enable?input.reviewHash:'',createdAt:stamp});
  return {enabled:enable,version:nextVersion,replayed:false};
 });
}
export const manageWhatsAppCtwaOrdering=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[phone,...linkRefreshSecrets]},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore();
 if(['owner','super_admin'].includes(String(request.auth?.token.role??''))&&['review','enable'].includes(request.data?.action)&&Object.keys(request.data).sort().join(',')===(request.data.action==='review'?'action,adId,productId,sku':'action,adId,expectedVersion,productId,requestId,reviewHash,sku')&&numeric(request.data.adId)&&request.data.sku==='pulp'&&typeof request.data?.productId==='string'&&await refreshReleasedPaymentLink(db,{kind:'owner',uid,role:String(request.auth?.token.role??''),productId:request.data.productId,adId:request.data.adId},phone.value().trim())==='retry')throw new HttpsError('unavailable','Scoped payment connection is refreshing. Retry.');
 return manageCtwaConfig(db,{uid,role:String(request.auth?.token.role??'')},request.data,phone.value(),(tx,input)=>paymentLinkCtwaReadiness(db,tx,input),WHATSAPP_PAYMENT_LINK_ENABLED);
});
