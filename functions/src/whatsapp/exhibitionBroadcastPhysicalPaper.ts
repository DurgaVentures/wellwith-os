/** Physical paper roster attestation is distinct from independently reviewed
 * scanned/signed rows. The owner must review the exact immutable roster and
 * physical records; no inferred consent, timestamps, signatures or proof. */
import {createHash} from 'node:crypto';
import {MARKETING_SCOPE} from './exhibitionInstallReview.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
import type {PaperMember} from './exhibitionBroadcastPaperBatch.js';
export const PHYSICAL_PAPER_WRITES_ENABLED=true;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const text=(x:unknown,max:number)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\u0000-\u001f{}]/.test(x);
const date=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export type PhysicalEventSource={eventId:string;eventRevision:string;sourceLocation:string;batchReference:string;captureStartDate:string;captureEndDate:string;exactScopeText:string};
export type PhysicalKnownSuppression={customerId:string;mobile:string;knownStop:boolean;currentOfferDecline:boolean;storedHistoryComplete:boolean;knownWithdrawal:boolean;currentProfileEvidenceDigest:string};
export type PhysicalProof={source:'owner-attested-physical-paper';customerId:string;mobile:string;eventId:string;eventRevision:string;scope:typeof MARKETING_SCOPE;captureStartDate:string;captureEndDate:string;sourceLocation:string;batchReference:string;scopeTextDigest:string;ownerUid:string;digest:string;rosterBinding?:string;rosterBindingSources?:{path:string;revision:string}[]};
export function planPhysicalPaperReview(uid:string,events:EventSnapshot[],sources:PhysicalEventSource[],members:PaperMember[],suppression:PhysicalKnownSuppression[],complete:boolean){
 const hold=(reason:string)=>({preview:{state:'review_required' as const,reason,importEligible:0,marketingEligible:0,sendEnabled:false,phonesExposed:false},proofs:[] as PhysicalProof[]});
 if(!id(uid)||complete!==true||!Array.isArray(events)||!Array.isArray(sources)||!Array.isArray(members)||!Array.isArray(suppression)||events.length<1||sources.length!==events.length||events.some(e=>!id(e.id))||new Set(events.map(e=>e.id)).size!==events.length||new Set(sources.map(s=>s.eventId)).size!==sources.length||members.length>400)return hold('complete_canonical_roster_required');
 const byEvent=new Map(events.map(e=>[e.id,e])),bySource=new Map(sources.map(s=>[s.eventId,s]));
 for(const s of sources){const e=byEvent.get(s.eventId);if(!e||s.eventRevision!==e.revision||!text(s.sourceLocation,150)||!text(s.batchReference,100)||!date(s.captureStartDate)||!date(s.captureEndDate)||s.captureStartDate<e.startDate||s.captureEndDate>e.endDate||s.captureStartDate>s.captureEndDate||!text(s.exactScopeText,500))return hold('exact_physical_source_and_scope_required');}
 const stops=new Map<string,PhysicalKnownSuppression[]>();for(const s of suppression){const key=s.customerId+':'+s.mobile,list=stops.get(key)??[];list.push(s);stops.set(key,list);}
 const uniqueMembers=new Set<string>(),proofs:PhysicalProof[]=[],reviewRows:string[][]=[];
 let suppressed=0,identityHeld=0,historyHeld=0;
 for(const m of members){
  const key=m.eventId+':'+m.customerId+':'+m.mobile;if(uniqueMembers.has(key))return hold('duplicate_exact_membership');uniqueMembers.add(key);
  const source=bySource.get(m.eventId);if(!source||source.eventRevision!==m.eventRevision||!id(m.customerId)||!(/^[6-9]\d{9}$/).test(m.mobile)||m.active!==true){identityHeld++;continue;}
  const checks=stops.get(m.customerId+':'+m.mobile)??[];
  if(checks.some(s=>s.knownStop===true||s.currentOfferDecline===true||s.knownWithdrawal===true)){suppressed++;continue;}
  if(checks.length!==1||checks.some(s=>s.storedHistoryComplete!==true||s.knownStop!==false||s.currentOfferDecline!==false||s.knownWithdrawal!==false||!(/^[a-f0-9]{64}$/).test(s.currentProfileEvidenceDigest))){historyHeld++;continue;}
  const scopeTextDigest=hash(source.exactScopeText),digest=hash(JSON.stringify([uid,m.eventId,m.eventRevision,m.customerId,m.mobile,hash(m.name??''),source.batchReference,source.sourceLocation,source.captureStartDate,source.captureEndDate,scopeTextDigest,checks[0].currentProfileEvidenceDigest,...(m.rosterBinding?[m.rosterBinding]:[])]));
  proofs.push({source:'owner-attested-physical-paper',customerId:m.customerId,mobile:m.mobile,eventId:m.eventId,eventRevision:m.eventRevision,scope:MARKETING_SCOPE,captureStartDate:source.captureStartDate,captureEndDate:source.captureEndDate,sourceLocation:source.sourceLocation,batchReference:source.batchReference,scopeTextDigest,ownerUid:uid,digest,...(m.rosterBinding?{rosterBinding:m.rosterBinding,rosterBindingSources:m.rosterBindingSources}:{})});
  reviewRows.push([m.eventId,m.customerId,m.mobile,digest]);
 }
 const digest=hash(JSON.stringify([uid,events.map(e=>[e.id,e.revision]).sort((a,b)=>a[0].localeCompare(b[0])),sources.map(s=>[s.eventId,s.eventRevision,s.sourceLocation,s.batchReference,s.captureStartDate,s.captureEndDate,hash(s.exactScopeText)]).sort((a,b)=>a[0].localeCompare(b[0])),reviewRows.sort((a,b)=>a.join(':').localeCompare(b.join(':'))),members.length,suppressed,identityHeld,historyHeld]));
 return {preview:{state:'review_only' as const,digest,exactMembershipRows:members.length,uniqueReviewCustomers:new Set(proofs.map(p=>p.mobile)).size,importEligible:proofs.length,suppressed,identityHeld,historyHeld,marketingEligible:0,sendEnabled:false,phonesExposed:false,writeEnabled:PHYSICAL_PAPER_WRITES_ENABLED},proofs};
}
export function confirmPhysicalPaperReview(review:{digest:string;count:number;scopeConfirmed:boolean;everyListedRowMatched:boolean;allKnownOfflineWithdrawalsReviewed:boolean},fresh:{preview:{state:string;digest?:string;importEligible:number}}){
 return !!review&&review.scopeConfirmed===true&&review.everyListedRowMatched===true&&review.allKnownOfflineWithdrawalsReviewed===true&&fresh.preview.state==='review_only'&&review.digest===fresh.preview.digest&&review.count===fresh.preview.importEligible&&review.count>0;
}
