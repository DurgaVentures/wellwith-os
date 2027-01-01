/** Read-only Customer Master review. No provider send, no receipt/grant
 * mutation and no mobile existence probes. Positive in-app preference alone
 * is not WhatsApp permission or number ownership: existing reusable grant
 * and independent exact contact proof are required for the verified cohort.
 * First-contact is separate: only an existing exact reusable permission grant
 * and absence of prior WhatsApp contact/attempt history can qualify. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction,DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {resolveCustomerMasterBroadcastAudience} from '../customerLists/manageCustomerLists.js';
import {readCurrentNewYearOfferForBroadcast,readCurrentNewYearOfferForSavedListBroadcast} from '../customerStore/newYearStoreOffer.js';
import {resolveExactList,type ListBinding} from './reusableBroadcastReader.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
import {grantKey,reusableGrantValid,type Grant,type GrantReceipt,type ListIdentity} from './reusableBroadcastModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {newYearOfferRecipientAlreadyAttempted} from './newYearOfferRecipientLock.js';
import type {Campaign,RecipientRecord} from './exhibitionBroadcastModel.js';
const rawHash=(v:string)=>createHash('sha256').update(v).digest('hex'),hash=(v:unknown)=>rawHash(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[^\s/]{1,506}$/.test(v);
const rev=(d:DocumentSnapshot)=>d.updateTime?rawHash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const owner=(v:any,claim:string)=>v?.status==='active'&&['owner','super_admin'].includes(claim)&&v.role===claim;
import type {CustomerMasterOfferBinding} from './exhibitionBroadcastModel.js';
type ContactProof=CustomerMasterOfferBinding['contactProof'];
export type CustomerOfferCohort='verified'|'first_contact';
const validCohort=(x:unknown):x is CustomerOfferCohort=>x==='verified'||x==='first_contact';
function inboundProof(d:DocumentSnapshot,r:ListIdentity,line:string):ContactProof|null{
 const msg=d.get('wamid');if(!d.exists||d.get('direction')!=='inbound'||d.get('phoneNumberId')!==line||d.get('waId')!=='91'+r.mobile||!wamid(msg)||d.id!==rawHash(line+':'+msg)||d.get('ownerVerificationCommand')===true||!hex(rev(d)))return null;
 return {kind:'signed_inbound',digest:hash([d.id,rev(d),rawHash('91'+r.mobile)]),sourceId:d.id};
}
async function deliveredProof(db:Firestore,tx:Transaction,r:ListIdentity,line:string,cid:string,rid:string,aid:string):Promise<ContactProof|null>{
 if(!hex(cid)||!hex(rid)||!hex(aid))return null;const recipientHash=rawHash('91'+r.mobile),head=db.doc('whatsappBroadcastCampaigns/'+cid);
 const [campaign,row,attempt]=await tx.getAll(head,head.collection('recipients').doc(rid),db.doc('whatsappBroadcastAttempts/'+aid));
 if(campaign.get('accountId')!==WHATSAPP_BUSINESS_ACCOUNT_ID||campaign.get('phoneNumberId')!==line||row.get('customerId')!==r.customerId||row.get('mobile')!==r.mobile||row.get('recipientHash')!==recipientHash||row.get('attemptId')!==aid||!['delivered','read'].includes(row.get('state'))||!wamid(row.get('providerMessageId'))||attempt.get('campaignId')!==cid||attempt.get('recipientId')!==rid||attempt.get('recipientHash')!==recipientHash)return null;
 const map=await tx.get(db.doc('whatsappBroadcastProviderMessages/'+rawHash(line+':'+row.get('providerMessageId'))));if(map.get('attemptId')!==aid||!hex(rev(row))||!hex(rev(attempt))||!hex(rev(map)))return null;
 return {kind:'signed_delivery',digest:hash([cid,rid,aid,rev(row),rev(attempt),rev(map),recipientHash]),campaignId:cid,recipientId:rid,attemptId:aid};
}
async function readContactProof(db:Firestore,tx:Transaction,r:ListIdentity,line:string):Promise<ContactProof|null>{
 const recipientHash=rawHash('91'+r.mobile),conv=rawHash(line+':91'+r.mobile);
 const msgs=await tx.get(db.collection('whatsappConversations/'+conv+'/messages').where('direction','==','inbound').select('direction','phoneNumberId','waId','wamid','ownerVerificationCommand').limit(101));if(msgs.size>100)return null;
 for(const d of msgs.docs){const p=inboundProof(d,r,line);if(p)return p;}
 const guards=await tx.getAll(db.doc('whatsappReusableMarketingDeliveryGuards/'+rawHash(line+':'+recipientHash)),db.doc('whatsappBroadcastInvitationAttempts/'+rawHash(line+':wellwith_exhibition_app_install_v1:en:'+recipientHash)));
 for(const g of guards){if(!g.exists)continue;const p=await deliveredProof(db,tx,r,line,g.get('campaignId'),g.get('recipientId'),g.get('attemptId'));if(p)return p;}
 return null;
}
/** First contact is not evidence of WhatsApp reachability. It binds the exact
 * customer and received permission to a distinct, never-contacted cohort.
 * The sending worker may see only its own already-reserved delivery guard. */
export async function readFirstContactProof(db:Firestore,tx:Transaction,r:ListIdentity,line:string,grant:Grant,own?:{campaignId:string;recipientId:string;attemptId:string}):Promise<ContactProof|null>{
 const recipientHash=rawHash('91'+r.mobile),conv=rawHash(line+':91'+r.mobile);
 const ref=db.doc('whatsappConversations/'+conv);
 const [conversation,message,legacy,guard]=await Promise.all([tx.get(ref),tx.get(ref.collection('messages').limit(1)),tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+rawHash(line+':wellwith_exhibition_app_install_v1:en:'+recipientHash))),tx.get(db.doc('whatsappReusableMarketingDeliveryGuards/'+rawHash(line+':'+recipientHash)))]);
 if(conversation.exists||!message.empty||legacy.exists||(!own&&guard.exists)||(own&&(!guard.exists||guard.get('campaignId')!==own.campaignId||guard.get('recipientId')!==own.recipientId||guard.get('attemptId')!==own.attemptId)))return null;
 return {kind:'recorded_grant_first_contact',receiptId:grant.receiptId,digest:hash(['first-contact-recorded-grant-v1',line,r.customerId,r.customerRevision,recipientHash,grant.grantDigest,grant.receiptId])};
}
/** Revalidate the sealed contact proof by its exact historical source, not
 * the mutable latest-delivery guard (which our own claim has just replaced). */
export async function verifyCustomerMasterContactProof(db:Firestore,tx:Transaction,r:ListIdentity,line:string,p:ContactProof){
 if(!p||!hex(p.digest))return false;let fresh:ContactProof|null=null;
 if(p.kind==='signed_inbound'&&hex(p.sourceId)){const conv=rawHash(line+':91'+r.mobile);fresh=inboundProof(await tx.get(db.doc('whatsappConversations/'+conv+'/messages/'+p.sourceId)),r,line);}
 else if(p.kind==='signed_delivery')fresh=await deliveredProof(db,tx,r,line,p.campaignId,p.recipientId,p.attemptId);
 return !!fresh&&fresh.kind===p.kind&&fresh.digest===p.digest;
}
export async function readCustomerMasterOfferAudienceCore(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,requestId:string,now=Date.now(),cohort:CustomerOfferCohort='verified',savedList?:ListBinding){
 if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Active Owner required.');
 if(!id(requestId)||!/^\d{1,64}$/.test(line)||!validCohort(cohort))throw new HttpsError('invalid-argument','Exact customer audience required.');
 const master=await resolveCustomerMasterBroadcastAudience(db,tx,uid,claim);
 // A saved-list campaign may only use the exact reviewed Jan 1 remaining
 // customer list. This intersection excludes nonretail and historical rows.
 const exact=savedList?await resolveExactList(db,tx,uid,claim,savedList):null;
 if(exact&&(exact.filter.kind!=='customers'||exact.filter.excludeBroadcastDate!=='2027-01-01'))throw new HttpsError('failed-precondition','Select the exact current remaining-customer list.');
 const selected=exact?new Map(exact.identities.filter(r=>!r.sourceHeld).map(r=>[r.customerId,r.mobile])):null;
 const identities=selected?master.identities.filter(r=>selected.get(r.customerId)===r.mobile):master.identities;
 const a=exact?{...master,identities,selectedCount:exact.selectedCount,allCustomerSourceCount:exact.selectedCount,excludedB2B:0,identityHeld:exact.identityHeld+exact.identities.length-identities.length,inactiveHeld:exact.inactiveHeld,statusHeld:0,duplicateRows:exact.duplicateRows,sources:['store','exhibition','online'].map(channel=>({channel,selected:identities.filter(r=>r.channel===channel).length})),digest:hash(['saved-list-new-year-customer-master-v1',master.digest,exact.digest,identities])}:master;
 const promo=savedList?await readCurrentNewYearOfferForSavedListBroadcast(db,tx,now):await readCurrentNewYearOfferForBroadcast(db,tx,now);
 const summary={state:'customer_master_offer_review' as const,sourceCount:a.selectedCount,allCustomerSourceCount:a.allCustomerSourceCount,excludedB2B:a.excludedB2B,uniqueCurrentCustomers:a.identities.length,identityHeld:a.identityHeld,inactiveHeld:a.inactiveHeld,statusHeld:a.statusHeld,duplicateRows:a.duplicateRows,alreadyAttempted:0,suppressed:0,historyHeld:0,providerHeld:0,noVerifiedWhatsAppContact:0,otherCohortHeld:0,firstContactHistoryHeld:0,permissionHeld:0,cohort,...(exact?{savedListDigest:exact.digest}:{}),eligible:0,verifiedWhatsAppContacts:0,offerReady:promo?.offer.schema===2,offerDigest:promo?.offer.schema===2?promo.offer.digest:null,sources:a.sources,sendEnabled:false as const,phonesExposed:false as const};
 const rows:{identity:typeof a.identities[number];proof:ContactProof;grantDigest:string;receiptId:string;suppressionDigest:string;recipientHash:string}[]=[];
 for(let i=0;i<a.identities.length;i+=20){
  const results=await Promise.all(a.identities.slice(i,i+20).map(async identity=>{
   const recipientHash=rawHash('91'+identity.mobile),future={id:rawHash(uid+':'+requestId),phoneNumberId:line} as Campaign,recipient={recipientHash} as RecipientRecord;
   if(await newYearOfferRecipientAlreadyAttempted(db,tx,line,recipientHash))return {held:'alreadyAttempted' as const};
   const [check,grantDoc]=await Promise.all([readPhysicalSuppression(db,tx,identity,line),tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(line,identity.customerId,identity.mobile)))]);
   if(check.knownStop||check.currentOfferDecline||check.knownWithdrawal)return {held:'suppressed' as const};if(!check.storedHistoryComplete||!hex(check.currentProfileEvidenceDigest))return {held:'historyHeld' as const};
   if(!await reusablePriorDeliveryAllowed(db,tx,future,recipient))return {held:'providerHeld' as const};
   let proof=await readContactProof(db,tx,identity,line);if(!proof&&cohort==='verified')return {held:'noVerifiedWhatsAppContact' as const};if(proof&&cohort==='first_contact')return {held:'otherCohortHeld' as const,verified:true};
   const grant=grantDoc.data() as Grant|undefined;
   const receipt=grant&&hex(grant.receiptId)?(await tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+grant.receiptId))).data() as GrantReceipt|undefined:undefined;
   if(!reusableGrantValid(grant,receipt,identity,line)||!grant)return {held:'permissionHeld' as const,verified:!!proof};
   if(!proof&&cohort==='first_contact')proof=await readFirstContactProof(db,tx,identity,line,grant);
   if(!proof)return {held:'firstContactHistoryHeld' as const};
   return {row:{identity,proof,grantDigest:grant.grantDigest,receiptId:grant.receiptId,suppressionDigest:check.currentProfileEvidenceDigest,recipientHash},verified:proof.kind!=='recorded_grant_first_contact'};
  }));
  for(const x of results){if('verified'in x&&x.verified)summary.verifiedWhatsAppContacts++;if('held'in x&&x.held){summary[x.held]++;continue;}if('row'in x&&x.row)rows.push(x.row);}
 }
 summary.eligible=rows.length;
 return {summary,rows,digest:hash(['customer-master-new-year-review-v1',uid,line,requestId,a.digest,summary.offerDigest,rows,...(cohort==='first_contact'?[cohort]:[])])};
}
export async function reviewCustomerMasterOfferAudience(db:Firestore,uid:string,claim:string,line:string,requestId:string,cohort:CustomerOfferCohort='verified'){
 const p=await db.runTransaction(tx=>readCustomerMasterOfferAudienceCore(db,tx,uid,claim,line,requestId,Date.now(),cohort),{readOnly:true});
 if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');return p.summary;
}
