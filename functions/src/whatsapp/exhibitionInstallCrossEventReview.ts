/** Private, disconnected cross-event review. No provider requests, writes or exported identities.
 * The selected ID/revision manifest and all complete roster/evidence inputs must be
 * obtained from a future protected reader, never a browser-provided attestation. */
import {reviewExhibitionInstallRoster,type Candidate,type Evidence,type Suppression} from './exhibitionInstallReview.js';
import {rehearseExhibitionInstallMessage,verifiedExhibitionInstallTemplateCatalog} from './exhibitionInstallTemplateDraft.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
export const CROSS_EVENT_INSTALL_REVIEW_ENABLED=false;
export const CROSS_EVENT_LIMITS={events:50,candidates:20000,evidence:10000,suppression:10000,uniquePhones:5000} as const;
export type EventManifestEntry={id:string;revision:string};
export type PrivateRecipient={mobile:string;customerId:string;eventId:string;eventRevision:string;eventLabel:string;evidenceDigest:string[]};
type Group={candidates:Candidate[];evidence:Evidence[];suppression:Suppression[];ids:Set<string>};
const phone=(s:unknown)=>{if(typeof s!=='string'||!/^[+0-9 ()-]+$/.test(s.trim()))return '';let n=s.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';};
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const held=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false});
function reviewPrivate(onRecipient:((recipient:PrivateRecipient)=>void)|null,manifest:EventManifestEntry[],events:EventSnapshot[],candidates:Candidate[],proofs:Evidence[],suppression:Suppression[],complete:boolean,asOf:string,providerCatalog:unknown){
 const l=CROSS_EVENT_LIMITS;
 if(complete!==true||![manifest,events,candidates,proofs,suppression].every(Array.isArray)||manifest.length<1||manifest.length>l.events||events.length!==manifest.length||candidates.length>l.candidates||proofs.length>l.evidence||suppression.length>l.suppression)return held('incomplete_or_capped_sources');
 const selection=new Map(manifest.map(x=>[x?.id,x?.revision])),byEvent=new Map(events.map(e=>[e?.id,e]));
 if(selection.size!==manifest.length||byEvent.size!==events.length||events.some(e=>!id(e?.id)||selection.get(e.id)!==e.revision||reviewExhibitionInstallRoster(e,[],[],[],true,asOf).state!=='preview_only'))return held('exact_event_manifest_review');
 // An overlapping same-name event is never automatically merged or counted.
 // A protected alias-reconciliation reader must supply one canonical event
 // only after reviewing exact identities and row provenance; no inference.
 const normalizedLabel=(label:string)=>label.normalize('NFKC').toLocaleLowerCase('en-IN').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 for(let i=0;i<events.length;i++)for(let j=i+1;j<events.length;j++){
  const a=events[i],b=events[j];
  if(normalizedLabel(a.eventName)===normalizedLabel(b.eventName)&&a.startDate<=b.endDate&&b.startDate<=a.endDate)return held('overlapping_event_alias_review');
 }
 const groups=new Map<string,Group>(),byCustomer=new Map<string,Set<string>>();
 let invalidRows=0;
 for(const c of candidates){
  if(!c||!byEvent.has(c.eventId))return held('foreign_event');
  const n=phone(c.mobile);if(!n||!id(c.customerId)){invalidRows++;continue;}
  const g=groups.get(n)??{candidates:[],evidence:[],suppression:[],ids:new Set<string>()};g.candidates.push(c);g.ids.add(c.customerId);groups.set(n,g);
  const nums=byCustomer.get(c.customerId)??new Set<string>();nums.add(n);byCustomer.set(c.customerId,nums);
 }
 if(groups.size>l.uniquePhones)return held('audience_cap_review');
 for(const p of proofs){const g=groups.get(phone(p?.mobile));if(!g||!byEvent.has(p?.eventId)||!g.candidates.some(c=>c.eventId===p.eventId))return held('foreign_paper_or_consent');g.evidence.push(p);}
 for(const p of suppression){const g=groups.get(phone(p?.mobile));if(!g)return held('foreign_suppression');g.suppression.push(p);}
 const counts={identityHeld:0,knownSuppressed:0,suppressionUnverified:0,evidenceMissing:0,evidenceConflict:0,recencyAmbiguous:0,reviewEligible:0,verifiedPaper:0,recordedExplicit:0};
 const perEvent=events.map(e=>({eventId:e.id,eventLabel:e.eventName,eventStart:e.startDate,eventEnd:e.endDate,eventRevision:e.revision,uniqueCandidates:0,chosenForReview:0,message:rehearseExhibitionInstallMessage(e.eventName)}));
 const eventCounts=new Map(perEvent.map(e=>[e.eventId,e]));
 let duplicateRows=0,crossEventDuplicateNumbers=0;
 for(const g of groups.values()){
  duplicateRows+=g.candidates.length-1;
  const eventIds=[...new Set(g.candidates.map(c=>c.eventId))];if(eventIds.length>1)crossEventDuplicateNumbers++;
  for(const eventId of eventIds)eventCounts.get(eventId)!.uniqueCandidates++;
  if(g.suppression.some(x=>x.knownStop===true||x.withdrawal===true||x.currentOfferDecline===true)){counts.knownSuppressed++;continue;}
  if(g.ids.size!==1||[...g.ids].some(cid=>byCustomer.get(cid)?.size!==1)||g.candidates.some(c=>c.customerActive!==true||c.identityVerified!==true||c.rosterVerified!==true)){counts.identityHeld++;continue;}
  if(!g.suppression.length||g.suppression.some(x=>x.historyComplete!==true||x.paperWithdrawalReviewComplete!==true||x.knownStop!==false||x.withdrawal!==false||x.currentOfferDecline!==false)){counts.suppressionUnverified++;continue;}
  const eligible:{event:EventSnapshot;paper:boolean}[]=[];let conflict=false;
  for(const eid of eventIds){
   const event=byEvent.get(eid)!;
   const r=reviewExhibitionInstallRoster(event,g.candidates.filter(c=>c.eventId===eid),g.evidence.filter(p=>p.eventId===eid),g.suppression,true,asOf);
   if(r.state!=='preview_only'||r.evidenceConflict||r.identityHeld||r.knownSuppressed||r.suppressionUnverified){conflict=true;break;}
   if(r.reviewEligible===1)eligible.push({event,paper:r.verifiedPaper===1});
  }
  if(conflict){counts.evidenceConflict++;continue;}
  if(!eligible.length){counts.evidenceMissing++;continue;}
  eligible.sort((a,b)=>b.event.endDate.localeCompare(a.event.endDate)||b.event.startDate.localeCompare(a.event.startDate));
  const winner=eligible[0],next=eligible[1];
  if(next&&winner.event.endDate===next.event.endDate&&winner.event.startDate===next.event.startDate){counts.recencyAmbiguous++;continue;}
  counts.reviewEligible++;if(winner.paper)counts.verifiedPaper++;else counts.recordedExplicit++;
  eventCounts.get(winner.event.id)!.chosenForReview++;
  onRecipient?.({mobile:phone(g.candidates[0].mobile),customerId:g.candidates[0].customerId,eventId:winner.event.id,eventRevision:winner.event.revision,eventLabel:winner.event.eventName,evidenceDigest:g.evidence.filter(p=>p.eventId===winner.event.id).map(p=>p.proofDigest).sort()});
 }
 return {state:'preview_only' as const,selectedEvents:perEvent,uniqueCandidateNumbers:groups.size,invalidRows,duplicateRows,crossEventDuplicateNumbers,...counts,providerTemplateVerified:verifiedExhibitionInstallTemplateCatalog(providerCatalog),marketingEligible:0,sendEnabled:false,submissionEnabled:false,phonesExposed:false};
}
export function reviewCrossEventInstallRoster(...input:Parameters<typeof reviewPrivate> extends [unknown,...infer Rest]?Rest:never){return reviewPrivate(null,...input);}
/** Server-only recipient snapshot. Never return this from a callable. */
export function preparePrivateCrossEventInstallSnapshot(...input:Parameters<typeof reviewCrossEventInstallRoster>){
 const recipients:PrivateRecipient[]=[];const review=reviewPrivate(r=>recipients.push(r),...input);
 return {review,recipients:review.state==='preview_only'&&review.providerTemplateVerified?recipients:[]};
}
export function planCrossEventInstallRosterReview(...input:Parameters<typeof reviewCrossEventInstallRoster>){return CROSS_EVENT_INSTALL_REVIEW_ENABLED?reviewCrossEventInstallRoster(...input):held('release_disabled');}
