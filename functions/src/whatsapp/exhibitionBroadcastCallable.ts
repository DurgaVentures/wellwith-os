/** Protected owner-facing list and results endpoint. Audience preparation is
 * held until the private verified paper/withdrawal source reader is released.
 * No client-supplied permission, phone, recipient list or template definition
 * is accepted. No provider calls here. */
import {reviewBroadcastQueue,stageBroadcastQueue,approveBroadcastQueue,sendBroadcastQueueBatch} from './exhibitionBroadcastQueue.js';
import {readRecordedBroadcastScope} from './exhibitionBroadcastRecordedScope.js';
import {reviewNewYearExhibitionAudience} from './newYearExhibitionAudience.js';
import {reviewOwnerFutureOffers,recordOwnerFutureOffers} from './ownerFutureOffersAttestationReader.js';
import {listNewYearSampleCandidatesCore,reviewNewYearQueueCore,reviewNewYearCompleteCore,stageNewYearQueue,approveNewYearQueue,sendNewYearQueueBatch,type NewYearQueueInput} from './newYearExhibitionQueue.js';
import {newYearModeReleased,NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED,NEW_YEAR_MM_BULK_RELEASE_ENABLED,NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED,newYearStaticWebsite} from './newYearMarketingProvider.js';
import {reviewCustomerMasterCompleteCore,stageCustomerMasterQueue,approveCustomerMasterQueue,sendCustomerMasterQueueBatch,type CustomerMasterQueueInput} from './customerMasterOfferQueue.js';
import {readBroadcastImagePreview,readBroadcastImage,broadcastImageDigest} from './exhibitionBroadcastImage.js';
import {readPromisedDatedCounts} from './exhibitionBroadcastDatedMembers.js';
import {readExactBroadcastTemplate,BroadcastTemplateReadError,diagnoseBroadcastTemplate} from './exhibitionBroadcastProvider.js';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {previewPhysicalPaper,readPhysicalPaperRosterPage,commitPhysicalPaper,commitPromisedLink} from './exhibitionBroadcastPhysicalPaperReader.js';
import {previewPaperBatch,commitPaperBatch} from './exhibitionBroadcastPaperBatchReader.js';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {createHash} from 'node:crypto';
import {readBroadcastResults} from './exhibitionBroadcastRepository.js';
import {readBroadcastResultRows} from './exhibitionBroadcastResultRows.js';
import {readCrmExhibitionRosterCounts,readCrmLegacyAliasReview} from './exhibitionBroadcastRosterReader.js';
import {BROADCAST_RUNTIME_ENABLED} from './exhibitionBroadcastModel.js';
import {REUSABLE_MARKETING_ENABLED} from './reusableBroadcastModel.js';
import {reusablePaperRosterPage,reviewReusablePaper,recordReusablePaper,reviewManualListPermission,recordManualListPermission} from './reusableBroadcastReader.js';
import {reviewReusableQueue,stageReusableQueue,approveReusableQueue,sendReusableQueueBatch} from './reusableBroadcastQueue.js';
import {MM_MARKETING_RELEASE_ENABLED,MARKETING_MESSAGES_TRANSPORT,validCampaignTransport,readMarketingMessagesOnboarding} from './marketingMessagesTransport.js';
import {readReusableApprovedTemplate,readApprovedMarketingDescriptor,exactNewYearCustomerOfferShape} from './reusableBroadcastProvider.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {resumeMarketingPilot} from './marketingMessagesOwnerPilotResume.js';
import {ownerMarketingPilotAvailable,ownerMarketingPilotReview,issueMarketingPilotChallenge,readMarketingPilotAttempt,executeMarketingPilot} from './marketingMessagesOwnerPilotRepository.js';
const matchingOwner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const safe=(v:any)=>typeof v==='string'?v:'';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const rev=(d:DocumentSnapshot)=>d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const BROADCAST_LINE=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),BROADCAST_TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN');
export const manageWhatsAppBroadcastCentre=onCall({region:'asia-south1',timeoutSeconds:540,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[BROADCAST_LINE,BROADCAST_TOKEN]},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),role=db.doc('users/'+uid),claim=String(request.auth?.token?.role??'');
 const requireOwner=async()=>{if(!matchingOwner((await role.get()).data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');};await requireOwner();
 const checked=async <T>(read:Promise<T>)=>{const response=await read;await requireOwner();return response;};
 const i=request.data??{};
 if(i.action==='marketingTransportStatus'){
  const status=await checked(readMarketingMessagesOnboarding(BROADCAST_TOKEN.value(),BROADCAST_LINE.value()));
  return {...status,releaseEnabled:MM_MARKETING_RELEASE_ENABLED,...(claim==='super_admin'?{ownerPilotEnabled:ownerMarketingPilotAvailable()}:{}),sendEnabled:false};
 }
 if(['ownerMarketingPilotReview','ownerMarketingPilotIssue','ownerMarketingPilotSend','ownerMarketingPilotStatus','ownerMarketingPilotResume'].includes(i.action)){
  if(claim!=='super_admin')throw new HttpsError('permission-denied','Active Super Admin only.');
  const input={scope:{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:BROADCAST_LINE.value()},actorUid:uid,auth:getAuth(),token:BROADCAST_TOKEN.value()};
  if(i.action==='ownerMarketingPilotResume')return checked(resumeMarketingPilot(db,input,Date.now()));
  if(i.action==='ownerMarketingPilotStatus')return i.challengeId?checked(readMarketingPilotAttempt(db,input,i.challengeId)):{sendEnabled:ownerMarketingPilotAvailable()};
  if(i.action==='ownerMarketingPilotIssue')return checked(issueMarketingPilotChallenge(db,input,Date.now()));
  if(i.action==='ownerMarketingPilotReview')try{return await checked(ownerMarketingPilotReview(db,input,i.templateId,i.eventId,fetch,i.imageId));}catch(e){if(e instanceof HttpsError)throw e;const message=e instanceof Error?e.message:'';throw new HttpsError('failed-precondition',message==='template_image_required'?'This approved template requires an image header. Choose a registered saved image for this test.':'The exact approved marketing template is not supported for this test.');}
  return executeMarketingPilot(db,input,{challengeId:i.challengeId,templateId:i.templateId,eventId:i.eventId,imageId:i.imageId,reviewDigest:i.reviewDigest,authorizeOneOwnNumber:i.authorizeOneOwnNumber});
 }
 if(i.action==='reusableStatus')return {enabled:REUSABLE_MARKETING_ENABLED,scope:'wellwith_reorder_offers_whatsapp_v1',sendEnabled:false};
 if(i.action==='reusablePaperRoster')return checked(reusablePaperRosterPage(db,uid,claim,BROADCAST_LINE.value(),i.list,i.page));
 if(i.action==='reviewManualListPermission')return checked(reviewManualListPermission(db,uid,claim,BROADCAST_LINE.value(),i.input));
 if(i.action==='recordManualListPermission')return recordManualListPermission(db,uid,claim,BROADCAST_LINE.value(),i.input,i.review);
 if(i.action==='reviewReusablePaper')return checked(reviewReusablePaper(db,uid,claim,BROADCAST_LINE.value(),i.input));
 if(i.action==='recordReusablePaper')return recordReusablePaper(db,uid,claim,BROADCAST_LINE.value(),i.input,i.review);
 if(['reviewReusableCampaign','stageReusableCampaign','approveReusableCampaign','sendReusableCampaignBatch'].includes(i.action)){
  const line=BROADCAST_LINE.value(),token=BROADCAST_TOKEN.value();if(i.action!=='reviewReusableCampaign'&&!REUSABLE_MARKETING_ENABLED)return {state:'release_disabled',sendEnabled:false};
  if(i.action==='sendReusableCampaignBatch')return sendReusableQueueBatch(db,uid,claim,line,i.campaignId,token);
  const verifyTransport=async(transport:unknown)=>{if(!validCampaignTransport(transport))throw new HttpsError('invalid-argument','Unknown campaign transport.');if(transport===MARKETING_MESSAGES_TRANSPORT){if(!MM_MARKETING_RELEASE_ENABLED)return false;return (await checked(readMarketingMessagesOnboarding(token,line))).ready;}return true;};
  if(i.action==='approveReusableCampaign'){if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select exact campaign.');const head=await db.doc('whatsappBroadcastCampaigns/'+i.campaignId).get();if(head.get('audienceKind')!=='list_marketing_v1'||head.get('createdBy')!==uid)throw new HttpsError('permission-denied','Exact owner campaign required.');if(!await verifyTransport(head.get('transport')))return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};const t=await readReusableApprovedTemplate(token,head.get('templateId'),head.get('reusableTemplate')?.mapping);await requireOwner();return approveReusableQueue(db,uid,claim,line,i.campaignId,t,i.review);}
  if(!await verifyTransport(i.input?.transport))return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};
  let t;try{t=await readReusableApprovedTemplate(token,i.input?.templateId,i.input?.mapping);}catch{return {state:'review_required',reason:'exact_approved_template_missing_or_unsupported',sendEnabled:false};}await requireOwner();
  if(i.action==='reviewReusableCampaign')return checked(reviewReusableQueue(db,uid,claim,line,i.input,t));return stageReusableQueue(db,uid,claim,line,i.input,t,i.review);
 }
 if(i.action==='newYearQueueReleaseStatus')return {sampleReleaseEnabled:NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED,bulkReleaseEnabled:NEW_YEAR_MM_BULK_RELEASE_ENABLED,transport:MARKETING_MESSAGES_TRANSPORT,sendEnabled:false};
 if(['newYearSampleChoices','reviewNewYearQueue','stageNewYearQueue','approveNewYearQueue','sendNewYearQueueBatch'].includes(i.action)){
  const line=BROADCAST_LINE.value(),token=BROADCAST_TOKEN.value();
  if(i.action==='sendNewYearQueueBatch'){if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select exact campaign.');return sendNewYearQueueBatch(db,uid,claim,line,i.campaignId,token);}
  if(i.action==='approveNewYearQueue'){
   if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select exact campaign.');
   const head=await db.doc('whatsappBroadcastCampaigns/'+i.campaignId).get();
   if(head.get('audienceKind')!=='exhibition_marketing_v2'||head.get('createdBy')!==uid||head.get('transport')!==MARKETING_MESSAGES_TRANSPORT||!newYearModeReleased(head.get('newYearMode')))return {state:'release_disabled',sendEnabled:false};
   const p=await checked(readExactBroadcastTemplate(token,fetch,head.get('templateId')));if(!newYearStaticWebsite(p)||!(await checked(readMarketingMessagesOnboarding(token,line))).ready)return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};
   return approveNewYearQueue(db,uid,claim,line,i.campaignId,p,i.review);
  }
  if(!['sample','all'].includes(i.mode)||i.action==='newYearSampleChoices'&&i.mode!=='sample'||typeof i.templateId!=='string'||!/^[0-9]{1,64}$/.test(i.templateId)||!Array.isArray(i.mapping)||i.mapping.length!==1||i.mapping[0]?.index!==1||i.mapping[0]?.source!=='exhibition_name')throw new HttpsError('invalid-argument','Exact approved New Year template and variable required.');
  if(i.action==='stageNewYearQueue'&&!newYearModeReleased(i.mode))return {state:'release_disabled',sendEnabled:false};
  const p=await checked(readExactBroadcastTemplate(token,fetch,i.templateId));if(!newYearStaticWebsite(p))return {state:'review_required',reason:'exact_approved_website_template_required',sendEnabled:false};
  const input:NewYearQueueInput={manifest:{audience:i.audience,events:i.events},requestId:i.requestId,templateId:i.templateId,imageId:i.imageId,imageDigest:i.imageDigest,mode:i.mode,...(i.sampleRecipientId?{sampleRecipientId:i.sampleRecipientId}:{}),...(!i.promisedLink&&!i.useRecordedEvidence&&Array.isArray(i.sources)?{physicalSources:i.sources}:{})};
  const mm=await checked(readMarketingMessagesOnboarding(token,line));if(!mm.ready)return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};
  if(i.action==='newYearSampleChoices'){const result=await checked(listNewYearSampleCandidatesCore(db,uid,claim,line,input,p,i.page,i.search??''));return {...result,releaseEnabled:newYearModeReleased('sample'),providerReady:true};}
  if(i.action==='reviewNewYearQueue'){const result=await checked(reviewNewYearQueueCore(db,uid,claim,line,input,p));return {...result,releaseEnabled:newYearModeReleased(input.mode)&&(input.mode==='sample'||('sampleDelivery'in result&&result.sampleDelivery==='verified')),providerReady:true};}
  return stageNewYearQueue(db,uid,claim,line,input,p,i.review);
 }
 if(i.action==='reviewOwnerFutureOffers'||i.action==='recordOwnerFutureOffers'){
  const input={sourceCampaignId:i.sourceCampaignId,manifest:{audience:i.audience,events:i.events},requestId:i.requestId};
  if(i.action==='reviewOwnerFutureOffers')return checked(reviewOwnerFutureOffers(db,uid,claim,BROADCAST_LINE.value(),input));
  return recordOwnerFutureOffers(db,uid,claim,BROADCAST_LINE.value(),input,{digest:i.digest,count:i.count,confirmed:i.confirmed});
 }
 if(['previewApprovedMarketingDescriptor','reviewCustomerMasterOffer','stageCustomerMasterOffer','approveCustomerMasterOffer','sendCustomerMasterOfferBatch'].includes(i.action)){
  const line=BROADCAST_LINE.value(),token=BROADCAST_TOKEN.value();
  if(i.action==='sendCustomerMasterOfferBatch'){if(!NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED)return {state:'release_disabled',attempted:0};if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select exact campaign.');return sendCustomerMasterQueueBatch(db,uid,claim,line,i.campaignId,token);}
  if(i.action==='approveCustomerMasterOffer'){
   if(!NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED)return {state:'release_disabled',sendEnabled:false};if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select exact campaign.');
   const head=await db.doc('whatsappBroadcastCampaigns/'+i.campaignId).get();if(head.get('audienceKind')!=='customer_marketing_v2'||head.get('createdBy')!==uid||head.get('transport')!==MARKETING_MESSAGES_TRANSPORT)return {state:'review_required',reason:'exact_campaign_required',sendEnabled:false};
   const p=await checked(readApprovedMarketingDescriptor(token,head.get('templateId')));if(p.state!=='approved_descriptor'||!('descriptor'in p)||!p.descriptor||!exactNewYearCustomerOfferShape(p.descriptor)||!(await checked(readMarketingMessagesOnboarding(token,line))).ready)return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};
   return approveCustomerMasterQueue(db,uid,claim,line,i.campaignId,p.descriptor,i.review);
  }
  if(typeof i.templateId!=='string'||!/^[0-9]{1,64}$/.test(i.templateId))throw new HttpsError('invalid-argument','Select exact approved template.');
  if(i.action==='stageCustomerMasterOffer'&&!NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED)return {state:'release_disabled',sendEnabled:false};
  const p=await checked(readApprovedMarketingDescriptor(token,i.templateId));if(i.action==='previewApprovedMarketingDescriptor')return p;
  if(p.state!=='approved_descriptor'||!('descriptor'in p)||!p.descriptor||!exactNewYearCustomerOfferShape(p.descriptor))return {state:'review_required',reason:'exact_customer_offer_shape_required',...(p.state==='approved_descriptor'?{descriptor:p.descriptor}:{}),sendEnabled:false};
  if(i.audience!=='customers_all'||(i.cohort!==undefined&&i.cohort!=='verified'&&i.cohort!=='first_contact')||typeof i.requestId!=='string'||!/^[A-Za-z0-9_-]{1,150}$/.test(i.requestId))throw new HttpsError('invalid-argument','Select exact Customer Master audience.');
  const saved=i.savedList;if(saved!==undefined&&(!saved||typeof saved!=='object'||Array.isArray(saved)||Object.keys(saved).sort().join(',')!=='digest,filter,revision'||typeof saved.digest!=='string'||!/^[a-f0-9]{64}$/.test(saved.digest)||typeof saved.revision!=='string'||!/^[a-f0-9]{64}$/.test(saved.revision)||saved.filter?.kind!=='customers'||saved.filter?.excludeBroadcastDate!=='2027-01-01'))throw new HttpsError('invalid-argument','Select exact remaining-customer list.');
   const input:CustomerMasterQueueInput={audience:'customers_all',mode:'all',...(i.cohort==='first_contact'?{cohort:'first_contact' as const}:{}),requestId:i.requestId,templateId:i.templateId,imageId:i.imageId,imageDigest:i.imageDigest,...(saved?{savedList:{filter:saved.filter,revision:saved.revision,digest:saved.digest}}:{})},mm=await checked(readMarketingMessagesOnboarding(token,line));
  if(i.action==='stageCustomerMasterOffer'){if(!mm.ready)return {state:'review_required',reason:'marketing_messages_unavailable',sendEnabled:false};return stageCustomerMasterQueue(db,uid,claim,line,input,p.descriptor,i.review);}
  const result=await checked(reviewCustomerMasterCompleteCore(db,uid,claim,line,input,p.descriptor));let imageReady=false;
  if(typeof i.imageId==='string'&&typeof i.imageDigest==='string')try{const image=await checked(readBroadcastImage(db,i.imageId));imageReady=broadcastImageDigest(image.binding)===i.imageDigest;}catch{/* no provider or file mutation */}
  return {...result,providerReady:mm.ready,imageReady,releaseEnabled:NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED&&result.sampleDelivery==='verified',sendEnabled:false};
 }
 if(i.action==='previewApprovedTemplateDetails'){
  if(typeof i.templateId!=='string'||!/^[0-9]{1,64}$/.test(i.templateId))throw new HttpsError('invalid-argument','Select exact approved template.');
  const token=BROADCAST_TOKEN.value();
  try{const p=await checked(readExactBroadcastTemplate(token,fetch,i.templateId));return {state:'approved_details',templateId:p.templateId,templateName:p.templateName,language:p.language,templatePresentation:p.presentation,buttonType:p.presentation.installationUrl?'URL':'QUICK_REPLY',sendEnabled:false};}
  catch(e){await requireOwner();return {state:'review_required',reason:e instanceof BroadcastTemplateReadError?e.reason:'provider_catalog_unavailable',diagnostic:e instanceof BroadcastTemplateReadError?(e.diagnostic??null):null,sendEnabled:false};}
 }
 if(i.action==='previewCampaignImage')return checked(readBroadcastImagePreview(db,i.imageId));
 if(i.action==='resultRows')return checked(readBroadcastResultRows(db,uid,claim,i));
 if(i.action==='results'){if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select a campaign.');return checked(readBroadcastResults(db,uid,i.campaignId));}
 if(i.action==='list'){
  const data=await db.runTransaction(async tx=>{const [actor,events,legacy,campaigns]=await Promise.all([tx.get(role),tx.get(db.collection('exhibitionEvents').limit(51)),tx.get(db.doc('businessSettings/invoice')),tx.get(db.collection('whatsappBroadcastCampaigns').orderBy('createdAt','desc').limit(25))]);if(!matchingOwner(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
   if(events.size>50)throw new HttpsError('resource-exhausted','Exhibition manifest requires bounded review.');
   const rows=events.docs.map(d=>({id:d.id,eventName:safe(d.get('eventName')),startDate:safe(d.get('startDate')),endDate:safe(d.get('endDate')),revision:rev(d),legacy:false}));const l=legacy.get('activeExhibition');if(l?.enabled===true)rows.push({id:'__legacy_pos_exhibition__',eventName:safe(l.name),startDate:safe(l.startDate),endDate:safe(l.endDate),revision:rev(legacy),legacy:true});
   return {events:rows,campaigns:campaigns.docs.map(d=>({id:d.id,templateName:safe(d.get('templateName')),state:safe(d.get('state')),...(d.get('transport')===MARKETING_MESSAGES_TRANSPORT?{transport:MARKETING_MESSAGES_TRANSPORT}:{}),count:Number(d.get('count')??0),createdAt:Number(d.get('createdAt')??0)})),runtimeEnabled:BROADCAST_RUNTIME_ENABLED,previewEnabled:true};
  },{readOnly:true});await requireOwner();return data;
 }
 if(['reviewCampaign','stageCampaign','approveCampaign','sendCampaignBatch'].includes(i.action)){
  if(['approveCampaign','sendCampaignBatch'].includes(i.action)&&!BROADCAST_RUNTIME_ENABLED)return {state:'release_disabled',sendEnabled:false};
  const line=BROADCAST_LINE.value(),token=BROADCAST_TOKEN.value();
  if(i.action==='sendCampaignBatch'){if(typeof i.campaignId==='string'&&/^[a-f0-9]{64}$/.test(i.campaignId)){const head=await db.doc('whatsappBroadcastCampaigns/'+i.campaignId).get();if(head.get('audienceKind')==='list_marketing_v1')return sendReusableQueueBatch(db,uid,claim,line,i.campaignId,token);if(['exhibition_marketing_v2','customer_marketing_v2'].includes(head.get('audienceKind')))return {state:'release_disabled',attempted:0};}return sendBroadcastQueueBatch(db,uid,claim,i.campaignId,line,token);}
  if(i.action==='approveCampaign'&&(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId)))throw new HttpsError('invalid-argument','Select exact campaign.');
  const approvedHead=i.action==='approveCampaign'?await db.doc('whatsappBroadcastCampaigns/'+String(i.campaignId)).get():null;
  if(approvedHead&&approvedHead.get('createdBy')!==uid)throw new HttpsError('permission-denied','Exact owner campaign required.');
  const selectedId=approvedHead?approvedHead.get('templateId'):i.templateId;
  if(typeof selectedId!=='string'||!/^\d{1,64}$/.test(selectedId))throw new HttpsError('invalid-argument','Select exact approved template.');
  const provider=await readExactBroadcastTemplate(token,fetch,selectedId).catch(async error=>{if(i.action!=='reviewCampaign')throw error;await requireOwner();if(!(error instanceof BroadcastTemplateReadError))return {heldReason:'provider_catalog_unavailable',diagnostic:null};const diagnostic=error.diagnostic??(error.reason==='provider_catalog_request_rejected'?await diagnoseBroadcastTemplate(token,fetch,selectedId):undefined);return {heldReason:error.reason,diagnostic:diagnostic??null};});await requireOwner();
  if('heldReason' in provider)return {state:'review_required',reason:provider.heldReason,diagnostic:provider.diagnostic,count:0,sendEnabled:false};
  if(provider.templateName==='new_year_2027_exhibition_offer'){
   if(i.action!=='reviewCampaign')return {state:'release_disabled',reason:'marketing_messages_bulk_release_pending',sendEnabled:false};
   const presentation=provider.presentation;
   if(!Array.isArray(i.mapping)||i.mapping.length!==1||i.mapping[0]?.index!==1||i.mapping[0]?.source!=='exhibition_name')return {state:'review_required',reason:'exact_template_mapping_and_manifest_required',count:0,sendEnabled:false};
   if(!presentation||presentation.headerType!=='image')return {state:'review_required',reason:'provider_image_header_requires_selection',templatePresentation:presentation,count:0,sendEnabled:false};
   const input:NewYearQueueInput={manifest:{audience:i.audience,events:i.events},requestId:i.requestId,templateId:i.templateId,imageId:typeof i.imageId==='string'?i.imageId:'',imageDigest:typeof i.imageDigest==='string'?i.imageDigest:'',mode:'all',...(!i.promisedLink&&!i.useRecordedEvidence&&Array.isArray(i.sources)?{physicalSources:i.sources}:{})};
   const result=await checked(reviewNewYearCompleteCore(db,uid,claim,line,input,provider));
   let imageReview=result.imageReview;let imageReason='provider_image_header_requires_selection';
   if(!imageReview&&typeof i.imageDigest==='string'&&/^[a-f0-9]{64}$/.test(i.imageDigest)&&typeof i.imageId==='string'){
    imageReason='current_image_unavailable_or_changed';try{const image=await readBroadcastImage(db,i.imageId);if(broadcastImageDigest(image.binding)===i.imageDigest)imageReview={id:image.binding.id,name:image.binding.name,digest:i.imageDigest};}catch{/* Keep current audience counts even if media held. */}
   }
   const mm=result.queueReview?await checked(readMarketingMessagesOnboarding(token,line)):null;
   await requireOwner();return {...result.summary,templatePresentation:presentation,templateName:provider.templateName,imageReady:!!imageReview,...(imageReview?{imageReview}:{imageReason}),websiteButton:presentation.installationUrl?'verified_static_url':'quick_reply_link_not_live',...(result.queueReview?{newYearSendReview:{...result.queueReview,releaseEnabled:newYearModeReleased('all')&&'sampleDelivery'in result.queueReview&&result.queueReview.sampleDelivery==='verified',providerReady:mm?.ready===true},sampleReleaseEnabled:newYearModeReleased('sample')}:{}) ,sendEnabled:false};
  }
  if(i.action==='approveCampaign')return approveBroadcastQueue(db,uid,claim,i.campaignId,i.review,line,provider);
  const input:Parameters<typeof reviewBroadcastQueue>[3]={physical:{manifest:{audience:i.audience,events:i.events},sources:i.sources,...(i.aliasReview?{aliasReview:i.aliasReview}:{}),...(i.promisedLink?{promisedLink:i.promisedLink,...(i.datedRoster===true?{datedRoster:true}:{})}:{})},requestId:i.requestId,templateId:i.templateId,mapping:i.mapping,...(i.imageId!==undefined||i.imageDigest!==undefined?{imageId:i.imageId,imageDigest:i.imageDigest}:{})};
  let recordedEvidenceKey:string|undefined;
  if(i.useRecordedEvidence===true){
   if(i.action==='stageCampaign'&&typeof i.recordedEvidenceKey!=='string')throw new HttpsError('invalid-argument','Exact recorded campaign review required.');
   const scope=await checked(readRecordedBroadcastScope(db,uid,claim,{audience:i.audience,events:i.events},i.recordedEvidenceKey));
   if(scope.state!=='recorded_scope'){if(i.action==='reviewCampaign')return scope;throw new HttpsError('failed-precondition','Campaign review changed.',{reason:'recorded_scope_changed',scopeReason:scope.reason});}
   input.physical=scope.physical;input.selection=scope.requested;input.cohortDigestVersion=2;recordedEvidenceKey=scope.receiptId;
  }
  if(i.action==='reviewCampaign'){const result=await checked(reviewBroadcastQueue(db,uid,claim,input,line,provider).catch(()=>({state:'review_required',reason:'current_roster_or_evidence_read_failed',count:0,sendEnabled:false})));return {...result,...(recordedEvidenceKey?{recordedEvidenceKey}:{})};}
  return stageBroadcastQueue(db,uid,claim,input,line,provider,i.review);
 }
 if(i.action==='previewLegacyAlias')return checked(readCrmLegacyAliasReview(db,uid,{audience:i.audience,events:i.events},i.review));
 if(i.action==='preview')return checked(i.datedRoster===true?readPromisedDatedCounts(db,uid,{manifest:{audience:i.audience,events:i.events},aliasReview:i.aliasReview,datedRoster:true}):readCrmExhibitionRosterCounts(db,uid,{audience:i.audience,events:i.events}));
 if(['previewPhysicalPaper','physicalRosterPage','commitPhysicalPaper','commitPromisedLink'].includes(i.action)){
  // All actions require matching current role claim and active server profile.
  const input={manifest:{audience:i.audience,events:i.events},sources:i.sources,aliasReview:i.aliasReview,...(i.promisedLink?{promisedLink:i.promisedLink,...(i.datedRoster===true?{datedRoster:true}:{})}:{})},line=BROADCAST_LINE.value();
  if(i.action==='previewPhysicalPaper')return checked(previewPhysicalPaper(db,uid,input,line));
  if(i.action==='physicalRosterPage')return checked(readPhysicalPaperRosterPage(db,uid,input,line,i.digest,i.page));
  if(i.action==='commitPromisedLink')return commitPromisedLink(db,uid,claim,input,line,{digest:i.digest,count:i.count,requestId:i.requestId,statementConfirmed:i.statementConfirmed});
  return commitPhysicalPaper(db,uid,claim,input,line,{digest:i.digest,count:i.count,requestId:i.requestId,scopeConfirmed:i.scopeConfirmed,everyListedRowMatched:i.everyListedRowMatched,allKnownOfflineWithdrawalsReviewed:i.allKnownOfflineWithdrawalsReviewed});
 }
 if(i.action==='previewPaperBatch')return checked(previewPaperBatch(db,uid,{manifest:{audience:i.audience,events:i.events},documentRefs:i.documentRefs},BROADCAST_LINE.value()));
 if(i.action==='commitPaperBatch')return commitPaperBatch(db,uid,{manifest:{audience:i.audience,events:i.events},documentRefs:i.documentRefs},BROADCAST_LINE.value(),{digest:i.digest,count:i.count,requestId:i.requestId,confirmed:i.confirmed});
 if(['approve','schedule','send','stagePaperReview'].includes(i.action))return {state:'review_required',reason:'verified_evidence_reader_and_sender_release_required',marketingEligible:0,sendEnabled:false};
 throw new HttpsError('invalid-argument','Unknown Broadcast Centre action.');
});
