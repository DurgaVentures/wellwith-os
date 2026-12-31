/** Backend bulk gate: require the existing exact one-sample attempt to have
 * received signed delivered/read status on this line and current offer.
 * Historical pre-common-lock sample receipts are deliberately supported.
 * Read-only: no provider access, receipt writes or recipient data returned. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {newYearSampleInvitationId,newYearBroadcastAttemptSeal,digestBroadcastRecipients,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[^\s/]{1,506}$/.test(s);
export type NewYearSampleDeliveryState='missing'|'pending'|'failed'|'held'|'verified';
export async function readNewYearSampleDeliveryState(db:Firestore,tx:Transaction,line:string,offerDigest:string,now=Date.now()):Promise<NewYearSampleDeliveryState>{
 if(!/^\d{1,64}$/.test(line)||!hex(offerDigest))return 'held';
 const once=await tx.get(db.doc('whatsappBroadcastInvitationAttempts/'+newYearSampleInvitationId(line)));if(!once.exists)return 'missing';
 const cid=once.get('campaignId'),rid=once.get('recipientId'),aid=once.get('attemptId');if(!hex(cid)||!hex(rid)||!hex(aid))return 'held';
 const ref=db.doc('whatsappBroadcastCampaigns/'+cid),[head,row,receipt]=await tx.getAll(ref,ref.collection('recipients').doc(rid),db.doc('whatsappBroadcastAttempts/'+aid));
 const c=head.data() as Campaign|undefined,r=row.data() as RecipientRecord|undefined,a=receipt.data();
 if(!c||!r||!a||c.id!==cid||r.recipientId!==rid||c.audienceKind!=='exhibition_marketing_v2'||c.newYearMode!=='sample'||c.count!==1||!['approved','stopped'].includes(c.state)||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.phoneNumberId!==line||c.transport!=='marketing_messages'||c.templateName!=='new_year_2027_exhibition_offer'||c.language!=='en'||c.newYearOffer?.offerVersion!==2||c.newYearOffer.offerDigest!==offerDigest||r.attemptId!==aid||r.recipientId!==hash(cid+':'+r.recipientHash)||c.rosterDigest!==digestBroadcastRecipients([r])||a.campaignId!==cid||a.recipientId!==rid||a.recipientHash!==r.recipientHash||a.accountId!==c.accountId||a.phoneNumberId!==line||a.transport!=='marketing_messages'||a.newYearOfferDigest!==offerDigest||a.recipientSeal!==digestBroadcastRecipients([r])||!a.attemptSeal||a.attemptSeal!==newYearBroadcastAttemptSeal(c,r))return 'held';
 if(['failed','undeliverable','invalid_number','confirmed_no_account','held'].includes(r.state))return 'failed';if(['sending','accepted','sent','uncertain','queued'].includes(r.state))return 'pending';
 if(!['delivered','read'].includes(r.state)||!wamid(r.providerMessageId)||!Number.isSafeInteger(r.providerStatusAt)||r.providerStatusAt!<c.createdAt-300000||r.providerStatusAt!>now+300000)return 'held';
 const map=await tx.get(db.doc('whatsappBroadcastProviderMessages/'+hash(line+':'+r.providerMessageId)));return map.get('attemptId')===aid?'verified':'held';
}
