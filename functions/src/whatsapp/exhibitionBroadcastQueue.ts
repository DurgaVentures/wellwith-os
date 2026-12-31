/** Bounded private campaign preparation, fresh exact template + owner-attested
 * evidence; runtime OFF independently. No provider POST from staging. */
import {createHash,randomUUID} from 'node:crypto';
import {type Firestore,type Transaction,FieldValue} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readPhysical,readPhysicalSuppression,type PhysicalInput} from './exhibitionBroadcastPhysicalPaperReader.js';
import {exhibitionInstallTemplatePresentation} from './exhibitionInstallTemplateDraft.js';
import {readExactBroadcastTemplate,templateDigestForCampaign,sendExactBroadcastMessage,uploadProviderBroadcastImage,verifyProviderBroadcastImage} from './exhibitionBroadcastProvider.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {sealBroadcastSnapshot,digestBroadcastRecipients,BROADCAST_RUNTIME_ENABLED,BROADCAST_SEND_TTL_MS,validBroadcastSendWindow,canApproveCampaign,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {runBroadcastBatch} from './exhibitionBroadcastRepository.js';
import {crmExhibitionSegment} from './exhibitionBroadcastRosterCounts.js';
import type {RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {readPromisedDatedRoster,readDatedEventWindow} from './exhibitionBroadcastDatedMembers.js';
import {planPromisedLink,PROMISED_LINK_VERSION,PROMISED_LINK_SCOPE} from './exhibitionBroadcastPromisedLink.js';
import {planPhysicalPaperReview} from './exhibitionBroadcastPhysicalPaper.js';
import {readBroadcastImage,broadcastImageDigest,imageRecordStillMatches,type BroadcastImageBinding,type ImageObjectReader,readBroadcastImageObject} from './exhibitionBroadcastImage.js';
import type {PrivateRecipient} from './exhibitionInstallCrossEventReview.js';
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const version=(d:any)=>d.updateTime?rawHash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const normalPhone=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';return x.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,'');};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const active=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
type Provider=Awaited<ReturnType<typeof readExactBroadcastTemplate>>;
type ReviewInput={physical:PhysicalInput;templateId:string;requestId:string;mapping:{index:number;source:string}[];imageId?:string;imageDigest?:string;selection?:RosterManifest;cohortDigestVersion?:2};
type TemplatePresentation=NonNullable<ReturnType<typeof exhibitionInstallTemplatePresentation>>;
type ReviewConfirmation={digest:string;count:number;confirmed:boolean;presentationDigest?:string};
type Prepared={imageBinding?:BroadcastImageBinding;presentation:TemplatePresentation;campaign:Campaign;rows:RecipientRecord[];digest:string;missing:number;ties:number;proofCount:number;reviewedInput:ReviewInput};
const held=(reason:string)=>({state:'review_required' as const,reason,count:0,sendEnabled:false});
const bounded=(x:ReviewInput)=>!!x&&id(x.requestId)&&/^\d{1,64}$/.test(x.templateId)&&Array.isArray(x.mapping)&&x.mapping.length===1&&x.mapping[0]?.index===1&&x.mapping[0]?.source==='exhibition_name'&&!!x.physical;
const proofCollection=(promised:boolean)=>promised?'whatsappBroadcastPromisedLinkEvidence':'whatsappBroadcastPhysicalPaperEvidence';
const receiptCollection=(promised:boolean)=>promised?'whatsappBroadcastPromisedLinkReceipts':'whatsappBroadcastPhysicalPaperReceipts';
const validReceipt=(receipt:any,uid:string,promised:boolean)=>!!receipt&&receipt.uid===uid&&(promised?receipt.source==='owner-attested-promised-app-link'&&receipt.independentPaperInspection===false&&receipt.offlineWithdrawalsIndependentlyReviewed===false:receipt.source==='owner-attested-physical-paper');
const validProofFlags=(v:any,promised:boolean)=>promised?v.source==='owner-attested-promised-app-link'&&v.scope===PROMISED_LINK_SCOPE&&v.attestationVersion===PROMISED_LINK_VERSION&&v.ownerAttestedPromisedLink===true:v.source==='owner-attested-physical-paper'&&v.ownerAttestedEveryListedRowMatched===true&&v.ownerAttestedExplicitMarketingScope===true&&v.ownerAttestedKnownOfflineWithdrawalsReviewed===true;
async function prepare(db:Firestore,tx:Transaction,uid:string,claim:string,input:ReviewInput,line:string,provider:Provider,now:number,imageReader:ImageObjectReader):Promise<Prepared|null>{
 if(provider.templateName==='new_year_2027_exhibition_offer'&&input.physical?.promisedLink)return null;
 if(!bounded(input)||input.templateId!==provider.templateId||!active((await tx.get(db.doc('users/'+uid))).data(),claim))return null;
 const presentation=provider.presentation;if(!presentation)return null;
 let imageBinding:BroadcastImageBinding|undefined;if(presentation.headerType==='image'){if(!id(input.imageId)||!hex(input.imageDigest))return null;const source=await readBroadcastImage(db,input.imageId,imageReader);if(broadcastImageDigest(source.binding)!==input.imageDigest||!imageRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+source.binding.id)),source.binding))return null;imageBinding=source.binding;}else if(input.imageId||input.imageDigest)return null;
 const fresh=await readPhysical(db,tx,uid,input.physical,line);if(fresh.preview.state!=='review_only'||!fresh.proofs.length)return null;
 let selectedProofs:(typeof fresh.proofs)[number][]=fresh.proofs;
 if(input.selection){const selected=input.selection;if(!input.physical.promisedLink||!['exhibitions_all','exhibitions_selected'].includes(selected.audience)||!Array.isArray(selected.events)||!selected.events.length||selected.events.length>input.physical.manifest.events.length||new Set(selected.events.map(e=>e.id)).size!==selected.events.length||selected.events.some(e=>!input.physical.manifest.events.some(x=>x.id===e.id&&x.revision===e.revision))||selected.audience==='exhibitions_all'&&selected.events.length!==input.physical.manifest.events.length)return null;
  if(selected.audience==='exhibitions_selected'){const ids=new Set(selected.events.map(e=>e.id));selectedProofs=fresh.proofs.filter(p=>ids.has(p.eventId));}
 }
 if(!selectedProofs.length)return null;
 const promised=!!input.physical.promisedLink;const docs=await tx.getAll(...selectedProofs.map(p=>db.doc(proofCollection(promised)+'/'+p.digest)));
 const uniqueReceipts=[...new Set(docs.filter(d=>d.exists&&id(d.get('receiptId'))).map(d=>d.get('receiptId') as string))];
 const receipts=uniqueReceipts.length?await tx.getAll(...uniqueReceipts.map(r=>db.doc(receiptCollection(promised)+'/'+r))):[];
 const receiptMap=new Map(receipts.map(r=>[r.id,r.data()]));
 const eventDocs=await tx.getAll(...[...new Set(selectedProofs.map(p=>p.eventId))].map(eventId=>db.doc('exhibitionEvents/'+eventId))),eventMap=new Map(eventDocs.map(d=>[d.id,d.data()]));
 const recipients=new Map<string,{p:PrivateRecipient;end:string;start:string}[]>();let missing=0;
 for(let j=0;j<selectedProofs.length;j++){
  const p=selectedProofs[j],v=docs[j].data(),receipt=receiptMap.get(v?.receiptId),e=eventMap.get(p.eventId);
  if(!v||!validReceipt(receipt,uid,promised)||v.source!==p.source||v.digest!==p.digest||v.ownerUid!==uid||v.customerId!==p.customerId||v.mobile!==p.mobile||v.eventId!==p.eventId||v.eventRevision!==p.eventRevision||v.scope!==p.scope||v.scopeTextDigest!==p.scopeTextDigest||v.rosterBinding!==p.rosterBinding||!validProofFlags(v,promised)||!e||typeof e.eventName!=='string'||typeof e.endDate!=='string'||typeof e.startDate!=='string'){missing++;continue;}
  const group=recipients.get(p.mobile)??[];group.push({p:{mobile:p.mobile,customerId:p.customerId,eventId:p.eventId,eventRevision:p.eventRevision,eventLabel:e.eventName,evidenceDigest:[p.digest]},end:e.endDate,start:e.startDate});recipients.set(p.mobile,group);
 }
 let ties=0;const chosen:PrivateRecipient[]=[];
 for(const g of recipients.values()){g.sort((a,b)=>b.end.localeCompare(a.end)||b.start.localeCompare(a.start));if(new Set(g.map(x=>x.p.customerId)).size!==1||g.length>1&&g[0].end===g[1].end&&g[0].start===g[1].start){ties++;continue;}chosen.push(g[0].p);}
 if(!chosen.length)return null;
 // Version 2 is server-selected only for recorded-evidence scope. A held
 // customer's unrelated change must not invalidate the exact reviewed cohort.
 // Each included recipient still binds its complete current proof/history;
 // any new/removal/changed eligible proof changes rosterDigest below.
 const manifestTuple=(m:RosterManifest)=>[m.audience,m.events.map(e=>[e.id,e.revision]).sort((a,b)=>a[0].localeCompare(b[0]))];
 const alias=input.physical.aliasReview,manifestDigest=input.cohortDigestVersion===2&&input.selection&&input.physical.promisedLink
  ?hash(['recorded-exact-cohort-v2',manifestTuple(input.physical.manifest),alias?[alias.legacyRevision,alias.targetId,alias.targetRevision,alias.confirmed]:null,manifestTuple(input.selection),input.physical.promisedLink.version,input.physical.promisedLink.sourceReferences,input.physical.datedRoster===true,imageBinding?broadcastImageDigest(imageBinding):null])
  :hash([input.physical.manifest,input.physical.aliasReview??null,fresh.preview.digest,...(input.selection?[input.selection]:[]),...(imageBinding?[broadcastImageDigest(imageBinding)]:[])]);
 const {campaign:sealed,rows}=sealBroadcastSnapshot({uid,requestId:input.requestId,templateId:provider.templateId,templateName:provider.templateName,language:provider.language,templateDigest:input.cohortDigestVersion===2?provider.semanticTemplateDigest:provider.templateDigest,manifestDigest,accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line,now,recipients:chosen});
 const campaign=input.cohortDigestVersion===2?{...sealed,templateDigestVersion:2 as const}:sealed;
 return {presentation,...(imageBinding?{imageBinding}:{}),campaign,rows,digest:hash(input.cohortDigestVersion===2?[uid,campaign.id,campaign.rosterDigest,campaign.manifestDigest,campaign.templateDigest]:[uid,campaign.id,campaign.rosterDigest,campaign.manifestDigest,campaign.templateDigest,missing,ties]),missing,ties,proofCount:selectedProofs.length,reviewedInput:input};
}
const cleanInput=(input:ReviewInput)=>({...(input.cohortDigestVersion===2?{cohortDigestVersion:2 as const}:{}),...(input.selection?{selection:{audience:input.selection.audience,events:input.selection.events.map(e=>({id:e.id,revision:e.revision}))}}:{}),...(input.imageId&&input.imageDigest?{imageId:input.imageId,imageDigest:input.imageDigest}:{}),requestId:input.requestId,templateId:input.templateId,mapping:[{index:1,source:'exhibition_name'}],physical:{manifest:{audience:input.physical.manifest.audience,events:input.physical.manifest.events.map(e=>({id:e.id,revision:e.revision}))},sources:input.physical.sources.map(s=>({eventId:s.eventId,eventRevision:s.eventRevision,sourceLocation:s.sourceLocation,batchReference:s.batchReference,captureStartDate:s.captureStartDate,captureEndDate:s.captureEndDate,exactScopeText:s.exactScopeText})),...(input.physical.aliasReview?{aliasReview:{legacyRevision:input.physical.aliasReview.legacyRevision,targetId:input.physical.aliasReview.targetId,targetRevision:input.physical.aliasReview.targetRevision,confirmed:true}}:{}),...(input.physical.promisedLink?{promisedLink:{version:input.physical.promisedLink.version,sourceReferences:[...input.physical.promisedLink.sourceReferences]},...(input.physical.datedRoster===true?{datedRoster:true}:{})}:{})}});
const safe=(p:Prepared)=>({state:'campaign_review' as const,digest:p.digest,id:p.campaign.id,count:p.campaign.count,missingEvidenceRows:p.missing,ambiguousRecentCustomers:p.ties,proofRowsReviewed:p.proofCount,templateName:p.campaign.templateName,installationUrl:p.presentation.installationUrl,templatePresentation:p.presentation,presentationDigest:p.campaign.templateDigest,...(p.imageBinding?{imageReview:{id:p.imageBinding.id,name:p.imageBinding.name,digest:broadcastImageDigest(p.imageBinding)}}:{}),sendEnabled:false});
export async function reviewBroadcastQueue(db:Firestore,uid:string,claim:string,input:ReviewInput,line:string,provider:Provider,imageReader:ImageObjectReader=readBroadcastImageObject){
 if(!bounded(input))return held('exact_template_mapping_and_manifest_required');
 if(provider.templateName==='new_year_2027_exhibition_offer'&&input.physical?.promisedLink)return held('new_year_marketing_permission_review_required');
 const presentation=provider.presentation;if(presentation?.headerType==='image'&&(!id(input.imageId)||!hex(input.imageDigest)))return {...held('provider_image_header_requires_selection'),templatePresentation:presentation};
 const p=await db.runTransaction(tx=>prepare(db,tx,uid,claim,input,line,provider,Date.now(),imageReader),{readOnly:true}).catch(error=>{if(error instanceof HttpsError&&['Choose a registered JPG or PNG image.','Registered image is unavailable.','Registered image object is unavailable.','Registered image bytes or metadata changed.'].includes(error.message))return {imageUnavailable:true as const};throw error;});if(p&&'imageUnavailable' in p)return held('current_image_unavailable_or_changed');return p?safe(p):held('current_attested_evidence_or_template_required');
}
export async function stageBroadcastQueue(db:Firestore,uid:string,claim:string,input:ReviewInput,line:string,provider:Provider,review:ReviewConfirmation,imageReader:ImageObjectReader=readBroadcastImageObject){
 if(!bounded(input)||!review||review.confirmed!==true||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>400)throw new HttpsError('invalid-argument','Exact campaign review required.');
 const campaignId=createHash('sha256').update(uid+':'+input.requestId).digest('hex'),ref=db.doc('whatsappBroadcastCampaigns/'+campaignId);
 return db.runTransaction(async tx=>{
  const [actor,old]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);
  if(!active(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(old.exists){if(old.get('createdBy')!==uid||old.get('reviewDigest')!==review.digest||old.get('count')!==review.count)throw new HttpsError('failed-precondition','Campaign request already used.');return {state:old.get('state'),id:campaignId,count:old.get('count'),duplicate:true,sendEnabled:false};}
  const p=await prepare(db,tx,uid,claim,input,line,provider,Date.now(),imageReader);
  if(!p)throw new HttpsError('failed-precondition','Campaign review changed.',{reason:'current_exact_scope_unavailable'});
  if(p.presentation.expanded&&review.presentationDigest!==p.campaign.templateDigest)throw new HttpsError('failed-precondition','Campaign review changed.',{reason:'approved_template_presentation_changed'});
  if(p.campaign.count!==review.count)throw new HttpsError('failed-precondition','Campaign review changed.',{reason:'eligible_recipient_count_changed'});
  if(p.digest!==review.digest)throw new HttpsError('failed-precondition','Campaign review changed.',{reason:'eligible_recipient_or_scope_changed'});
  tx.create(ref,{...p.campaign,state:'review',reviewDigest:p.digest,templatePresentation:p.presentation,...(p.imageBinding?{imageBinding:p.imageBinding}:{}),reviewInput:cleanInput(p.reviewedInput),sealedAt:FieldValue.serverTimestamp()});
  for(const row of p.rows)tx.create(ref.collection('recipients').doc(row.recipientId),row);
  return {state:'review',id:campaignId,count:p.campaign.count,duplicate:false,sendEnabled:false};
 });
}
export async function approveBroadcastQueue(db:Firestore,uid:string,claim:string,id:string,review:ReviewConfirmation,line:string,provider:Provider,imageReader:ImageObjectReader=readBroadcastImageObject){
 if(!BROADCAST_RUNTIME_ENABLED)return held('sender_release_disabled');
 return approveBroadcastQueueCore(db,uid,claim,id,review,line,provider,imageReader);
}
async function approveBroadcastQueueCore(db:Firestore,uid:string,claim:string,id:string,review:ReviewConfirmation,line:string,provider:Provider,imageReader:ImageObjectReader){
 if(!hex(id)||!review||!hex(review.digest)||review.confirmed!==true)throw new HttpsError('invalid-argument','Exact campaign confirmation required.');
 const ref=db.doc('whatsappBroadcastCampaigns/'+id);
 return db.runTransaction(async tx=>{
  const [actor,head,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(401))]);
  if(!active(actor.data(),claim)||head.get('createdBy')!==uid||head.get('reviewDigest')!==review.digest||head.get('count')!==review.count)throw new HttpsError('permission-denied','Campaign confirmation mismatch.');
  if(head.get('state')==='approved')return {state:'approved',id,duplicate:true};
  const p=await prepare(db,tx,uid,claim,head.get('reviewInput'),line,provider,Date.now(),imageReader);const approvedAtMs=Date.now();
  if(!p||p.digest!==review.digest||p.presentation.expanded&&review.presentationDigest!==p.campaign.templateDigest||!canApproveCampaign(head.data() as Campaign,rows.docs.map(d=>d.data() as RecipientRecord),p.campaign,uid,approvedAtMs,true))throw new HttpsError('failed-precondition','Campaign expired or changed.');
  tx.update(ref,{state:'approved',approvedBy:uid,approvedAt:FieldValue.serverTimestamp(),approvedAtMs,sendUntil:approvedAtMs+BROADCAST_SEND_TTL_MS});return {state:'approved',id,duplicate:false};
 });
}
export async function sendBroadcastQueueBatch(db:Firestore,uid:string,claim:string,id:string,line:string,token:string,fetcher=fetch,imageReader:ImageObjectReader=readBroadcastImageObject){
 if(!BROADCAST_RUNTIME_ENABLED)return {state:'release_disabled',attempted:0};
 return sendBroadcastQueueBatchCore(db,uid,claim,id,line,token,fetcher,imageReader);
}
/** Only called via gated wrapper in production. Current full roster reverify
 * each attempt is safe but read-budget must be reviewed prior to activation. */
async function sendBroadcastQueueBatchCore(db:Firestore,uid:string,claim:string,id:string,line:string,token:string,fetcher:typeof fetch,imageReader:ImageObjectReader){
 if(!hex(id)||!/^\d{1,64}$/.test(line)||!active((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization required.');
 const head=await db.doc('whatsappBroadcastCampaigns/'+id).get();if(head.get('createdBy')!==uid||head.get('approvedBy')!==uid||head.get('state')!=='approved'||head.get('phoneNumberId')!==line)throw new HttpsError('failed-precondition','Approved campaign required.');
 if(!validBroadcastSendWindow(head.data() as Campaign,Date.now())){
  // Expired queue never contacts provider. Close only untouched queued rows.
  await db.runTransaction(async tx=>{const [actor,current,pending]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(head.ref),tx.get(head.ref.collection('recipients').where('state','==','queued').limit(401))]);if(!active(actor.data(),claim)||current.get('createdBy')!==uid||current.get('approvedBy')!==uid||current.get('state')!=='approved'||validBroadcastSendWindow(current.data() as Campaign,Date.now())||pending.size>400)throw new HttpsError('failed-precondition','Expired campaign review changed.');for(const row of pending.docs)tx.update(row.ref,{state:'held'});tx.update(head.ref,{state:'stopped',stopReason:'approved_send_window_expired',stoppedAt:FieldValue.serverTimestamp()});});
  return {state:'processed',attempted:0,remainingQueued:false,expired:true};
 }
 const provider=await readExactBroadcastTemplate(token,fetcher),input=head.get('reviewInput') as ReviewInput;
 if(templateDigestForCampaign(provider,head.data() as Campaign)!==head.get('templateDigest')||provider.templateId!==head.get('templateId'))throw new HttpsError('failed-precondition','Approved template changed.');
 const lease=db.doc('whatsappBroadcastWorkerLeases/'+rawHash(line)),leaseToken=randomUUID(),leaseUntil=Date.now()+10*60*1000;
 const acquired=await db.runTransaction(async tx=>{const [actor,current]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(lease)]);if(!active(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');if(Number(current.get('until')??0)>Date.now())return false;tx.set(lease,{token:leaseToken,until:leaseUntil,campaignId:id,uid});return true;});
 if(!acquired)return {state:'busy',attempted:0,remainingQueued:true};
 try{
  const presentation=provider.presentation;if(!presentation)throw new HttpsError('failed-precondition','Approved template changed.');
  let providerImage:{id:string;binding:BroadcastImageBinding}|undefined;
  if(presentation.headerType==='image'){
   const image=await readBroadcastImage(db,input.imageId,imageReader),binding=head.get('imageBinding') as BroadcastImageBinding;
   if(!binding||broadcastImageDigest(image.binding)!==input.imageDigest||broadcastImageDigest(binding)!==input.imageDigest)throw new HttpsError('failed-precondition','Approved campaign image changed.');
   const current=await db.runTransaction(async tx=>{const [actor,c,l,m]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(head.ref),tx.get(lease),tx.get(db.doc('whatsappMedia/'+binding.id))]);
    if(!active(actor.data(),claim)||c.get('createdBy')!==uid||c.get('approvedBy')!==uid||!validBroadcastSendWindow(c.data() as Campaign,Date.now())||l.get('token')!==leaseToken||!imageRecordStillMatches(m,binding)||broadcastImageDigest(c.get('imageBinding'))!==input.imageDigest)throw new HttpsError('failed-precondition','Approved campaign image review changed.');
    const stored=c.get('providerImageId');if(typeof stored==='string'&&/^\d{1,64}$/.test(stored)&&c.get('providerImageUploadState')==='ready')return stored;
    if(c.get('providerImageUploadState')!==undefined)throw new HttpsError('failed-precondition','Prior image upload was not verified. No message attempted.');
    tx.update(head.ref,{providerImageUploadState:'uploading'});return null;
   });
   if(current){providerImage={id:current,binding};if(!await verifyProviderBroadcastImage(token,line,providerImage,fetcher))throw new HttpsError('failed-precondition','Approved provider image unavailable.');}
   else{
    providerImage=await uploadProviderBroadcastImage(token,line,image,fetcher);
    const uploadedId=providerImage.id;await db.runTransaction(async tx=>{const [actor,c,l,m]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(head.ref),tx.get(lease),tx.get(db.doc('whatsappMedia/'+binding.id))]);
     if(!active(actor.data(),claim)||c.get('createdBy')!==uid||c.get('approvedBy')!==uid||!validBroadcastSendWindow(c.data() as Campaign,Date.now())||l.get('token')!==leaseToken||!imageRecordStillMatches(m,binding)||c.get('providerImageUploadState')!=='uploading'||broadcastImageDigest(c.get('imageBinding'))!==input.imageDigest)throw new HttpsError('failed-precondition','Image upload could not be bound to approved campaign.');
     tx.update(head.ref,{providerImageUploadState:'ready',providerImageId:uploadedId});
    });
   }
  }else if(input.imageId||head.get('imageBinding'))throw new HttpsError('failed-precondition','Unexpected campaign image.');
  // Full bounded identity/source membership snapshot once per batch, never
  // per recipient. Each claim then rechecks own exact identity, STOP, event
  // version, proof, receipt and the live batch lease before its single POST.
  const roster=await db.runTransaction(tx=>readPromisedDatedRoster(db,tx,uid,input.physical),{readOnly:true});
  if(roster.counts.state!=='counts_only'||roster.counts.legacyMappingRequired||roster.members.length>400)throw new HttpsError('failed-precondition','Current roster requires review.');
  const members=new Map(roster.members.map(m=>[m.eventId+':'+m.customerId+':'+m.mobile,m])),events=new Map(roster.events.map(e=>[e.id,e]));
  const reverify=async(tx:Transaction,c:Campaign,r:RecipientRecord)=>{
   if(!validBroadcastSendWindow(c,Date.now())||c.createdBy!==uid||c.phoneNumberId!==line||c.templateDigest!==templateDigestForCampaign(provider,c)||r.evidenceDigest.length!==1)return false;
   if(providerImage){const bound=c as Campaign&{imageBinding?:BroadcastImageBinding;providerImageId?:string;providerImageUploadState?:string};if(!bound.imageBinding||bound.providerImageId!==providerImage.id||bound.providerImageUploadState!=='ready'||broadcastImageDigest(bound.imageBinding)!==broadcastImageDigest(providerImage.binding)||!imageRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+providerImage.binding.id)),providerImage.binding))return false;}
   const promised=!!input.physical.promisedLink,m=members.get(r.eventId+':'+r.customerId+':'+r.mobile),event=events.get(r.eventId),source=input.physical.sources.find(s=>s.eventId===r.eventId);if(!m||!event||!promised&&!source||!m.active||event.revision!==r.eventRevision)return false;
   const [work,actor,customer,eventDoc,evidence,settings,...duplicates]=await Promise.all([tx.get(lease),tx.get(db.doc('users/'+uid)),tx.get(db.doc('customers/'+r.customerId)),tx.get(db.doc('exhibitionEvents/'+r.eventId)),tx.get(db.doc(proofCollection(promised)+'/'+r.evidenceDigest[0])),tx.get(db.doc('businessSettings/invoice')),...['mobile','mobileNormalized','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',[r.mobile,'91'+r.mobile,'+91'+r.mobile,'0'+r.mobile]).limit(3)))]);
   if(work.get('token')!==leaseToken||Number(work.get('until'))<Date.now()+60000||!active(actor.data(),claim)||!customer.exists||customer.get('status')!=='active'||!crmExhibitionSegment({id:customer.id,mobile:customer.get('mobile'),...customer.data()})||normalPhone(customer.get('mobile'))!==r.mobile||customer.get('mobileNormalized')!==undefined&&customer.get('mobileNormalized')!==''&&normalPhone(customer.get('mobileNormalized'))!==r.mobile||String(customer.get('name')??'').slice(0,150)!==m.name||version(eventDoc)!==r.eventRevision||duplicates.some(q=>q.size>=3||q.docs.some(d=>d.id!==r.customerId)))return false;
   if(input.physical.aliasReview&&version(settings)!==input.physical.aliasReview.legacyRevision)return false;
   const v=evidence.data();if(!v||v.digest!==r.evidenceDigest[0]||v.ownerUid!==uid||v.customerId!==r.customerId||v.mobile!==r.mobile||v.eventId!==r.eventId||v.eventRevision!==r.eventRevision||!validProofFlags(v,promised)||!idOfReceipt(v.receiptId))return false;
   if('datedWindowDigest' in m){const window=await readDatedEventWindow(db,tx);if(!promised||input.physical.datedRoster!==true||!window||window.digest!==m.datedWindowDigest)return false;}
   const membership=m.membershipSource;if(!membership||! /^(exhibitionCaptures|sales|customers)\/[^/]+$/.test(membership.path)||!hex(membership.revision)||version(await tx.get(db.doc(membership.path)))!==membership.revision)return false;
   const bindings=(m as typeof m&{rosterBindingSources?:{path:string;revision:string}[]}).rosterBindingSources??[];if(bindings.length){if(bindings.length>20||bindings.some(b=>! /^(exhibitionCaptures|sales)\/[^/]+$/.test(b.path)||!hex(b.revision)))return false;const sourceDocs=await tx.getAll(...bindings.map(b=>db.doc(b.path)));if(sourceDocs.some((d,i)=>version(d)!==bindings[i].revision))return false;}
   const receipt=await tx.get(db.doc(receiptCollection(promised)+'/'+v.receiptId));if(!validReceipt(receipt.data(),uid,promised))return false;
   const check=await readPhysicalSuppression(db,tx,{customerId:r.customerId,mobile:r.mobile},line),fresh=promised?planPromisedLink(uid,roster.events,input.physical.promisedLink!,[m],[check],true):planPhysicalPaperReview(uid,[event],[source!],[m],[check],true);
   return fresh.preview.state==='review_only'&&fresh.proofs.length===1&&fresh.proofs[0].digest===r.evidenceDigest[0];
  };
  const result=await runBroadcastBatch(db,id,reverify,(c,r)=>sendExactBroadcastMessage(token,c,r,fetcher,()=>db.runTransaction(tx=>reverify(tx,c,r),{readOnly:true}),providerImage));
  const remaining=await db.collection('whatsappBroadcastCampaigns/'+id+'/recipients').where('state','==','queued').limit(1).get();
  return {...result,remainingQueued:!remaining.empty};
 }finally{await db.runTransaction(async tx=>{const current=await tx.get(lease);if(current.get('token')===leaseToken)tx.delete(lease);});}
}
const idOfReceipt=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
