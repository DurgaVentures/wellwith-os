import {readNewYearSampleDeliveryState} from './newYearSampleDeliveryProof.js';
import {customerCrmSegment} from '../customerLists/customerCrmSegment.js';
/** Customer Master New Year adapter. Uses the existing strict MM provider,
 * bounded image/line lease and shared durable attempt worker. Release OFF. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readCustomerMasterOfferAudienceCore,readFirstContactProof,verifyCustomerMasterContactProof,type CustomerOfferCohort} from './customerMasterOfferAudience.js';
import {readCurrentNewYearOfferForBroadcast} from '../customerStore/newYearStoreOffer.js';
import {exactNewYearCustomerOfferShape,readApprovedMarketingDescriptor} from './reusableBroadcastProvider.js';
import type {ApprovedTemplateDescriptor} from './approvedBroadcastTemplateDescriptor.js';
import {readBroadcastImage,broadcastImageDigest,imageRecordStillMatches,readBroadcastImageObject,type ImageObjectReader} from './exhibitionBroadcastImage.js';
import {NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED,sendCustomerMasterMarketingMessageCore} from './newYearMarketingProvider.js';
import {readMarketingMessagesOnboarding,MARKETING_MESSAGES_TRANSPORT} from './marketingMessagesTransport.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {digestBroadcastRecipients,newYearBroadcastAttemptSeal,canApproveCampaign,validBroadcastSendWindow,BROADCAST_PREVIEW_TTL_MS,BROADCAST_SEND_TTL_MS,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {currentOfferMatches,runPreparedNewYearImageBatch,type NewYearImageQueueHead,type NewYearQueueReview} from './newYearExhibitionQueue.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {grantKey,reusableGrantValid,type Grant,type GrantReceipt,type ListIdentity} from './reusableBroadcastModel.js';
import {newYearOfferRecipientKeys} from './newYearOfferRecipientLock.js';
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex'),digest=(v:unknown)=>rawHash(JSON.stringify(v));
const rev=(d:DocumentSnapshot)=>d.updateTime?rawHash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const phone=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const fail=(s:string):never=>{throw new HttpsError('failed-precondition',s);};
export type CustomerMasterQueueInput={audience:'customers_all';mode:'all';cohort?:CustomerOfferCohort;requestId:string;templateId:string;imageId:string;imageDigest:string};
type Head=NewYearImageQueueHead&{newYearInput:CustomerMasterQueueInput};
function exactInput(i:CustomerMasterQueueInput,p:ApprovedTemplateDescriptor,line:string){return i?.audience==='customers_all'&&i.mode==='all'&&(i.cohort===undefined||i.cohort==='verified'||i.cohort==='first_contact')&&id(i.requestId)&&id(i.imageId)&&hex(i.imageDigest)&&i.templateId===p.id&&exactNewYearCustomerOfferShape(p)&&/^\d{1,64}$/.test(line);}
async function prepare(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,i:CustomerMasterQueueInput,p:ApprovedTemplateDescriptor,reader:ImageObjectReader,now=Date.now(),offerNow=now,audience?:Awaited<ReturnType<typeof readCustomerMasterOfferAudienceCore>>){
 if(!exactInput(i,p,line))return null;const promo=await readCurrentNewYearOfferForBroadcast(db,tx,offerNow);if(!promo||promo.offer.schema!==2||promo.offer.quantityPolicy!=='multi_v2'||promo.offer.maxQuantity!==50||promo.offer.pricePaise!==70000||promo.offer.includeOneFreeNewYearGift!==true)return null;
 const source=await readBroadcastImage(db,i.imageId,reader);if(broadcastImageDigest(source.binding)!==i.imageDigest||!imageRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+source.binding.id)),source.binding))return null;
 const a=audience??await readCustomerMasterOfferAudienceCore(db,tx,uid,claim,line,i.requestId,offerNow,i.cohort??'verified');if(a.rows.length<1||a.rows.length>400)return null;
 const cid=rawHash(uid+':'+i.requestId),rows=a.rows.map<RecipientRecord>(r=>({customerId:r.identity.customerId,mobile:r.identity.mobile,eventId:'',eventRevision:'',eventLabel:'',evidenceDigest:[r.grantDigest],recipientHash:r.recipientHash,recipientId:rawHash(cid+':'+r.recipientHash),state:'queued',customerOfferBinding:{kind:'customer_marketing_v2',customerRevision:r.identity.customerRevision,channel:r.identity.channel,grantDigest:r.grantDigest,receiptId:r.receiptId,suppressionDigest:r.suppressionDigest,contactProof:r.proof}})).sort((a,b)=>a.recipientId.localeCompare(b.recipientId));
 if(new Set(rows.map(r=>r.recipientHash)).size!==rows.length||new Set(rows.map(r=>r.customerId)).size!==rows.length)return null;
 const manifestDigest=digest(['customer-master-new-year-mm-v2',a.digest,p.digest,promo.offer.digest,i.imageDigest,MARKETING_MESSAGES_TRANSPORT]),rosterDigest=digestBroadcastRecipients(rows);
 const campaign:Head={id:cid,createdBy:uid,templateId:p.id,templateName:p.name,language:p.language,templateDigest:p.digest,templateDigestVersion:2,manifestDigest,rosterDigest,accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line,createdAt:now,expiresAt:now+BROADCAST_PREVIEW_TTL_MS,count:rows.length,state:'staging',audienceKind:'customer_marketing_v2',transport:MARKETING_MESSAGES_TRANSPORT,newYearMode:'all',newYearOffer:{offerId:'new_year_2027',offerVersion:2,offerDigest:promo.offer.digest,priorOfferDigest:promo.offer.priorOfferDigest,productId:promo.offer.productId,productRevision:promo.offer.productRevision,endsAtMs:promo.offer.endsAtMs,quantityPolicy:'multi_v2',maxQuantity:50,pricePaise:70000,includeOneFreeNewYearGift:true},imageBinding:source.binding,newYearInput:{audience:i.audience,mode:'all',...(i.cohort==='first_contact'?{cohort:i.cohort}:{}),requestId:i.requestId,templateId:i.templateId,imageId:i.imageId,imageDigest:i.imageDigest}};
 return {campaign,rows,digest:digest(['customer-master-new-year-confirm-v2',cid,rosterDigest,manifestDigest,p.digest]),descriptor:p};
}
const match=(x:NonNullable<Awaited<ReturnType<typeof prepare>>>,r:NewYearQueueReview)=>r?.confirmed===true&&r.count===x.campaign.count&&r.digest===x.digest&&r.templateDigest===x.campaign.templateDigest&&r.offerDigest===x.campaign.newYearOffer?.offerDigest;
const publicReview=(x:NonNullable<Awaited<ReturnType<typeof prepare>>>)=>({state:'customer_master_campaign_review' as const,id:x.campaign.id,count:x.campaign.count,digest:x.digest,templateDigest:x.campaign.templateDigest,offerDigest:x.campaign.newYearOffer!.offerDigest,sendEnabled:false as const});
export async function reviewCustomerMasterCompleteCore(db:Firestore,uid:string,claim:string,line:string,i:CustomerMasterQueueInput,p:ApprovedTemplateDescriptor,reader:ImageObjectReader=readBroadcastImageObject,offerClock:()=>number=Date.now){
 const result=await db.runTransaction(async tx=>{const a=await readCustomerMasterOfferAudienceCore(db,tx,uid,claim,line,i.requestId,offerClock(),i.cohort??'verified');let x:Awaited<ReturnType<typeof prepare>>=null;
  if(a.rows.length>0&&a.rows.length<=400)try{x=await prepare(db,tx,uid,claim,line,i,p,reader,Date.now(),offerClock(),a);}catch(e){if(!(e instanceof HttpsError)||e.code!=='failed-precondition')throw e;}
  const sampleDelivery=a.summary.offerDigest?await readNewYearSampleDeliveryState(db,tx,line,a.summary.offerDigest):'held';return {...a.summary,sampleDelivery,...(a.rows.length>400?{queueHoldReason:'exact_cohort_partition_required'}:{}),...(x?{queueReview:publicReview(x),imageReady:true}:{}),descriptor:p};
 },{readOnly:true});if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');return result;
}
export async function stageCustomerMasterQueueCore(db:Firestore,uid:string,claim:string,line:string,i:CustomerMasterQueueInput,p:ApprovedTemplateDescriptor,review:NewYearQueueReview,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',sendEnabled:false};if(!exactInput(i,p,line)||!hex(review?.digest)||review.confirmed!==true)fail('Exact current campaign review required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+rawHash(uid+':'+i.requestId));
 return db.runTransaction(async tx=>{const [actor,old]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(await readNewYearSampleDeliveryState(db,tx,line,review.offerDigest)!=='verified')return fail('The one sample is awaiting signed delivery. Bulk remains held.');
  if(old.exists){if(old.get('createdBy')!==uid||old.get('audienceKind')!=='customer_marketing_v2'||old.get('reviewDigest')!==review.digest||old.get('count')!==review.count||old.get('templateDigest')!==review.templateDigest||old.get('newYearOffer.offerDigest')!==review.offerDigest)fail('Request already used.');return {state:old.get('state'),id:ref.id,count:review.count,duplicate:true};}
  const x=await prepare(db,tx,uid,claim,line,i,p,reader,Date.now(),offerClock());if(!x||!match(x,review))return fail('Campaign review changed.');
  tx.create(ref,{...x.campaign,state:'review',reviewDigest:x.digest,templatePresentation:x.descriptor,sealedAt:FieldValue.serverTimestamp()});for(const r of x.rows)tx.create(ref.collection('recipients').doc(r.recipientId),r);return {state:'review',id:ref.id,count:x.rows.length,duplicate:false};});
}
export async function approveCustomerMasterQueueCore(db:Firestore,uid:string,claim:string,line:string,campaignId:string,p:ApprovedTemplateDescriptor,review:NewYearQueueReview,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',sendEnabled:false};if(!hex(campaignId)||!hex(review?.digest)||review.confirmed!==true)fail('Exact review required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+campaignId);
 return db.runTransaction(async tx=>{const [actor,h,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(401))]);const c=h.data() as Head;
  if(!owner(actor.data(),claim)||c?.audienceKind!=='customer_marketing_v2'||c.transport!==MARKETING_MESSAGES_TRANSPORT||c.newYearMode!=='all'||c.newYearInput?.mode!=='all'||c.createdBy!==uid||c.phoneNumberId!==line||h.get('reviewDigest')!==review.digest||c.count!==review.count||c.templateDigest!==review.templateDigest||c.newYearOffer?.offerDigest!==review.offerDigest)throw new HttpsError('permission-denied','Exact campaign required.');
  if(await readNewYearSampleDeliveryState(db,tx,line,review.offerDigest)!=='verified')return fail('The one sample is awaiting signed delivery. Bulk remains held.');
  if(c.state==='approved')return {state:'approved',id:campaignId,duplicate:true};const x=await prepare(db,tx,uid,claim,line,c.newYearInput,p,reader,Date.now(),offerClock()),now=Date.now();
  if(!x||!match(x,review)||!canApproveCampaign(c,rows.docs.map(d=>d.data() as RecipientRecord),x.campaign,uid,now,true))fail('Campaign review changed or expired.');
  tx.update(ref,{state:'approved',approvedBy:uid,approvedAt:FieldValue.serverTimestamp(),approvedAtMs:now,sendUntil:now+BROADCAST_SEND_TTL_MS});return {state:'approved',id:campaignId,duplicate:false};});
}
async function verifyRecipient(db:Firestore,tx:Transaction,c:Head,r:RecipientRecord,claim:string,leaseToken:string,p:ApprovedTemplateDescriptor,offerClock:()=>number){
 const b=r.customerOfferBinding;if(!b||b.kind!=='customer_marketing_v2'||r.listBinding||r.newYearBinding||r.eventId||r.eventRevision||r.eventLabel||c.audienceKind!=='customer_marketing_v2'||c.newYearMode!=='all'||c.newYearInput?.mode!=='all'||c.transport!==MARKETING_MESSAGES_TRANSPORT||!validBroadcastSendWindow(c,Date.now())||!exactNewYearCustomerOfferShape(p)||c.templateId!==p.id||c.templateDigest!==p.digest||r.evidenceDigest.length!==1||r.evidenceDigest[0]!==b.grantDigest)return false;
 const ref=db.doc('whatsappBroadcastCampaigns/'+c.id),work=db.doc('whatsappBroadcastWorkerLeases/'+rawHash(c.phoneNumberId)),variants=[r.mobile,'91'+r.mobile,'+91'+r.mobile,'0'+r.mobile];
 const [head,actor,lease,customer,media,g,receipt,...dups]=await Promise.all([tx.get(ref),tx.get(db.doc('users/'+c.createdBy)),tx.get(work),tx.get(db.doc('customers/'+r.customerId)),tx.get(db.doc('whatsappMedia/'+c.imageBinding.id)),tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(c.phoneNumberId,r.customerId,r.mobile))),tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+b.receiptId)),...['mobile','mobileNormalized','alternateMobile'].map(f=>tx.get(db.collection('customers').where(f,'in',variants).limit(3)))]);
 if(!owner(actor.data(),claim)||head.get('approvedBy')!==c.createdBy||head.get('audienceKind')!==c.audienceKind||head.get('newYearOffer.offerDigest')!==c.newYearOffer?.offerDigest||head.get('newYearMode')!=='all'||head.get('newYearInput.mode')!=='all'||head.get('rosterDigest')!==c.rosterDigest||head.get('manifestDigest')!==c.manifestDigest||head.get('templateDigest')!==c.templateDigest||head.get('transport')!==MARKETING_MESSAGES_TRANSPORT||!validBroadcastSendWindow(head.data() as Campaign,Date.now())||lease.get('token')!==leaseToken||lease.get('campaignId')!==c.id||Number(lease.get('until'))<Date.now()+60000||!await currentOfferMatches(db,tx,c,offerClock())||!customer.exists||customer.get('status')!=='active'||customerCrmSegment(customer.data()??{})!==b.channel||phone(customer.get('mobile'))!==r.mobile||customer.get('mobileNormalized')&&phone(customer.get('mobileNormalized'))!==r.mobile||rev(customer)!==b.customerRevision||dups.some(x=>x.size>=3||x.docs.some(d=>d.id!==r.customerId))||!imageRecordStillMatches(media,c.imageBinding)||head.get('providerImageId')!==c.providerImageId||head.get('providerImageUploadState')!=='ready'||broadcastImageDigest(head.get('imageBinding'))!==broadcastImageDigest(c.imageBinding))return false;
 const identity:ListIdentity={customerId:r.customerId,mobile:r.mobile,customerRevision:b.customerRevision,sourceHeld:false},grant=g.data() as Grant|undefined;
 if(!grant||grant.grantDigest!==b.grantDigest||grant.receiptId!==b.receiptId||!reusableGrantValid(grant,receipt.data() as GrantReceipt|undefined,identity,c.phoneNumberId))return false;
 const s=await readPhysicalSuppression(db,tx,r,c.phoneNumberId);if(!s.storedHistoryComplete||s.knownStop||s.currentOfferDecline||s.knownWithdrawal||s.currentProfileEvidenceDigest!==b.suppressionDigest)return false;
 if(head.get('newYearInput.cohort')!==c.newYearInput.cohort)return false;
 if(c.newYearInput.cohort==='first_contact'){
  if(b.contactProof.kind!=='recorded_grant_first_contact'||b.contactProof.receiptId!==grant.receiptId)return false;
  if(r.state==='sending'&&!r.attemptId)return false;
  const first=await readFirstContactProof(db,tx,identity,c.phoneNumberId,grant,r.state==='sending'?{campaignId:c.id,recipientId:r.recipientId,attemptId:r.attemptId!}:undefined);
  if(!first||first.kind!=='recorded_grant_first_contact'||first.digest!==b.contactProof.digest)return false;
 }else if(c.newYearInput.cohort!==undefined&&c.newYearInput.cohort!=='verified'||!await verifyCustomerMasterContactProof(db,tx,identity,c.phoneNumberId,b.contactProof))return false;
 if(r.state==='sending'){
  const [commonKey,exhibitionKey,customerKey]=newYearOfferRecipientKeys(c.phoneNumberId,r.recipientHash);
  const [saved,guard,common,other,once,attempt]=await Promise.all([tx.get(ref.collection('recipients').doc(r.recipientId)),tx.get(db.doc('whatsappReusableMarketingDeliveryGuards/'+rawHash(c.phoneNumberId+':'+r.recipientHash))),tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+commonKey)),tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+exhibitionKey)),tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+customerKey)),tx.get(db.doc('whatsappBroadcastAttempts/'+r.attemptId))]);
  if(saved.get('state')!=='sending'||saved.get('attemptId')!==r.attemptId||digestBroadcastRecipients([saved.data() as RecipientRecord])!==digestBroadcastRecipients([r])||other.exists||[guard,common,once].some(x=>x.get('campaignId')!==c.id||x.get('recipientId')!==r.recipientId||x.get('attemptId')!==r.attemptId)||common.get('offerId')!=='new_year_2027'||common.get('phoneNumberId')!==c.phoneNumberId||common.get('recipientHash')!==r.recipientHash||attempt.get('campaignId')!==c.id||attempt.get('recipientId')!==r.recipientId||attempt.get('recipientHash')!==r.recipientHash||attempt.get('transport')!==MARKETING_MESSAGES_TRANSPORT||attempt.get('newYearOfferDigest')!==c.newYearOffer?.offerDigest||attempt.get('recipientSeal')!==digestBroadcastRecipients([r])||!attempt.get('attemptSeal')||attempt.get('attemptSeal')!==newYearBroadcastAttemptSeal(head.data() as Campaign,r))return false;
 }
 return true;
}
export async function sendCustomerMasterQueueBatchCore(db:Firestore,uid:string,claim:string,line:string,id:string,token:string,fetcher=fetch,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',attempted:0};if(!hex(id)||!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization required.');
 const snap=await db.doc('whatsappBroadcastCampaigns/'+id).get(),h=snap.data() as Head;
 if(h?.audienceKind!=='customer_marketing_v2'||h.transport!==MARKETING_MESSAGES_TRANSPORT||h.newYearMode!=='all'||h.newYearInput?.mode!=='all'||h.createdBy!==uid||snap.get('approvedBy')!==uid||h.phoneNumberId!==line||!validBroadcastSendWindow(h,Date.now()))return fail('Exact approved current campaign required.');
 if(!(await readMarketingMessagesOnboarding(token,line,fetcher)).ready)return fail('Marketing Messages unavailable; no Cloud fallback.');
 const p=await readApprovedMarketingDescriptor(token,h.templateId,fetcher);if(p.state!=='approved_descriptor'||!('descriptor'in p)||!p.descriptor||!exactNewYearCustomerOfferShape(p.descriptor)||p.descriptor.digest!==h.templateDigest)return fail('Exact approved website template changed.');
 const descriptor=p.descriptor;return runPreparedNewYearImageBatch(db,uid,claim,line,id,h,token,fetcher,reader,offerClock,(tx,c,r,leaseToken)=>verifyRecipient(db,tx,c as Head,r,claim,leaseToken,descriptor,offerClock),(c,r,image,beforePost)=>sendCustomerMasterMarketingMessageCore(token,c as Head,r,image,beforePost,fetcher,true));
}
export async function stageCustomerMasterQueue(...args:Parameters<typeof stageCustomerMasterQueueCore>){const [db,uid,claim,line,i,p,r,reader]=args;return stageCustomerMasterQueueCore(db,uid,claim,line,i,p,r,reader,NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED);}
export async function approveCustomerMasterQueue(...args:Parameters<typeof approveCustomerMasterQueueCore>){const [db,uid,claim,line,id,p,r,reader]=args;return approveCustomerMasterQueueCore(db,uid,claim,line,id,p,r,reader,NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED);}
export async function sendCustomerMasterQueueBatch(...args:Parameters<typeof sendCustomerMasterQueueBatchCore>){const [db,uid,claim,line,id,token,fetcher,reader]=args;return sendCustomerMasterQueueBatchCore(db,uid,claim,line,id,token,fetcher,reader,NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED);}
