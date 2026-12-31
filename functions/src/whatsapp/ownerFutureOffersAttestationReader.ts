/** Exact owner-attested expansion of consent for the prior signed-paper
 * cohort, without inventing paper wording, location, dates or an inspection.
 * User can review counts, then click one explicit source-bound record action.
 * No provider request or campaign/send mutation anywhere in this module.
 */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {digestBroadcastRecipients,BROADCAST_SEND_TTL_MS,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {EXHIBITION_INSTALL_TEMPLATE} from './exhibitionInstallTemplateDraft.js';
import {planOwnerFutureOffers,ownerFutureOfferReceiptId,OWNER_FUTURE_OFFERS_SOURCE,OWNER_FUTURE_OFFERS_STATEMENT,type OwnerFutureCandidate,type PriorReceipt} from './ownerFutureOffersAttestationModel.js';
import {PROMISED_LINK_SCOPE,PROMISED_LINK_VERSION,PROMISED_LINK_STATEMENT,validPromisedLink} from './exhibitionBroadcastPromisedLink.js';
import {readNewYearExhibitionAudienceCore} from './newYearExhibitionAudience.js';
import type {RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {grantKey,reusableGrantValid,type Grant,type GrantReceipt} from './reusableBroadcastModel.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
// Explicit owner record action only; all campaign and sender gates unchanged.
export const OWNER_FUTURE_OFFERS_WRITES_ENABLED=true;
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hash=(v:unknown)=>rawHash(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const phone=(v:unknown)=>typeof v==='string'&&/^[6-9]\d{9}$/.test(v);
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const fail=(s:string):never=>{throw new HttpsError('failed-precondition',s);};
const grants='whatsappReusableMarketingGrants',receipts='whatsappReusableMarketingScopeReceipts';
export type FutureOfferAttestationInput={sourceCampaignId:string;manifest:RosterManifest;requestId:string};
export type FutureOfferAttestationReview={digest:string;count:number;confirmed:boolean};
const exactRefs=(a:unknown,b:unknown)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify(a)===JSON.stringify(b);
function validPriorRow(c:Campaign,r:RecipientRecord){
 return !!r&&!r.listBinding&&!('newYearBinding'in r)&&id(r.customerId)&&phone(r.mobile)&&id(r.eventId)&&hex(r.eventRevision)&&hex(r.recipientHash)&&r.recipientHash===rawHash('91'+r.mobile)&&hex(r.recipientId)&&r.recipientId===rawHash(c.id+':'+r.recipientHash)&&Array.isArray(r.evidenceDigest)&&r.evidenceDigest.length===1&&hex(r.evidenceDigest[0]);
}
async function priorSource(db:Firestore,tx:Transaction,uid:string,line:string,sourceCampaignId:string){
 if(!hex(sourceCampaignId))return null;
 const ref=db.doc('whatsappBroadcastCampaigns/'+sourceCampaignId),[head,rows]=await Promise.all([tx.get(ref),tx.get(ref.collection('recipients').limit(401))]);
 const c=head.data() as Campaign|undefined,attestation=head.get('reviewInput.physical.promisedLink');
 if(!c||c.id!==sourceCampaignId||c.createdBy!==uid||head.get('approvedBy')!==uid||!['approved','stopped'].includes(c.state)||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.phoneNumberId!==line||c.templateName!==EXHIBITION_INSTALL_TEMPLATE.name||c.language!==EXHIBITION_INSTALL_TEMPLATE.language||c.audienceKind!==undefined||c.transport!==undefined||!validPromisedLink(attestation)||!hex(c.rosterDigest)||!hex(c.manifestDigest)||!hex(c.templateDigest)||!hex(head.get('reviewDigest'))||!Number.isSafeInteger(c.approvedAtMs)||c.approvedAtMs!<c.createdAt||c.approvedAtMs!>=c.expiresAt||c.sendUntil!==c.approvedAtMs!+BROADCAST_SEND_TTL_MS||!Number.isSafeInteger(c.count)||c.count<1||c.count>400||rows.size!==c.count)return null;
 const all=rows.docs.map(d=>d.data() as RecipientRecord);
 if(all.some((r,i)=>!validPriorRow(c,r)||rows.docs[i].id!==r.recipientId)||new Set(all.map(r=>r.customerId)).size!==all.length||new Set(all.map(r=>r.mobile)).size!==all.length||digestBroadcastRecipients(all)!==c.rosterDigest)return null;
 return {c,rows:all,attestation};
}
async function prepare(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,input:FutureOfferAttestationInput){
 if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Active owner required.');
 if(!input||!id(input.requestId)||!hex(input.sourceCampaignId)||!/^\d{1,64}$/.test(line))return null;
 const source=await priorSource(db,tx,uid,line,input.sourceCampaignId);if(!source)return null;
 const current=await readNewYearExhibitionAudienceCore(db,tx,uid,claim,line,{manifest:input.manifest,requestId:input.requestId});
 if(current.summary.state!=='new_year_audience_review')return null;
 const sourceMap=new Map(source.rows.map(r=>[r.customerId+':'+r.mobile,r])),priorReceipts=new Map<string,PriorReceipt>(),rows:OwnerFutureCandidate[]=[];
 const summary={state:'owner_future_offers_review' as const,sourceCampaignId:source.c.id,previousReviewedCustomers:source.c.count,currentVerifiedPurchasers:current.attestationCandidates.length,matchedPrior:0,eligibleToRecord:0,alreadyRecorded:0,noExactPriorMatch:0,priorEvidenceHeld:0,providerHeld:0,conflictingGrantHeld:0,identityHeld:current.summary.identityHeld,purchaseHeld:current.summary.purchaseHeld,suppressed:current.summary.suppressed,historyHeld:current.summary.historyHeld,unmatchedExhibitionRecords:current.summary.unmatchedExhibitionRecords,statement:OWNER_FUTURE_OFFERS_STATEMENT,independentPaperInspection:false as const,offlineWithdrawalsIndependentlyReviewed:false as const,sendEnabled:false as const,phonesExposed:false as const,writeEnabled:OWNER_FUTURE_OFFERS_WRITES_ENABLED};
 for(let i=0;i<current.attestationCandidates.length;i+=20){const chunk=current.attestationCandidates.slice(i,i+20);
  const results=await Promise.all(chunk.map(async x=>{
   const m=x.member,prior=sourceMap.get(m.customerId+':'+m.mobile);
   // Current exact event and identity must still be the same previously
   // sealed recipient. Date/name corrections require explicit separate proof.
   if(!prior||prior.eventId!==m.eventId||prior.eventRevision!==m.eventRevision)return {held:'noExactPriorMatch' as const};
   const proof=await tx.get(db.doc('whatsappBroadcastPromisedLinkEvidence/'+prior.evidenceDigest[0])),v=proof.data();
   if(!v||v.digest!==prior.evidenceDigest[0]||v.ownerUid!==uid||v.source!=='owner-attested-promised-app-link'||v.scope!==PROMISED_LINK_SCOPE||v.attestationVersion!==PROMISED_LINK_VERSION||v.ownerAttestedPromisedLink!==true||typeof v.reviewedAt?.toMillis!=='function'||v.customerId!==m.customerId||v.mobile!==m.mobile||v.eventId!==m.eventId||v.eventRevision!==m.eventRevision||!hex(v.manifestDigest)||!hex(v.receiptId)||!exactRefs(v.sourceReferences,source.attestation.sourceReferences)||v.scopeTextDigest!==hash([PROMISED_LINK_STATEMENT,PROMISED_LINK_VERSION,source.attestation.sourceReferences]))return {held:'priorEvidenceHeld' as const};
   const receipt=await tx.get(db.doc('whatsappBroadcastPromisedLinkReceipts/'+v.receiptId)),r=receipt.data();
   if(!r||r.uid!==uid||r.source!=='owner-attested-promised-app-link'||r.statement!==PROMISED_LINK_STATEMENT||r.independentPaperInspection!==false||r.offlineWithdrawalsIndependentlyReviewed!==false||!hex(r.digest)||!Number.isSafeInteger(r.count)||r.count<1||r.count>400||!Number.isSafeInteger(r.recorded)||r.recorded<0||r.recorded>r.count||typeof r.reviewedAt?.toMillis!=='function'||!exactRefs(r.sourceReferences,v.sourceReferences))return {held:'priorEvidenceHeld' as const};
   const variants=[m.mobile,'91'+m.mobile,'+91'+m.mobile,'0'+m.mobile];
   const [g,...duplicates]=await Promise.all([tx.get(db.doc(grants+'/'+grantKey(line,m.customerId,m.mobile))),...['mobile','mobileNormalized','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',variants).limit(3)))]);
   if(duplicates.some(q=>q.size>=3||q.docs.some(d=>d.id!==m.customerId)))return {held:'identityHeld' as const};
   const identity={customerId:m.customerId,mobile:m.mobile,customerRevision:x.customerRevision,sourceHeld:false};
   if(g.exists){
    const grant=g.data() as Grant|undefined;if(!grant||!hex(grant.receiptId))return {held:'conflictingGrantHeld' as const,matched:true};
    const existing=await tx.get(db.doc(receipts+'/'+grant.receiptId));
    return {held:reusableGrantValid(grant,existing.data() as GrantReceipt|undefined,identity,line)?'alreadyRecorded' as const:'conflictingGrantHeld' as const,matched:true};
   }
   // The permission record never overrides previous provider limits/unknown
   // acceptance. Prior delivery or exact allowed outcome must still be true.
   const permittedPrior=prior.state==='delivered'||prior.state==='read'||prior.state==='failed'&&[131042,131016,132000,132001,132012,132015,132016,131053,131005,131047].includes(prior.errorCode??0);
   if(!permittedPrior||!hex(prior.attemptId)||(['delivered','read'].includes(prior.state)&&(typeof prior.providerMessageId!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(prior.providerMessageId))))return {held:'providerHeld' as const,matched:true};
   const invitation=await tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+rawHash(line+':'+source.c.templateName+':'+source.c.language+':'+prior.recipientHash)));
   if(invitation.get('campaignId')!==source.c.id||invitation.get('recipientId')!==prior.recipientId||invitation.get('attemptId')!==prior.attemptId)return {held:'providerHeld' as const,matched:true};
   const future={id:rawHash(uid+':'+input.requestId),phoneNumberId:line} as Campaign;
   if(!await reusablePriorDeliveryAllowed(db,tx,future,{recipientHash:prior.recipientHash} as RecipientRecord))return {held:'providerHeld' as const,matched:true};
   const row:OwnerFutureCandidate={customerId:m.customerId,mobile:m.mobile,customerRevision:x.customerRevision,eventId:m.eventId,eventRevision:m.eventRevision,purchasePath:x.purchase.path,purchaseRevision:x.purchase.revision,suppressionDigest:x.suppressionDigest,priorRecipientId:prior.recipientId,priorProofDigest:prior.evidenceDigest[0],priorReceiptId:receipt.id};
   return {row,receipt:{id:receipt.id,digest:r.digest} as PriorReceipt,matched:true};
  }));
  for(const r of results){if('matched'in r&&r.matched)summary.matchedPrior++;if('held'in r&&r.held)summary[r.held]++;else if('row'in r&&r.row&&r.receipt){rows.push(r.row);priorReceipts.set(r.receipt.id,r.receipt);}}
 }
 summary.eligibleToRecord=rows.length;
 const plan=rows.length?planOwnerFutureOffers(uid,line,input.requestId,source.c.id,source.c.rosterDigest,[...priorReceipts.values()],rows):null;
 return {summary,plan,rows};
}
export async function reviewOwnerFutureOffers(db:Firestore,uid:string,claim:string,line:string,input:FutureOfferAttestationInput){
 const p=await db.runTransaction(tx=>prepare(db,tx,uid,claim,line,input),{readOnly:true});
 if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
 return p?{...p.summary,...(p.plan?{digest:p.plan.reviewDigest,count:p.plan.grants.length}:{})}:{state:'review_required',reason:'exact_prior_promised_link_campaign_or_current_roster_required',sendEnabled:false,writeEnabled:false};
}
/** Synthetic core explicitly enabled only by tests; the production wrapper
 * cannot receive a browser-supplied enable flag. */
export async function recordOwnerFutureOffersCore(db:Firestore,uid:string,claim:string,line:string,input:FutureOfferAttestationInput,review:FutureOfferAttestationReview,allow=false){
 if(!allow)return {state:'release_disabled',sendEnabled:false};if(!id(input?.requestId)||!hex(input?.sourceCampaignId)||!review||review.confirmed!==true||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>400)return fail('Exact prior-cohort review required.');
 const receiptId=ownerFutureOfferReceiptId(uid,input.requestId),ref=db.doc(receipts+'/'+receiptId);
 return db.runTransaction(async tx=>{
  const [actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('source')!==OWNER_FUTURE_OFFERS_SOURCE||prior.get('reviewedBy')!==uid||prior.get('priorCampaignId')!==input.sourceCampaignId||prior.get('reviewDigest')!==review.digest||prior.get('reviewedCount')!==review.count)fail('Attestation request already used.');return {state:'recorded',count:review.count,duplicate:true,sendEnabled:false};}
  const fresh=await prepare(db,tx,uid,claim,line,input);if(!fresh?.plan||fresh.plan.reviewDigest!==review.digest||fresh.plan.grants.length!==review.count||fresh.plan.receipt.receiptId!==receiptId)return fail('Exact current prior-cohort review changed.');
  // Every row was read as absent in this same transaction. create() rather
  // than set()/update() prevents overwriting any prior grant in a race.
  tx.create(ref,{...fresh.plan.receipt,reviewDigest:fresh.plan.reviewDigest,createdAt:FieldValue.serverTimestamp()});
  const byCustomer=new Map(fresh.rows.map(r=>[r.customerId,r]));
  for(const grant of fresh.plan.grants){const row=byCustomer.get(grant.customerId);if(!row)throw Error('Missing exact owner attestation row');tx.create(db.doc(grants+'/'+grantKey(line,row.customerId,row.mobile)),{...grant,createdAt:FieldValue.serverTimestamp()});}
  return {state:'recorded',count:fresh.plan.grants.length,duplicate:false,sendEnabled:false};
 });
}
export async function recordOwnerFutureOffers(...args:Parameters<typeof recordOwnerFutureOffersCore>){const [db,uid,claim,line,input,review]=args;return recordOwnerFutureOffersCore(db,uid,claim,line,input,review,OWNER_FUTURE_OFFERS_WRITES_ENABLED);}
