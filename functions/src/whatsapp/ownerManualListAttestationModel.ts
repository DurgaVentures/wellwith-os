/** Separate, truthful owner attestation of manually collected permission.
 * No claim of signed-paper inspection; no implied consent for future list members.
 * Server resolves the exact reviewed list and known suppression before planning.
 */
import {createHash} from 'node:crypto';
import type {ListIdentity,Suppression} from './reusableBroadcastModel.js';
export const OWNER_MANUAL_LIST_SOURCE='owner-attested-manual-list-v1' as const;
export const OWNER_MANUAL_LIST_STATEMENT='I confirm the exact selected customers gave permission to receive WELLWITH WhatsApp promotional and reorder offers. This is my owner attestation of manually collected permission, not an independent inspection of records.';
export const OWNER_MANUAL_LIST_STATEMENT_VERSION='owner-manual-list-statement-v1' as const;
export const OWNER_MANUAL_BATCH_LIMIT=200;
const scope='wellwith_reorder_offers_whatsapp_v1' as const;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const lineValid=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const phone=(v:unknown):v is string=>typeof v==='string'&&/^[6-9]\d{9}$/.test(v);
const mobileHash=(s:string)=>hash(['marketing-mobile-v1',s]);
const validIdentity=(r:ListIdentity)=>!!r&&id(r.customerId)&&phone(r.mobile)&&hex(r.customerRevision)&&typeof r.sourceHeld==='boolean';
export type ManualListGrant={source:typeof OWNER_MANUAL_LIST_SOURCE;scope:typeof scope;customerId:string;mobileHash:string;line:string;receiptId:string;scopeDigest:string;reviewedBy:string;grantDigest:string};
export type ManualListReceipt={source:typeof OWNER_MANUAL_LIST_SOURCE;scope:typeof scope;scopeDigest:string;reviewedBy:string;receiptId:string;listDigest:string;line:string;rosterDigest:string;reviewedCount:number;explicitMarketingPermission:true;independentPaperInspection:false;offlineWithdrawalsIndependentlyReviewed:false;statementVersion:typeof OWNER_MANUAL_LIST_STATEMENT_VERSION;statement:typeof OWNER_MANUAL_LIST_STATEMENT;grantDigests:string[]};
const scopeDigest=(listDigest:string,line:string)=>hash(['owner-manual-list-scope-v1',scope,line,listDigest,OWNER_MANUAL_LIST_STATEMENT_VERSION,OWNER_MANUAL_LIST_STATEMENT]);
const digestGrant=(g:Omit<ManualListGrant,'grantDigest'>)=>hash(['owner-manual-list-grant-v1',g.source,g.scope,g.customerId,g.mobileHash,g.line,g.receiptId,g.scopeDigest,g.reviewedBy]);
export const manualListReceiptId=(uid:string,requestId:string)=>hash(['owner-manual-list-receipt-v1',uid,requestId]);
export function planManualListPermission(uid:string,line:string,requestId:string,listDigest:string,rows:ListIdentity[],suppression:Suppression[],existing:ReadonlySet<string>,confirmed:unknown){
 if(!id(uid)||!id(requestId)||!lineValid(line)||!hex(listDigest)||confirmed!==true||!Array.isArray(rows)||rows.length<1||rows.length>OWNER_MANUAL_BATCH_LIMIT||rows.some(r=>!validIdentity(r))||new Set(rows.map(r=>r.customerId)).size!==rows.length||new Set(rows.map(r=>r.mobile)).size!==rows.length)throw Error('Exact manual-list permission scope required.');
 const receiptId=manualListReceiptId(uid,requestId),sd=scopeDigest(listDigest,line),grants:ManualListGrant[]=[];let held=0,alreadyRecorded=0;
 const proof:unknown[]=[];
 for(const r of [...rows].sort((a,b)=>a.customerId.localeCompare(b.customerId))){
  const matches=suppression.filter(s=>s.customerId===r.customerId&&s.mobile===r.mobile),s=matches[0];
  const allowed=!r.sourceHeld&&matches.length===1&&s.knownStop===false&&s.knownWithdrawal===false&&s.currentOfferDecline===false&&s.storedHistoryComplete===true&&hex(s.currentProfileEvidenceDigest);
  proof.push([r.customerId,mobileHash(r.mobile),r.customerRevision,r.sourceHeld,allowed,s?.currentProfileEvidenceDigest??null,existing.has(r.customerId)]);
  if(!allowed){held++;continue;}if(existing.has(r.customerId)){alreadyRecorded++;continue;}
  const g={source:OWNER_MANUAL_LIST_SOURCE,scope,customerId:r.customerId,mobileHash:mobileHash(r.mobile),line,receiptId,scopeDigest:sd,reviewedBy:uid};grants.push({...g,grantDigest:digestGrant(g)});
 }
 const grantDigests=grants.map(g=>g.grantDigest).sort(),rosterDigest=hash(['owner-manual-list-roster-v1',proof,grantDigests,held,alreadyRecorded]);
 const receipt:ManualListReceipt={source:OWNER_MANUAL_LIST_SOURCE,scope,scopeDigest:sd,reviewedBy:uid,receiptId,listDigest,line,rosterDigest,reviewedCount:grants.length,explicitMarketingPermission:true,independentPaperInspection:false,offlineWithdrawalsIndependentlyReviewed:false,statementVersion:OWNER_MANUAL_LIST_STATEMENT_VERSION,statement:OWNER_MANUAL_LIST_STATEMENT,grantDigests};
 return {receipt,grants,held,alreadyRecorded,reviewDigest:hash(['owner-manual-list-review-v1',receipt]),sendEnabled:false};
}
export function validManualListGrant(g:ManualListGrant|undefined,r:ManualListReceipt|undefined,identity:ListIdentity,line:string){
 if(!g||!r||g.source!==OWNER_MANUAL_LIST_SOURCE||r.source!==OWNER_MANUAL_LIST_SOURCE||g.scope!==scope||r.scope!==scope||!validIdentity(identity)||!lineValid(line)||g.customerId!==identity.customerId||g.mobileHash!==mobileHash(identity.mobile)||g.line!==line||r.line!==line||!id(g.reviewedBy)||!hex(g.receiptId)||!hex(g.grantDigest)||!hex(r.listDigest)||!hex(r.rosterDigest))return false;
 if(r.reviewedBy!==g.reviewedBy||r.receiptId!==g.receiptId||r.explicitMarketingPermission!==true||r.independentPaperInspection!==false||r.offlineWithdrawalsIndependentlyReviewed!==false||r.statementVersion!==OWNER_MANUAL_LIST_STATEMENT_VERSION||r.statement!==OWNER_MANUAL_LIST_STATEMENT||r.scopeDigest!==g.scopeDigest||r.scopeDigest!==scopeDigest(r.listDigest,line)||!Array.isArray(r.grantDigests)||r.reviewedCount!==r.grantDigests.length||r.reviewedCount<1||r.reviewedCount>OWNER_MANUAL_BATCH_LIMIT||new Set(r.grantDigests).size!==r.grantDigests.length||r.grantDigests.some(x=>!hex(x))||!r.grantDigests.includes(g.grantDigest))return false;
 return digestGrant(g)===g.grantDigest;
}
