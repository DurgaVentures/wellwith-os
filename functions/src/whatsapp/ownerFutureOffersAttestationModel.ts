/** Distinct owner attestation of additional future-offers scope for the
 * already-reviewed signed-paper roster. Not a paper transcription, inspection,
 * offline withdrawal audit, or inferred consent from a previous delivery.
 * Pure contract; the server reader must verify every prior/current row.
 */
import {createHash} from 'node:crypto';
import type {ListIdentity} from './reusableBroadcastModel.js';
export const OWNER_FUTURE_OFFERS_SOURCE='owner-attested-prior-roster-future-offers-v1' as const;
export const OWNER_FUTURE_OFFERS_STATEMENT_VERSION='owner-future-offers-statement-v1' as const;
export const OWNER_FUTURE_OFFERS_STATEMENT='I confirm that the customers in the exact previously reviewed exhibition signed-paper roster also gave permission to receive future WELLWITH WhatsApp promotional and reorder offers. Apply this only to the exact matched records. This is my owner attestation, not a claim that the software inspected the papers or independently audited offline withdrawals.';
const scope='wellwith_reorder_offers_whatsapp_v1' as const;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const meta=(s:unknown):s is string=>typeof s==='string'&&/^\d{1,64}$/.test(s);
const phone=(s:unknown):s is string=>typeof s==='string'&&/^[6-9]\d{9}$/.test(s);
const mobileHash=(s:string)=>hash(['marketing-mobile-v1',s]);
export type PriorReceipt={id:string;digest:string};
export type OwnerFutureGrant={source:typeof OWNER_FUTURE_OFFERS_SOURCE;scope:typeof scope;customerId:string;mobileHash:string;line:string;receiptId:string;scopeDigest:string;reviewedBy:string;grantDigest:string;priorCampaignId:string;priorRecipientId:string;priorProofDigest:string;priorReceiptId:string};
export type OwnerFutureGrantReceipt={source:typeof OWNER_FUTURE_OFFERS_SOURCE;scope:typeof scope;scopeDigest:string;reviewedBy:string;receiptId:string;rosterDigest:string;reviewedCount:number;explicitFutureOffers:true;samePriorSignedRosterConfirmed:true;independentPaperInspection:false;offlineWithdrawalsIndependentlyReviewed:false;statementVersion:typeof OWNER_FUTURE_OFFERS_STATEMENT_VERSION;statement:typeof OWNER_FUTURE_OFFERS_STATEMENT;priorCampaignId:string;priorRosterDigest:string;priorReceipts:PriorReceipt[];grantDigests:string[]};
export type OwnerFutureCandidate={customerId:string;mobile:string;customerRevision:string;eventId:string;eventRevision:string;purchasePath:string;purchaseRevision:string;suppressionDigest:string;priorRecipientId:string;priorProofDigest:string;priorReceiptId:string};
const priorTuple=(x:PriorReceipt[])=>x.map(v=>[v.id,v.digest]).sort((a,b)=>a[0].localeCompare(b[0]));
const validReceipts=(v:unknown):v is PriorReceipt[]=>Array.isArray(v)&&v.length>0&&v.length<=400&&new Set(v.map(x=>x?.id)).size===v.length&&v.every(x=>x&&hex(x.id)&&hex(x.digest));
const scopeDigest=(campaignId:string,rosterDigest:string,priorReceipts:PriorReceipt[])=>hash(['owner-future-offers-scope-v1',scope,OWNER_FUTURE_OFFERS_STATEMENT_VERSION,OWNER_FUTURE_OFFERS_STATEMENT,campaignId,rosterDigest,priorTuple(priorReceipts)]);
const grantDigest=(g:Omit<OwnerFutureGrant,'grantDigest'>)=>hash(['owner-future-offers-grant-v1',g.source,g.scope,g.customerId,g.mobileHash,g.line,g.receiptId,g.scopeDigest,g.reviewedBy,g.priorCampaignId,g.priorRecipientId,g.priorProofDigest,g.priorReceiptId]);
export const ownerFutureOfferReceiptId=(uid:string,requestId:string)=>hash(['owner-future-offers-receipt-v1',uid,requestId]);
const candidate=(r:OwnerFutureCandidate)=>!!r&&id(r.customerId)&&phone(r.mobile)&&hex(r.customerRevision)&&id(r.eventId)&&hex(r.eventRevision)&&typeof r.purchasePath==='string'&&/^sales\/[^/]+$/.test(r.purchasePath)&&hex(r.purchaseRevision)&&hex(r.suppressionDigest)&&hex(r.priorRecipientId)&&hex(r.priorProofDigest)&&hex(r.priorReceiptId);
export function planOwnerFutureOffers(uid:string,line:string,requestId:string,priorCampaignId:string,priorRosterDigest:string,priorReceipts:PriorReceipt[],rows:OwnerFutureCandidate[]){
 if(!id(uid)||!meta(line)||!id(requestId)||!hex(priorCampaignId)||!hex(priorRosterDigest)||!validReceipts(priorReceipts)||!Array.isArray(rows)||!rows.length||rows.length>400||rows.some(r=>!candidate(r)||!priorReceipts.some(p=>p.id===r.priorReceiptId))||new Set(rows.map(r=>r.customerId)).size!==rows.length||new Set(rows.map(r=>r.mobile)).size!==rows.length||new Set(rows.map(r=>r.priorRecipientId)).size!==rows.length||new Set(rows.map(r=>r.priorProofDigest)).size!==rows.length)throw Error('Exact owner future-offers scope required');
 const receiptId=ownerFutureOfferReceiptId(uid,requestId),sd=scopeDigest(priorCampaignId,priorRosterDigest,priorReceipts),grants=rows.map<OwnerFutureGrant>(r=>{const g={source:OWNER_FUTURE_OFFERS_SOURCE,scope,customerId:r.customerId,mobileHash:mobileHash(r.mobile),line,receiptId,scopeDigest:sd,reviewedBy:uid,priorCampaignId,priorRecipientId:r.priorRecipientId,priorProofDigest:r.priorProofDigest,priorReceiptId:r.priorReceiptId};return {...g,grantDigest:grantDigest(g)};});
 const grantDigests=grants.map(g=>g.grantDigest).sort(),rosterDigest=hash(['owner-future-offers-roster-v1',rows.map(r=>[r.customerId,mobileHash(r.mobile),r.customerRevision,r.eventId,r.eventRevision,r.purchasePath,r.purchaseRevision,r.suppressionDigest,r.priorRecipientId,r.priorProofDigest,r.priorReceiptId]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),grantDigests]);
 const receipt:OwnerFutureGrantReceipt={source:OWNER_FUTURE_OFFERS_SOURCE,scope,scopeDigest:sd,reviewedBy:uid,receiptId,rosterDigest,reviewedCount:grants.length,explicitFutureOffers:true,samePriorSignedRosterConfirmed:true,independentPaperInspection:false,offlineWithdrawalsIndependentlyReviewed:false,statementVersion:OWNER_FUTURE_OFFERS_STATEMENT_VERSION,statement:OWNER_FUTURE_OFFERS_STATEMENT,priorCampaignId,priorRosterDigest,priorReceipts:[...priorReceipts].sort((a,b)=>a.id.localeCompare(b.id)),grantDigests};
 return {grants,receipt,reviewDigest:hash(['owner-future-offers-review-v1',uid,line,receiptId,sd,rosterDigest,grantDigests])};
}
/** Runtime accepts only the exact distinct source and receipt, never upgrades
 * or re-labels any old one-time promised-link or paper grant. */
export function validOwnerFutureOfferGrant(g:OwnerFutureGrant|undefined,r:OwnerFutureGrantReceipt|undefined,identity:ListIdentity,line:string){
 if(!g||!r||g.source!==OWNER_FUTURE_OFFERS_SOURCE||r.source!==OWNER_FUTURE_OFFERS_SOURCE||g.scope!==scope||r.scope!==scope||!id(identity.customerId)||!phone(identity.mobile)||!hex(identity.customerRevision)||typeof identity.sourceHeld!=='boolean'||!meta(line)||g.customerId!==identity.customerId||g.mobileHash!==mobileHash(identity.mobile)||g.line!==line||!id(g.reviewedBy)||!hex(g.receiptId)||!hex(g.grantDigest)||!hex(g.priorCampaignId)||!hex(g.priorRecipientId)||!hex(g.priorProofDigest)||!hex(g.priorReceiptId))return false;
 if(r.reviewedBy!==g.reviewedBy||r.receiptId!==g.receiptId||r.priorCampaignId!==g.priorCampaignId||!hex(r.priorRosterDigest)||!validReceipts(r.priorReceipts)||!r.priorReceipts.some(p=>p.id===g.priorReceiptId)||r.explicitFutureOffers!==true||r.samePriorSignedRosterConfirmed!==true||r.independentPaperInspection!==false||r.offlineWithdrawalsIndependentlyReviewed!==false||r.statementVersion!==OWNER_FUTURE_OFFERS_STATEMENT_VERSION||r.statement!==OWNER_FUTURE_OFFERS_STATEMENT||r.scopeDigest!==g.scopeDigest||r.scopeDigest!==scopeDigest(r.priorCampaignId,r.priorRosterDigest,r.priorReceipts)||!hex(r.rosterDigest)||!Array.isArray(r.grantDigests)||r.reviewedCount!==r.grantDigests.length||r.reviewedCount<1||r.reviewedCount>400||new Set(r.grantDigests).size!==r.grantDigests.length||r.grantDigests.some(x=>!hex(x))||!r.grantDigests.includes(g.grantDigest))return false;
 return grantDigest(g)===g.grantDigest;
}
