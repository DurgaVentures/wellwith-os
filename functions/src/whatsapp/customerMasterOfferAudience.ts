/** Read-only Customer Master review. No provider send, no receipt/grant
 * mutation and no mobile existence probes. Positive in-app preference alone
 * is not WhatsApp permission or number ownership: existing reusable grant
 * and independent exact contact proof are required. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction,DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {resolveCustomerMasterBroadcastAudience} from '../customerLists/manageCustomerLists.js';
import {readCurrentNewYearOfferForBroadcast} from '../customerStore/newYearStoreOffer.js';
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
type ContactProof={kind:'signed_inbound'|'signed_delivery';digest:string};
async function readContactProof(db:Firestore,tx:Transaction,r:ListIdentity,line:string):Promise<ContactProof|null>{
 const recipientHash=rawHash('91'+r.mobile),conv=rawHash(line+':91'+r.mobile);
 // Private inbound is written only by the HMAC-verified webhook. Do not
 // expose body or count an owner verification challenge as a customer reply.
 const msgs=await tx.get(db.collection('whatsappConversations/'+conv+'/messages').where('direction','==','inbound').select('direction','phoneNumberId','waId','wamid','ownerVerificationCommand').limit(101));
 if(msgs.size>100)return null;
 const signed=msgs.docs.find(d=>d.get('direction')==='inbound'&&d.get('phoneNumberId')===line&&d.get('waId')==='91'+r.mobile&&wamid(d.get('wamid'))&&d.id===rawHash(line+':'+d.get('wamid'))&&d.get('ownerVerificationCommand')!==true&&hex(rev(d)));
 if(signed)return {kind:'signed_inbound',digest:hash([signed.id,rev(signed),recipientHash])};
 const guards=await tx.getAll(db.doc('whatsappReusableMarketingDeliveryGuards/'+rawHash(line+':'+recipientHash)),db.doc('whatsappBroadcastInvitationAttempts/'+rawHash(line+':wellwith_exhibition_app_install_v1:en:'+recipientHash)));
 for(const g of guards){if(!g.exists)continue;const cid=g.get('campaignId'),rid=g.get('recipientId'),aid=g.get('attemptId');if(!hex(cid)||!hex(rid)||!hex(aid))continue;
  const head=db.doc('whatsappBroadcastCampaigns/'+cid);
  const [campaign,row,attempt]=await tx.getAll(head,head.collection('recipients').doc(rid),db.doc('whatsappBroadcastAttempts/'+aid));
  if(campaign.get('accountId')!==WHATSAPP_BUSINESS_ACCOUNT_ID||campaign.get('phoneNumberId')!==line||row.get('customerId')!==r.customerId||row.get('mobile')!==r.mobile||row.get('recipientHash')!==recipientHash||row.get('attemptId')!==aid||!['delivered','read'].includes(row.get('state'))||!wamid(row.get('providerMessageId'))||attempt.get('campaignId')!==cid||attempt.get('recipientId')!==rid||attempt.get('recipientHash')!==recipientHash)continue;
  const map=await tx.get(db.doc('whatsappBroadcastProviderMessages/'+rawHash(line+':'+row.get('providerMessageId'))));if(map.get('attemptId')===aid&&hex(rev(row))&&hex(rev(attempt))&&hex(rev(map)))return {kind:'signed_delivery',digest:hash([cid,rid,aid,rev(row),rev(attempt),rev(map),recipientHash])};
 }
 return null;
}
export async function readCustomerMasterOfferAudienceCore(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,requestId:string,now=Date.now()){
 if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Active Owner required.');
 if(!id(requestId)||!/^\d{1,64}$/.test(line))throw new HttpsError('invalid-argument','Exact customer audience required.');
 const a=await resolveCustomerMasterBroadcastAudience(db,tx,uid,claim),promo=await readCurrentNewYearOfferForBroadcast(db,tx,now);
 const summary={state:'customer_master_offer_review' as const,sourceCount:a.selectedCount,uniqueCurrentCustomers:a.identities.length,identityHeld:a.identityHeld,inactiveHeld:a.inactiveHeld,duplicateRows:a.duplicateRows,alreadyAttempted:0,suppressed:0,historyHeld:0,providerHeld:0,noVerifiedWhatsAppContact:0,permissionHeld:0,eligible:0,verifiedWhatsAppContacts:0,offerReady:promo?.offer.schema===2,offerDigest:promo?.offer.schema===2?promo.offer.digest:null,sources:a.sources,sendEnabled:false as const,phonesExposed:false as const};
 const rows:{identity:typeof a.identities[number];proof:ContactProof;grantDigest:string;receiptId:string;suppressionDigest:string;recipientHash:string}[]=[];
 for(let i=0;i<a.identities.length;i+=20){
  const results=await Promise.all(a.identities.slice(i,i+20).map(async identity=>{
   const recipientHash=rawHash('91'+identity.mobile),future={id:rawHash(uid+':'+requestId),phoneNumberId:line} as Campaign,recipient={recipientHash} as RecipientRecord;
   if(await newYearOfferRecipientAlreadyAttempted(db,tx,line,recipientHash))return {held:'alreadyAttempted' as const};
   const [check,grantDoc]=await Promise.all([readPhysicalSuppression(db,tx,identity,line),tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(line,identity.customerId,identity.mobile)))]);
   if(check.knownStop||check.currentOfferDecline||check.knownWithdrawal)return {held:'suppressed' as const};if(!check.storedHistoryComplete||!hex(check.currentProfileEvidenceDigest))return {held:'historyHeld' as const};
   if(!await reusablePriorDeliveryAllowed(db,tx,future,recipient))return {held:'providerHeld' as const};
   const proof=await readContactProof(db,tx,identity,line);if(!proof)return {held:'noVerifiedWhatsAppContact' as const};
   const grant=grantDoc.data() as Grant|undefined;
   const receipt=grant&&hex(grant.receiptId)?(await tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+grant.receiptId))).data() as GrantReceipt|undefined:undefined;
   if(!reusableGrantValid(grant,receipt,identity,line)||!grant)return {held:'permissionHeld' as const,verified:true};
   return {row:{identity,proof,grantDigest:grant.grantDigest,receiptId:grant.receiptId,suppressionDigest:check.currentProfileEvidenceDigest,recipientHash},verified:true};
  }));
  for(const x of results){if('verified'in x&&x.verified)summary.verifiedWhatsAppContacts++;if('held'in x&&x.held){summary[x.held]++;continue;}if('row'in x&&x.row)rows.push(x.row);}
 }
 summary.eligible=rows.length;
 return {summary,rows,digest:hash(['customer-master-new-year-review-v1',uid,line,requestId,a.digest,summary.offerDigest,rows])};
}
export async function reviewCustomerMasterOfferAudience(db:Firestore,uid:string,claim:string,line:string,requestId:string){
 const p=await db.runTransaction(tx=>readCustomerMasterOfferAudienceCore(db,tx,uid,claim,line,requestId),{readOnly:true});
 if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');return p.summary;
}
