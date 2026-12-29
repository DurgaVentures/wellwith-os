/** Source-only private review planner. No provider call, no consent write.
 * Inputs must come from a protected reader/verified paper roster import, never
 * from browser-provided booleans. Marketing eligibility is a review count only. */
import {rehearseExhibitionInstallMessage} from './exhibitionInstallTemplateDraft.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
export const EXHIBITION_INSTALL_REVIEW_ENABLED=false;
export const MARKETING_SCOPE='whatsapp-offers-app-install';
export type Candidate={eventId:string;customerId:string;mobile:string;customerActive:boolean;identityVerified:boolean;rosterVerified:boolean};
export type Evidence={eventId:string;eventRevision:string;customerId:string;mobile:string;scope:string;source:'recorded-explicit-marketing'|'paper-signed-roster';evidenceRef:string;capturedDate:string;verifiedBy:string;proofDigest:string;explicitYes:boolean};
export type Suppression={mobile:string;knownStop:boolean;withdrawal:boolean;currentOfferDecline:boolean;historyComplete:boolean;paperWithdrawalReviewComplete:boolean};
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const phone=(s:unknown)=>{if(typeof s!=='string'||!/^[+0-9 ()-]+$/.test(s.trim()))return '';let n=s.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';};
const day=(s:unknown)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const held=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false});
export function reviewExhibitionInstallRoster(event:EventSnapshot,candidates:Candidate[],evidence:Evidence[],suppression:Suppression[],complete:boolean,asOf:string){
 const message=rehearseExhibitionInstallMessage(event?.eventName);
 if(!event||!id(event.id)||!hash(event.revision)||!day(event.startDate)||!day(event.endDate)||event.startDate>event.endDate||!day(asOf)||asOf<event.startDate||!message.ready)return held('exact_event_review');
 if(complete!==true||!Array.isArray(candidates)||!Array.isArray(evidence)||!Array.isArray(suppression)||candidates.length>6000||evidence.length>3000||suppression.length>3000)return held('incomplete_source');
 const byPhone=new Map<string,Candidate[]>(),byCustomer=new Map<string,Set<string>>();
 let invalidRows=0;
 for(const c of candidates){if(!c||c.eventId!==event.id)return held('foreign_event');const n=phone(c.mobile);if(!n||!id(c.customerId)){invalidRows++;continue;}const rows=byPhone.get(n)??[];rows.push(c);byPhone.set(n,rows);const p=byCustomer.get(c.customerId)??new Set<string>();p.add(n);byCustomer.set(c.customerId,p);}
 if(byPhone.size>1000)return held('audience_cap');
 const ev=new Map<string,Evidence[]>(),sp=new Map<string,Suppression[]>();
 for(const p of evidence){const n=phone(p?.mobile);if(!n||p.eventId!==event.id||!byPhone.has(n))return held('foreign_paper_or_consent');const a=ev.get(n)??[];a.push(p);ev.set(n,a);}
 for(const p of suppression){const n=phone(p?.mobile);if(!n||!byPhone.has(n))return held('foreign_suppression');const a=sp.get(n)??[];a.push(p);sp.set(n,a);}
 const counts={identityHeld:0,knownSuppressed:0,suppressionUnverified:0,evidenceMissing:0,evidenceConflict:0,reviewEligible:0,verifiedPaper:0,recordedExplicit:0};
 let duplicates=0;
 for(const [n,rows] of byPhone){duplicates+=rows.length-1;
  const ids=new Set(rows.map(x=>x.customerId)),customerId=rows[0].customerId;
  const stops=sp.get(n)??[];
  if(stops.some(x=>x.knownStop===true||x.withdrawal===true||x.currentOfferDecline===true)){counts.knownSuppressed++;continue;}
  if(ids.size!==1||byCustomer.get(customerId)?.size!==1||rows.some(x=>x.customerActive!==true||x.identityVerified!==true||x.rosterVerified!==true)){counts.identityHeld++;continue;}
  if(!stops.length||stops.some(x=>x.historyComplete!==true||x.paperWithdrawalReviewComplete!==true||x.knownStop!==false||x.withdrawal!==false||x.currentOfferDecline!==false)){counts.suppressionUnverified++;continue;}
  const proofs=ev.get(n)??[];
  if(!proofs.length){counts.evidenceMissing++;continue;}
  if(proofs.some(p=>p.customerId!==customerId||p.eventRevision!==event.revision||p.scope!==MARKETING_SCOPE||!['paper-signed-roster','recorded-explicit-marketing'].includes(p.source)||p.explicitYes!==true||!id(p.verifiedBy)||!id(p.evidenceRef)||!hash(p.proofDigest)||!day(p.capturedDate)||p.capturedDate>asOf||(p.source==='paper-signed-roster'&&(p.capturedDate<event.startDate||p.capturedDate>event.endDate)))){counts.evidenceConflict++;continue;}
  counts.reviewEligible++;if(proofs.some(p=>p.source==='paper-signed-roster'))counts.verifiedPaper++;else counts.recordedExplicit++;
 }
 return {state:'preview_only' as const,eventId:event.id,eventLabel:event.eventName,eventStart:event.startDate,eventEnd:event.endDate,uniqueCandidateNumbers:byPhone.size,invalidRows,duplicates,...counts,marketingEligible:0,sendEnabled:false,submissionEnabled:false,phonesExposed:false,message};
}
export function planExhibitionInstallRosterReview(...input:Parameters<typeof reviewExhibitionInstallRoster>){if(!EXHIBITION_INSTALL_REVIEW_ENABLED)return held('release_disabled');return reviewExhibitionInstallRoster(...input);}
