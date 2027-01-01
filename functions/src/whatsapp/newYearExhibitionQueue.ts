import {readNewYearSampleDeliveryState,type NewYearSampleDeliveryState} from './newYearSampleDeliveryProof.js';
import {newYearOfferRecipientKeys} from './newYearOfferRecipientLock.js';
/** Exact New Year campaign uses the existing private broadcast queue, lease and
 * attempt/status receipt. All exported entry points remain OFF until release;
 * test-only cores do not have a registered callable or production schedule.
 */
import {createHash,randomUUID} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readNewYearExhibitionAudienceCore,NEW_YEAR_ONE_TIME_SCOPE,type NewYearAudienceInput} from './newYearExhibitionAudience.js';
import {readCurrentNewYearOfferForBroadcast,readCurrentNewYearOfferForSavedListBroadcast} from '../customerStore/newYearStoreOffer.js';
import {readExactBroadcastTemplate,verifyProviderBroadcastImage,uploadProviderBroadcastImage} from './exhibitionBroadcastProvider.js';
import {readBroadcastImage,broadcastImageDigest,imageRecordStillMatches,readBroadcastImageObject,type BroadcastImageBinding,type ImageObjectReader} from './exhibitionBroadcastImage.js';
import {newYearStaticWebsite,sendNewYearMarketingMessageCore,newYearModeReleased} from './newYearMarketingProvider.js';
import {readMarketingMessagesOnboarding,MARKETING_MESSAGES_TRANSPORT} from './marketingMessagesTransport.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {sealBroadcastSnapshot,digestBroadcastRecipients,newYearBroadcastAttemptSeal,newYearSampleInvitationId,canApproveCampaign,validBroadcastSendWindow,BROADCAST_SEND_TTL_MS,type Campaign,type RecipientRecord,type NewYearRecipientBinding} from './exhibitionBroadcastModel.js';
import {runBroadcastBatch} from './exhibitionBroadcastRepository.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {planPhysicalPaperReview} from './exhibitionBroadcastPhysicalPaper.js';
import {readDatedEventWindow} from './exhibitionBroadcastDatedMembers.js';
import {grantKey,reusableGrantValid,type Grant,type GrantReceipt} from './reusableBroadcastModel.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const digest=(s:unknown)=>rawHash(JSON.stringify(s));
const rev=(d:DocumentSnapshot)=>d.updateTime?rawHash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const phone=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const fail=(reason:string):never=>{throw new HttpsError('failed-precondition',reason);};
const sourcePath=(v:unknown):v is string=>typeof v==='string'&&/^(exhibitionCaptures|sales|customers)\/[^/]+$/.test(v);
const oncePath=(c:Campaign,r:RecipientRecord)=>'whatsappBroadcastInvitationAttempts/'+rawHash(c.phoneNumberId+':new_year_2027_exhibition_offer:'+c.language+':'+r.recipientHash);
type Provider=Awaited<ReturnType<typeof readExactBroadcastTemplate>>;
export type NewYearQueueInput=NewYearAudienceInput&{templateId:string;imageId:string;imageDigest:string;mode:'sample'|'all';sampleRecipientId?:string;};
export type NewYearQueueReview={digest:string;count:number;confirmed:boolean;templateDigest:string;offerDigest:string};
export type NewYearImageQueueHead=Campaign&{templateDigestVersion:2;imageBinding:BroadcastImageBinding;newYearInput:{imageId:string;imageDigest:string;mode:'sample'|'all'};providerImageId?:string;providerImageUploadState?:string};
type Head=NewYearImageQueueHead&{newYearInput:NewYearQueueInput};
const clean=(i:NewYearQueueInput):NewYearQueueInput=>({manifest:{audience:i.manifest.audience,events:i.manifest.events.map(e=>({id:e.id,revision:e.revision}))},requestId:i.requestId,templateId:i.templateId,imageId:i.imageId,imageDigest:i.imageDigest,mode:i.mode,...(i.mode==='sample'&&i.sampleRecipientId?{sampleRecipientId:i.sampleRecipientId}:{}),...(i.physicalSources?{physicalSources:i.physicalSources.map(s=>({eventId:s.eventId,eventRevision:s.eventRevision,sourceLocation:s.sourceLocation,batchReference:s.batchReference,captureStartDate:s.captureStartDate,captureEndDate:s.captureEndDate,exactScopeText:s.exactScopeText}))}:{})});
async function prepare(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,i:NewYearQueueInput,p:Provider,reader:ImageObjectReader,now=Date.now(),offerNow=now,audienceData?:Awaited<ReturnType<typeof readNewYearExhibitionAudienceCore>>){
 if(!i||!id(i.requestId)||!id(i.imageId)||!hex(i.imageDigest)||!['sample','all'].includes(i.mode)||i.mode==='sample'&&!hex(i.sampleRecipientId)||i.mode==='all'&&i.sampleRecipientId!==undefined||i.templateId!==p.templateId||!newYearStaticWebsite(p)||!/^\d{1,64}$/.test(line))return null;
 const promo=await readCurrentNewYearOfferForBroadcast(db,tx,offerNow);if(!promo||promo.offer.schema!==2||promo.offer.quantityPolicy!=='multi_v2'||promo.offer.maxQuantity!==50||promo.offer.pricePaise!==70000||promo.offer.includeOneFreeNewYearGift!==true)return null;
 if(i.mode==='sample'&&(await tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+newYearSampleInvitationId(line)))).exists)return null;
 const source=await readBroadcastImage(db,i.imageId,reader);if(broadcastImageDigest(source.binding)!==i.imageDigest||!imageRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+source.binding.id)),source.binding))return null;
 const review=audienceData??await readNewYearExhibitionAudienceCore(db,tx,uid,claim,line,i);if(review.summary.state!=='new_year_audience_review'||review.eligibleRows.length<1||review.eligibleRows.length>400)return null;
 const eligible=review.eligibleRows.map(x=>{
  const m=x.member;if(!m.membershipSource||!sourcePath(m.membershipSource.path)||!hex(m.membershipSource.revision))throw Error('Membership proof changed');
  const bindings=[...(m.rosterBindingSources??[])].sort((a,b)=>a.path.localeCompare(b.path));
  if(bindings.length>20||bindings.some(x=>!sourcePath(x.path)||!hex(x.revision)))throw Error('Membership proof unavailable');
  const b:NewYearRecipientBinding={kind:'exhibition_marketing_v2',customerRevision:x.customerRevision,purchasePath:x.purchase.path,purchaseRevision:x.purchase.revision,permissionKind:x.permission.kind,permissionDigest:x.permission.digest,receiptId:x.permission.receiptId,suppressionDigest:x.suppressionDigest,membershipSource:m.membershipSource,rosterBindingSources:bindings,eventRevision:m.eventRevision,...(m.rosterBinding?{rosterBinding:m.rosterBinding}:{}),...(m.datedWindowDigest?{datedWindowDigest:m.datedWindowDigest}:{})};
  return {mobile:m.mobile,customerId:m.customerId,eventId:m.eventId,eventRevision:m.eventRevision,eventLabel:x.eventLabel,evidenceDigest:[x.permission.digest],newYearBinding:b,sampleName:typeof m.name==='string'?m.name.slice(0,150):''};
 }).sort((a,b)=>rawHash('91'+a.mobile).localeCompare(rawHash('91'+b.mobile)));
 const sampleId=(r:typeof eligible[number])=>digest(['new-year-eligible-sample-v2',uid,line,i.requestId,p.semanticTemplateDigest,i.imageDigest,promo.offer.digest,r.customerId,rawHash('91'+r.mobile),r.eventId,r.eventRevision,r.newYearBinding.customerRevision,r.newYearBinding.purchaseRevision,r.newYearBinding.permissionDigest,r.newYearBinding.suppressionDigest]);
 const sampleChoices=eligible.map(r=>({id:sampleId(r),name:r.sampleName||'Customer',mobileSuffix:r.mobile.slice(-4),eventLabel:r.eventLabel}));
 const selectedSample=i.mode==='sample'?eligible.find(r=>sampleId(r)===i.sampleRecipientId):null;
 if(i.mode==='sample'&&!selectedSample)return null;
 const chosen=(selectedSample?[selectedSample]:eligible).map(({sampleName:_name,...r})=>r);
 const s=sealBroadcastSnapshot({uid,requestId:i.requestId,templateId:p.templateId,templateName:p.templateName,language:p.language,templateDigest:p.semanticTemplateDigest,manifestDigest:digest(['new-year-exhibition-mm-v2',i.manifest.audience,i.manifest.events.map(e=>[e.id,e.revision]).sort(),i.mode,i.sampleRecipientId??null,promo.offer.digest,i.imageDigest,MARKETING_MESSAGES_TRANSPORT]),accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line,now,recipients:chosen});
 const campaign:Head={...s.campaign,audienceKind:'exhibition_marketing_v2',transport:MARKETING_MESSAGES_TRANSPORT,templateDigestVersion:2,newYearMode:i.mode,newYearOffer:{offerId:'new_year_2027',offerVersion:2,offerDigest:promo.offer.digest,priorOfferDigest:promo.offer.priorOfferDigest,productId:promo.offer.productId,productRevision:promo.offer.productRevision,endsAtMs:promo.offer.endsAtMs,quantityPolicy:'multi_v2',maxQuantity:50,pricePaise:70000,includeOneFreeNewYearGift:true},imageBinding:source.binding,newYearInput:clean(i)};
 return {campaign,rows:s.rows,summary:review.summary,digest:digest(['new-year-campaign-confirm-v2',campaign.id,campaign.rosterDigest,campaign.manifestDigest,campaign.templateDigest]),presentation:p.presentation,sampleChoices};
}
const match=(p:NonNullable<Awaited<ReturnType<typeof prepare>>>,r:NewYearQueueReview)=>r?.confirmed===true&&r.count===p.campaign.count&&r.digest===p.digest&&r.templateDigest===p.campaign.templateDigest&&r.offerDigest===p.campaign.newYearOffer?.offerDigest;
/** Owner-visible eligible sample selector; returns only masked rows from the
 * exact same current cohort, never an arbitrary client number lookup. */
export async function listNewYearSampleCandidatesCore(db:Firestore,uid:string,claim:string,line:string,i:NewYearQueueInput,p:Provider,page:number,search:string='',reader:ImageObjectReader=readBroadcastImageObject,offerClock:()=>number=Date.now){
 if(!i||!id(i.requestId)||!Number.isSafeInteger(page)||page<1||page>16||typeof search!=='string'||search.length>60||/[\x00-\x1f]/.test(search)||/^[+0-9 ()-]{5,}$/.test(search.trim()))return {state:'review_required',reason:'exact_sample_selection_required',sendEnabled:false};
 const x=await db.runTransaction(async tx=>{if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Owner required.');if((await tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+newYearSampleInvitationId(line)))).exists)return {already:true as const};
  const {sampleRecipientId:_selection,...input}=i;return prepare(db,tx,uid,claim,line,{...input,mode:'all'},p,reader,Date.now(),offerClock());},{readOnly:true});
 if(x&&'already'in x)return {state:'sample_already_attempted',sendEnabled:false};
 if(!x)return {state:'review_required',reason:'exact_offer_website_image_or_audience_unavailable',sendEnabled:false};
 const needle=search.trim().toLocaleLowerCase('en-IN'),f=x.sampleChoices.filter(c=>!needle||c.name.toLocaleLowerCase('en-IN').includes(needle)||c.mobileSuffix===needle||c.eventLabel.toLocaleLowerCase('en-IN').includes(needle));
 return {state:'sample_choices',page,total:f.length,eligible:x.sampleChoices.length,choices:f.slice((page-1)*25,page*25),sendEnabled:false};
}
const safePrepared=(x:NonNullable<Awaited<ReturnType<typeof prepare>>>,i:NewYearQueueInput,sampleDelivery?:NewYearSampleDeliveryState)=>({state:'new_year_campaign_review' as const,id:x.campaign.id,count:x.campaign.count,digest:x.digest,templateDigest:x.campaign.templateDigest,offerDigest:x.campaign.newYearOffer!.offerDigest,templatePresentation:x.presentation,summary:x.summary,...(i.mode==='sample'?{sample:x.sampleChoices.find(v=>v.id===i.sampleRecipientId)}:{sampleDelivery:sampleDelivery??'held'}),sendEnabled:false as const});
/** One ordinary Preview action verifies the audience once; if the current
 * immutable quantity offer, image and selected provider shape are ready it
 * also prepares the exact bulk review. No staging or send; counts remain
 * available when media/offer is held. */
export async function reviewNewYearCompleteCore(db:Firestore,uid:string,claim:string,line:string,i:NewYearQueueInput,p:Provider,reader:ImageObjectReader=readBroadcastImageObject,offerClock:()=>number=Date.now):Promise<{summary:Awaited<ReturnType<typeof readNewYearExhibitionAudienceCore>>['summary'];queueReview?:ReturnType<typeof safePrepared>;imageReview?:{id:string;name:string;digest:string}}>{
 const out=await db.runTransaction(async tx=>{
  const audience=await readNewYearExhibitionAudienceCore(db,tx,uid,claim,line,i);
  if(audience.summary.state!=='new_year_audience_review'||!audience.eligibleRows.length)return {summary:audience.summary};
  let prepared:Awaited<ReturnType<typeof prepare>>=null;try{prepared=await prepare(db,tx,uid,claim,line,i,p,reader,Date.now(),offerClock(),audience);}catch(e){if(!(e instanceof HttpsError)||e.code!=='failed-precondition')throw e;}
  return {summary:audience.summary,...(prepared?{queueReview:safePrepared(prepared,i,i.mode==='all'?await readNewYearSampleDeliveryState(db,tx,line,prepared.campaign.newYearOffer!.offerDigest):undefined),imageReview:{id:prepared.campaign.imageBinding.id,name:prepared.campaign.imageBinding.name,digest:broadcastImageDigest(prepared.campaign.imageBinding)}}:{})};
 },{readOnly:true});return out;
}
export async function reviewNewYearQueueCore(db:Firestore,uid:string,claim:string,line:string,i:NewYearQueueInput,p:Provider,reader:ImageObjectReader=readBroadcastImageObject,offerClock:()=>number=Date.now){
 return db.runTransaction(async tx=>{const x=await prepare(db,tx,uid,claim,line,i,p,reader,Date.now(),offerClock());if(!x)return {state:'review_required',reason:'exact_offer_website_image_or_audience_unavailable',sendEnabled:false};
 return safePrepared(x,i,i.mode==='all'?await readNewYearSampleDeliveryState(db,tx,line,x.campaign.newYearOffer!.offerDigest):undefined);},{readOnly:true});
}
export async function stageNewYearQueueCore(db:Firestore,uid:string,claim:string,line:string,i:NewYearQueueInput,p:Provider,review:NewYearQueueReview,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',sendEnabled:false};if(!id(i?.requestId)||!hex(review?.digest)||review.confirmed!==true)fail('Exact campaign review required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+rawHash(uid+':'+i.requestId));
 return db.runTransaction(async tx=>{const [actor,old]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(i.mode==='all'&&await readNewYearSampleDeliveryState(db,tx,line,review.offerDigest)!=='verified')return fail('The one sample is awaiting signed delivery. Bulk remains held.');
  if(old.exists){if(old.get('createdBy')!==uid||old.get('audienceKind')!=='exhibition_marketing_v2'||old.get('reviewDigest')!==review.digest||old.get('count')!==review.count||old.get('templateDigest')!==review.templateDigest||old.get('newYearOffer.offerDigest')!==review.offerDigest)fail('Request already used.');return {state:old.get('state'),id:ref.id,count:review.count,duplicate:true};}
  const x=await prepare(db,tx,uid,claim,line,i,p,reader,Date.now(),offerClock());if(!x||!match(x,review))return fail('Campaign review changed.');
  tx.create(ref,{...x.campaign,state:'review',reviewDigest:x.digest,templatePresentation:x.presentation,sealedAt:FieldValue.serverTimestamp()});for(const r of x.rows)tx.create(ref.collection('recipients').doc(r.recipientId),r);return {state:'review',id:ref.id,count:x.rows.length,duplicate:false};});
}
export async function approveNewYearQueueCore(db:Firestore,uid:string,claim:string,line:string,campaignId:string,p:Provider,review:NewYearQueueReview,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',sendEnabled:false};if(!hex(campaignId)||!hex(review?.digest)||review.confirmed!==true)fail('Exact review required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+campaignId);
 return db.runTransaction(async tx=>{const [actor,h,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(401))]);const c=h.data() as Head;
  if(!owner(actor.data(),claim)||c?.audienceKind!=='exhibition_marketing_v2'||c.transport!==MARKETING_MESSAGES_TRANSPORT||c.newYearMode!==c.newYearInput?.mode||c.newYearMode==='sample'&&c.count!==1||c.createdBy!==uid||c.phoneNumberId!==line||h.get('reviewDigest')!==review.digest||c.count!==review.count||c.templateDigest!==review.templateDigest||c.newYearOffer?.offerDigest!==review.offerDigest)throw new HttpsError('permission-denied','Exact campaign required.');
  if(c.newYearMode==='all'&&await readNewYearSampleDeliveryState(db,tx,line,review.offerDigest)!=='verified')return fail('The one sample is awaiting signed delivery. Bulk remains held.');
  if(c.state==='approved')return {state:'approved',id:campaignId,duplicate:true};const x=await prepare(db,tx,uid,claim,line,c.newYearInput,p,reader,Date.now(),offerClock()),now=Date.now();
  if(!x||!match(x,review)||!canApproveCampaign(c,rows.docs.map(d=>d.data() as RecipientRecord),x.campaign,uid,now,true))fail('Campaign review changed or expired.');
  tx.update(ref,{state:'approved',approvedBy:uid,approvedAt:FieldValue.serverTimestamp(),approvedAtMs:now,sendUntil:now+BROADCAST_SEND_TTL_MS});return {state:'approved',id:campaignId,duplicate:false};});
}
export async function currentOfferMatches(db:Firestore,tx:Transaction,c:Campaign,offerNow=Date.now()){
 const list=(c as Campaign&{newYearInput?:{savedList?:{digest?:string}}}).newYearInput?.savedList;
 const saved=c.audienceKind==='customer_marketing_v2'&&hex(c.savedListDigest)&&list?.digest===c.savedListDigest;
 if((c.savedListDigest!==undefined||list!==undefined)&&!saved)return false;
 const x=saved?await readCurrentNewYearOfferForSavedListBroadcast(db,tx,offerNow):await readCurrentNewYearOfferForBroadcast(db,tx,offerNow);const o=c.newYearOffer;
 return !!x&&x.offer.schema===2&&!!o&&o.offerId==='new_year_2027'&&o.offerVersion===2&&o.offerDigest===x.offer.digest&&o.priorOfferDigest===x.offer.priorOfferDigest&&o.productId===x.offer.productId&&o.productRevision===x.offer.productRevision&&o.endsAtMs===x.offer.endsAtMs&&o.quantityPolicy===x.offer.quantityPolicy&&o.maxQuantity===x.offer.maxQuantity&&o.pricePaise===x.offer.pricePaise&&o.includeOneFreeNewYearGift===x.offer.includeOneFreeNewYearGift;
}
export async function verifyNewYearRecipient(db:Firestore,tx:Transaction,c:Head,r:RecipientRecord,claim:string,leaseToken:string,p:Provider,offerClock:()=>number=Date.now){
 const b=r.newYearBinding;
 if(!b||r.listBinding||c.audienceKind!=='exhibition_marketing_v2'||c.transport!==MARKETING_MESSAGES_TRANSPORT||c.newYearMode!==c.newYearInput?.mode||c.newYearMode==='sample'&&c.count!==1||!validBroadcastSendWindow(c,Date.now())||!newYearStaticWebsite(p)||c.templateId!==p.templateId||c.templateDigest!==p.semanticTemplateDigest||b.kind!=='exhibition_marketing_v2'||r.evidenceDigest.length!==1||r.evidenceDigest[0]!==b.permissionDigest||r.eventRevision!==b.eventRevision||!sourcePath(b.membershipSource.path)||!/^sales\/[^/]+$/.test(b.purchasePath)||b.rosterBindingSources.length>20||b.rosterBindingSources.some(x=>!sourcePath(x.path)))return false;
 const ref=db.doc('whatsappBroadcastCampaigns/'+c.id),work=db.doc('whatsappBroadcastWorkerLeases/'+rawHash(c.phoneNumberId)),eventRef=db.doc('exhibitionEvents/'+r.eventId),variants=[r.mobile,'91'+r.mobile,'+91'+r.mobile,'0'+r.mobile];
 const [head,actor,lease,customer,event,buy,member,media,...dups]=await Promise.all([tx.get(ref),tx.get(db.doc('users/'+c.createdBy)),tx.get(work),tx.get(db.doc('customers/'+r.customerId)),tx.get(eventRef),tx.get(db.doc(b.purchasePath)),tx.get(db.doc(b.membershipSource.path)),tx.get(db.doc('whatsappMedia/'+c.imageBinding.id)),...['mobile','mobileNormalized','alternateMobile'].map(f=>tx.get(db.collection('customers').where(f,'in',variants).limit(3)))]);
 if(!owner(actor.data(),claim)||head.get('approvedBy')!==c.createdBy||head.get('newYearOffer.offerDigest')!==c.newYearOffer?.offerDigest||head.get('newYearMode')!==c.newYearMode||head.get('newYearInput.mode')!==c.newYearMode||head.get('rosterDigest')!==c.rosterDigest||head.get('manifestDigest')!==c.manifestDigest||head.get('templateDigest')!==c.templateDigest||head.get('transport')!==MARKETING_MESSAGES_TRANSPORT||!validBroadcastSendWindow(head.data() as Campaign,Date.now())||lease.get('token')!==leaseToken||lease.get('campaignId')!==c.id||Number(lease.get('until'))<Date.now()+60000||!await currentOfferMatches(db,tx,c,offerClock())||!customer.exists||customer.get('status')!=='active'||phone(customer.get('mobile'))!==r.mobile||customer.get('mobileNormalized')&&phone(customer.get('mobileNormalized'))!==r.mobile||rev(customer)!==b.customerRevision||dups.some(x=>x.size>=3||x.docs.some(d=>d.id!==r.customerId))||rev(event)!==r.eventRevision||event.get('eventName')!==r.eventLabel||rev(buy)!==b.purchaseRevision||buy.get('customerId')!==r.customerId||phone(buy.get('customerMobile'))!==r.mobile||buy.get('channel')!=='exhibition'||buy.get('status')!=='completed'||rev(member)!==b.membershipSource.revision||!imageRecordStillMatches(media,c.imageBinding)||head.get('providerImageId')!==c.providerImageId||head.get('providerImageUploadState')!=='ready'||broadcastImageDigest(head.get('imageBinding'))!==broadcastImageDigest(c.imageBinding))return false;
 if(b.rosterBindingSources.length){const docs=await tx.getAll(...b.rosterBindingSources.map(x=>db.doc(x.path)));if(docs.some((d,j)=>rev(d)!==b.rosterBindingSources[j].revision))return false;}
 if(b.datedWindowDigest){const w=await readDatedEventWindow(db,tx);if(w?.digest!==b.datedWindowDigest)return false;}
 const s=await readPhysicalSuppression(db,tx,r,c.phoneNumberId);if(!s.storedHistoryComplete||s.knownStop||s.currentOfferDecline||s.knownWithdrawal||s.currentProfileEvidenceDigest!==b.suppressionDigest)return false;
 if(b.permissionKind==='reusable'){const [g,receipt]=await Promise.all([tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(c.phoneNumberId,r.customerId,r.mobile))),tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+b.receiptId))]);const v=g.data() as Grant|undefined;if(v?.grantDigest!==b.permissionDigest||v.receiptId!==b.receiptId||!reusableGrantValid(v,receipt.data() as GrantReceipt|undefined,{customerId:r.customerId,mobile:r.mobile,customerRevision:b.customerRevision,sourceHeld:false},c.phoneNumberId))return false;}
 else if(b.permissionKind==='one_time'){
  const source=c.newYearInput.physicalSources?.find(x=>x.eventId===r.eventId&&x.exactScopeText===NEW_YEAR_ONE_TIME_SCOPE);if(!source||b.datedWindowDigest)return false;
  const [d,receipt]=await Promise.all([tx.get(db.doc('whatsappBroadcastPhysicalPaperEvidence/'+b.permissionDigest)),tx.get(db.doc('whatsappBroadcastPhysicalPaperReceipts/'+b.receiptId))]);const v=d.data(),fresh=planPhysicalPaperReview(c.createdBy,[{id:event.id,revision:rev(event),eventName:r.eventLabel,venue:String(event.get('venue')??''),city:String(event.get('city')??''),startDate:String(event.get('startDate')??''),endDate:String(event.get('endDate')??'')}],[source],[{customerId:r.customerId,mobile:r.mobile,eventId:r.eventId,eventRevision:r.eventRevision,active:true,name:String(customer.get('name')??'').slice(0,150),...(b.rosterBinding?{rosterBinding:b.rosterBinding,rosterBindingSources:b.rosterBindingSources}:{})}],[s],true);
  if(fresh.proofs.length!==1||fresh.proofs[0].digest!==b.permissionDigest||v?.digest!==b.permissionDigest||v.receiptId!==b.receiptId||v.source!=='owner-attested-physical-paper'||v.ownerUid!==c.createdBy||v.customerId!==r.customerId||v.mobile!==r.mobile||v.eventId!==r.eventId||v.eventRevision!==r.eventRevision||v.scopeTextDigest!==fresh.proofs[0].scopeTextDigest||v.ownerAttestedEveryListedRowMatched!==true||v.ownerAttestedExplicitMarketingScope!==true||v.ownerAttestedKnownOfflineWithdrawalsReviewed!==true||receipt.get('uid')!==c.createdBy||receipt.get('source')!=='owner-attested-physical-paper')return false;
 }else return false;
 if(r.state==='sending'){
  const sample=c.newYearMode==='sample'?db.doc('whatsappBroadcastInvitationAttempts/'+newYearSampleInvitationId(c.phoneNumberId)):null;
  const [commonKey]=newYearOfferRecipientKeys(c.phoneNumberId,r.recipientHash);
  const [saved,guard,once,common,attempt,sampleOnce]=await Promise.all([tx.get(ref.collection('recipients').doc(r.recipientId)),tx.get(db.doc('whatsappReusableMarketingDeliveryGuards/'+rawHash(c.phoneNumberId+':'+r.recipientHash))),tx.get(db.doc(oncePath(c,r))),tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+commonKey)),tx.get(db.doc('whatsappBroadcastAttempts/'+r.attemptId)),sample?tx.get(sample):Promise.resolve(null)]);
  if(saved.get('state')!=='sending'||saved.get('attemptId')!==r.attemptId||digestBroadcastRecipients([saved.data() as RecipientRecord])!==digestBroadcastRecipients([r])||[guard,once,common,...(sampleOnce?[sampleOnce]:[])].some(x=>x.get('campaignId')!==c.id||x.get('recipientId')!==r.recipientId||x.get('attemptId')!==r.attemptId)||common.get('offerId')!=='new_year_2027'||common.get('phoneNumberId')!==c.phoneNumberId||common.get('recipientHash')!==r.recipientHash||attempt.get('campaignId')!==c.id||attempt.get('recipientId')!==r.recipientId||attempt.get('recipientHash')!==r.recipientHash||attempt.get('transport')!==MARKETING_MESSAGES_TRANSPORT||attempt.get('newYearOfferDigest')!==c.newYearOffer?.offerDigest||attempt.get('recipientSeal')!==digestBroadcastRecipients([r])||!attempt.get('attemptSeal')||attempt.get('attemptSeal')!==newYearBroadcastAttemptSeal(head.data() as Campaign,r))return false;
 }
 return true;
}
export async function sendNewYearQueueBatchCore(db:Firestore,uid:string,claim:string,line:string,id:string,token:string,fetcher=fetch,reader:ImageObjectReader=readBroadcastImageObject,allow=false,offerClock:()=>number=Date.now){
 if(!allow)return {state:'release_disabled',attempted:0};if(!hex(id)||!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+id),snap=await ref.get(),h=snap.data() as Head;
 if(h?.audienceKind!=='exhibition_marketing_v2'||h.transport!==MARKETING_MESSAGES_TRANSPORT||h.newYearMode!==h.newYearInput?.mode||h.newYearMode==='sample'&&h.count!==1||h.createdBy!==uid||snap.get('approvedBy')!==uid||h.phoneNumberId!==line||!validBroadcastSendWindow(h,Date.now()))return fail('Exact approved current campaign required.');
 if(!(await readMarketingMessagesOnboarding(token,line,fetcher)).ready)return fail('Marketing Messages unavailable; no Cloud fallback.');
 const provider=await readExactBroadcastTemplate(token,fetcher,h.templateId);if(!newYearStaticWebsite(provider)||provider.semanticTemplateDigest!==h.templateDigest)return fail('Exact approved website template changed.');
 return runPreparedNewYearImageBatch(db,uid,claim,line,id,h,token,fetcher,reader,offerClock,(tx,c,r,leaseToken)=>verifyNewYearRecipient(db,tx,c as Head,r,claim,leaseToken,provider,offerClock),(c,r,image,beforePost)=>sendNewYearMarketingMessageCore(token,c as Head,r,image,beforePost,fetcher,true));
}
/** One bounded image reservation, line lease and existing shared worker for
 * both New Year audiences. No second queue or provider retry engine. */
export async function runPreparedNewYearImageBatch(db:Firestore,uid:string,claim:string,line:string,id:string,h:NewYearImageQueueHead,token:string,fetcher:typeof fetch,reader:ImageObjectReader,offerClock:()=>number,verify:(tx:Transaction,c:Campaign,r:RecipientRecord,leaseToken:string)=>Promise<boolean>,send:(c:Campaign,r:RecipientRecord,image:{id:string;binding:BroadcastImageBinding},beforePost:()=>Promise<boolean>)=>ReturnType<typeof sendNewYearMarketingMessageCore>){
 const ref=db.doc('whatsappBroadcastCampaigns/'+id);
 const lease=db.doc('whatsappBroadcastWorkerLeases/'+rawHash(line)),leaseToken=randomUUID();
 const acquired=await db.runTransaction(async tx=>{const [a,l]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(lease)]);if(!owner(a.data(),claim)||!await currentOfferMatches(db,tx,h,offerClock())||h.newYearMode==='all'&&await readNewYearSampleDeliveryState(db,tx,line,h.newYearOffer?.offerDigest??'')!=='verified')return fail('Current offer, owner or signed sample delivery unavailable.');if(Number(l.get('until')??0)>Date.now())return false;tx.set(lease,{token:leaseToken,until:Date.now()+10*60000,campaignId:id,uid});return true;});if(!acquired)return {state:'busy',attempted:0,remainingQueued:true};
 try{
  const source=await readBroadcastImage(db,h.newYearInput.imageId,reader),binding=h.imageBinding;if(!binding||broadcastImageDigest(source.binding)!==h.newYearInput.imageDigest||broadcastImageDigest(binding)!==h.newYearInput.imageDigest)return fail('Exact image changed.');
  const checkImage=async(tx:Transaction)=>{const [a,c,l,m]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(lease),tx.get(db.doc('whatsappMedia/'+binding.id))]);if(!owner(a.data(),claim)||c.get('createdBy')!==uid||c.get('approvedBy')!==uid||c.get('audienceKind')!==h.audienceKind||c.get('newYearInput.mode')!==h.newYearInput.mode||c.get('templateId')!==h.templateId||!validBroadcastSendWindow(c.data() as Campaign,Date.now())||l.get('token')!==leaseToken||c.get('rosterDigest')!==h.rosterDigest||c.get('templateDigest')!==h.templateDigest||!await currentOfferMatches(db,tx,c.data() as Campaign,offerClock())||h.newYearMode==='all'&&await readNewYearSampleDeliveryState(db,tx,line,h.newYearOffer?.offerDigest??'')!=='verified'||!imageRecordStillMatches(m,binding)||broadcastImageDigest(c.get('imageBinding'))!==h.newYearInput.imageDigest)return fail('Exact offer or image changed.');return c;};
  const prior=await db.runTransaction(async tx=>{const c=await checkImage(tx),stored=c.get('providerImageId');if(typeof stored==='string'&&/^\d{1,64}$/.test(stored)&&c.get('providerImageUploadState')==='ready')return stored;if(c.get('providerImageUploadState')!==undefined)return fail('Prior image upload uncertain.');tx.update(ref,{providerImageUploadState:'uploading'});return null;});
  const image=prior?{id:prior,binding}:await uploadProviderBroadcastImage(token,line,source,fetcher);
  if(prior){if(!await verifyProviderBroadcastImage(token,line,image,fetcher))return fail('Provider image unavailable.');}
  else await db.runTransaction(async tx=>{const c=await checkImage(tx);if(c.get('providerImageUploadState')!=='uploading')fail('Image reservation changed.');tx.update(ref,{providerImageUploadState:'ready',providerImageId:image.id});});
  const check=async(tx:Transaction,c:Campaign,r:RecipientRecord)=>(c.newYearMode!=='all'||await readNewYearSampleDeliveryState(db,tx,line,c.newYearOffer?.offerDigest??'')==='verified')&&await verify(tx,c,r,leaseToken);
  const result=await runBroadcastBatch(db,id,check,(c,r)=>send(c,r,image,()=>db.runTransaction(tx=>check(tx,c,r),{readOnly:true})),Date.now(),reusablePriorDeliveryAllowed);
  const remaining=await ref.collection('recipients').where('state','==','queued').limit(1).get();return {...result,remainingQueued:!remaining.empty};
 }finally{await db.runTransaction(async tx=>{const l=await tx.get(lease);if(l.get('token')===leaseToken)tx.delete(lease);});}
}
export async function stageNewYearQueue(...args:Parameters<typeof stageNewYearQueueCore>){const [db,uid,claim,line,i,p,r,reader]=args;return stageNewYearQueueCore(db,uid,claim,line,i,p,r,reader,newYearModeReleased(i?.mode));}
async function releasedCampaignMode(db:Firestore,uid:string,claim:string,campaignId:string){if(!hex(campaignId)||!owner((await db.doc('users/'+uid).get()).data(),claim))return false;const h=await db.doc('whatsappBroadcastCampaigns/'+campaignId).get();return h.get('createdBy')===uid&&h.get('audienceKind')==='exhibition_marketing_v2'&&h.get('newYearMode')===h.get('newYearInput.mode')&&(h.get('newYearMode')!=='sample'||h.get('count')===1)&&newYearModeReleased(h.get('newYearMode'));}
export async function approveNewYearQueue(...args:Parameters<typeof approveNewYearQueueCore>){const [db,uid,claim,line,id,p,r,reader]=args;return approveNewYearQueueCore(db,uid,claim,line,id,p,r,reader,await releasedCampaignMode(db,uid,claim,id));}
export async function sendNewYearQueueBatch(...args:Parameters<typeof sendNewYearQueueBatchCore>){const [db,uid,claim,line,id,token,fetcher,reader]=args;return sendNewYearQueueBatchCore(db,uid,claim,line,id,token,fetcher,reader,await releasedCampaignMode(db,uid,claim,id));}
