/** One-time, exact reviewed paper batch. No blanket consent from a mobile list.
 * Server-only; browser supplies document references and reviewed digest/count. */
import {createHash} from 'node:crypto';
import {MARKETING_SCOPE,type Evidence} from './exhibitionInstallReview.js';
import {preparePaperReviewEvidence} from './exhibitionBroadcastPaperReview.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
export const PAPER_BATCH_WRITE_ENABLED=false;
export const PAPER_BATCH_MAX_ROWS=400;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export type PaperRow={rowReference:string;customerId:string;mobile:string;capturedDate:string;proofDigest:string;explicitMarketingWordingVerified:boolean;signatureOrRecordedExplicitYesVerified:boolean};
export type PaperSource={documentRef:string;documentDigest:string;eventId:string;eventRevision:string;scope:string;sourceObjectRef:string;wordingDigest:string;reviewedBy:string;sourceReviewComplete:boolean;rowCount:number;rosterDigest:string;rows:PaperRow[]};
export type PaperMember={customerId:string;name?:string;mobile:string;eventId:string;eventRevision:string;active:boolean;rosterBinding?:string;rosterBindingSources?:{path:string;revision:string}[]};
export type CurrentWithdrawal={customerId:string;mobile:string;historyComplete:boolean;paperWithdrawalReviewComplete:boolean;knownStop:boolean;currentOfferDecline:boolean;withdrawn:boolean;reviewDigest:string};
export function digestPaperRows(rows:PaperRow[]){return hash(JSON.stringify(rows.map(r=>[r.rowReference,r.customerId,r.mobile,r.capturedDate,r.proofDigest,r.explicitMarketingWordingVerified===true,r.signatureOrRecordedExplicitYesVerified===true]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))));}
const held=(reason:string)=>({preview:{state:'review_required' as const,reason,importEligible:0,marketingEligible:0,sendEnabled:false,phonesExposed:false},evidence:[] as Evidence[]});
export function preparePaperBatchReview(input:{uid:string;events:EventSnapshot[];requestedRefs:string[];sources:PaperSource[];members:PaperMember[];withdrawals:CurrentWithdrawal[];complete:boolean}){
 const {uid,events,requestedRefs,sources,members,withdrawals,complete}=input;
 if(!id(uid)||complete!==true||!Array.isArray(events)||!Array.isArray(requestedRefs)||!Array.isArray(sources)||!Array.isArray(members)||!Array.isArray(withdrawals)||!requestedRefs.length||requestedRefs.length>50||requestedRefs.some(x=>!id(x))||new Set(requestedRefs).size!==requestedRefs.length||sources.length!==requestedRefs.length||new Set(sources.map(s=>s.documentRef)).size!==sources.length||sources.some(s=>!requestedRefs.includes(s.documentRef)||!Array.isArray(s.rows))||sources.reduce((n,s)=>n+s.rows.length,0)>PAPER_BATCH_MAX_ROWS)return held('incomplete_or_capped_paper_sources');
 const byEvent=new Map(events.map(e=>[e.id,e]));
 if(events.some(e=>!id(e.id)||!hex(e.revision))||byEvent.size!==events.length)return held('legacy_or_event_manifest_review');
 const membership=new Map(members.map(m=>[m.eventId+':'+m.customerId+':'+m.mobile,m]));
 const stops=new Map<string,CurrentWithdrawal[]>();for(const s of withdrawals){const key=s.customerId+':'+s.mobile;const list=stops.get(key)??[];list.push(s);stops.set(key,list);}
 const seen=new Map<string,number>(),evidence:Evidence[]=[],sourceFingerprints:string[][]=[],reviewFingerprints:string[][]=[];
 for(const src of sources)for(const r of src.rows){const key=src.eventId+':'+r.customerId+':'+r.mobile;seen.set(key,(seen.get(key)??0)+1);}
 let totalRows=0,identityHeld=0,scopeHeld=0,suppressed=0,withdrawalHeld=0,duplicateRows=0;
 for(const src of sources){
  const event=byEvent.get(src.eventId);
  if(!event||src.eventRevision!==event.revision||!id(src.documentRef)||!hex(src.documentDigest)||!id(src.sourceObjectRef)||!hex(src.wordingDigest)||!id(src.reviewedBy)||src.sourceReviewComplete!==true||src.scope!==MARKETING_SCOPE||src.rows.length!==src.rowCount||digestPaperRows(src.rows)!==src.rosterDigest||new Set(src.rows.map(r=>r.rowReference)).size!==src.rows.length)return held('paper_document_or_manifest_not_verified');
  sourceFingerprints.push([src.documentRef,src.documentDigest,src.eventId,src.eventRevision,src.wordingDigest,src.rosterDigest,src.reviewedBy]);
  for(const r of src.rows){
   totalRows++;const key=src.eventId+':'+r.customerId+':'+r.mobile;
   if((seen.get(key)??0)>1){duplicateRows++;continue;}
   const member=membership.get(key);
   if(!member||member.eventRevision!==event.revision||member.active!==true){identityHeld++;continue;}
   const checks=stops.get(r.customerId+':'+r.mobile)??[];
   if(checks.some(s=>s.knownStop===true||s.currentOfferDecline===true||s.withdrawn===true)){suppressed++;continue;}
   if(checks.length!==1||checks.some(s=>s.historyComplete!==true||s.paperWithdrawalReviewComplete!==true||s.knownStop!==false||s.currentOfferDecline!==false||s.withdrawn!==false||!hex(s.reviewDigest))){withdrawalHeld++;continue;}
   const proof=preparePaperReviewEvidence(event,{eventId:event.id,eventRevision:event.revision,documentRef:src.documentRef,rowReference:r.rowReference,capturedDate:r.capturedDate,scope:src.scope,reviewerAttestation:true},{customerId:r.customerId,mobile:r.mobile,eventMembershipVerified:true,exactDocumentRef:src.documentRef,exactRowReference:r.rowReference,proofDigest:r.proofDigest,explicitMarketingWordingVerified:r.explicitMarketingWordingVerified,signatureOrRecordedExplicitYesVerified:r.signatureOrRecordedExplicitYesVerified,withdrawalSourcesComplete:true,withdrawn:false},uid);
   if(!proof){scopeHeld++;continue;}
   const bound={...proof,proofDigest:hash(JSON.stringify([src.documentDigest,src.wordingDigest,r.rowReference,r.proofDigest]))};
   evidence.push(bound);reviewFingerprints.push([event.id,r.customerId,r.mobile,bound.proofDigest,checks[0].reviewDigest]);
  }
 }
 const eventFingerprints=events.map(e=>[e.id,e.revision]).sort((a,b)=>a[0].localeCompare(b[0]));
 const digest=hash(JSON.stringify([uid,eventFingerprints,sourceFingerprints.sort((a,b)=>a[0].localeCompare(b[0])),reviewFingerprints.sort((a,b)=>a.join(':').localeCompare(b.join(':'))),totalRows,identityHeld,scopeHeld,suppressed,withdrawalHeld,duplicateRows]));
 return {preview:{state:'review_only' as const,digest,totalRows,documents:sources.length,uniqueImportCandidates:new Set(evidence.map(r=>r.mobile)).size,importEligible:evidence.length,identityHeld,scopeHeld,suppressed,withdrawalHeld,duplicateRows,marketingEligible:0,sendEnabled:false,phonesExposed:false,writeEnabled:PAPER_BATCH_WRITE_ENABLED},evidence};
}
export function paperReviewReceiptId(uid:string,requestId:string,digest:string){if(!id(uid)||!id(requestId)||!hex(digest))throw Error('Invalid review receipt identity');return hash(uid+':'+requestId);}
export function paperEvidenceId(e:Evidence){return hash(e.eventId+':'+e.eventRevision+':'+e.customerId+':'+hash(e.mobile)+':'+e.proofDigest);}
