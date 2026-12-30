/** One-time promised app-link owner attestation, NOT a permanent opt-in,
 * paper transcription, independently inspected row, or offline STOP audit. */
import {createHash} from 'node:crypto';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
import type {PaperMember} from './exhibitionBroadcastPaperBatch.js';
import type {PhysicalKnownSuppression} from './exhibitionBroadcastPhysicalPaper.js';
export const PROMISED_LINK_VERSION='owner-promised-app-link-v1';
export const PROMISED_LINK_SCOPE='one-time-whatsapp-app-install-link';
export const PROMISED_LINK_STATEMENT='I obtained paper permission from the customers who supplied their number and promised to send the WELLWITH app/reorder link once on WhatsApp. Apply only to the exact matched exhibition roster, excluding recorded withdrawals and identity or history holds.';
export type PromisedLinkAttestation={version:typeof PROMISED_LINK_VERSION;sourceReferences:string[]};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
export function validPromisedLink(a:unknown):a is PromisedLinkAttestation{const v=a as PromisedLinkAttestation;return !!v&&v.version===PROMISED_LINK_VERSION&&Array.isArray(v.sourceReferences)&&v.sourceReferences.length>=1&&v.sourceReferences.length<=5&&new Set(v.sourceReferences).size===v.sourceReferences.length&&v.sourceReferences.every(s=>typeof s==='string'&&s.trim()===s&&s.length>=5&&s.length<=500&&!/[\u0000-\u001f]/.test(s));}
export type PromisedLinkProof={source:'owner-attested-promised-app-link';customerId:string;mobile:string;eventId:string;eventRevision:string;scope:typeof PROMISED_LINK_SCOPE;scopeTextDigest:string;ownerUid:string;digest:string;rosterBinding?:string;rosterBindingSources?:{path:string;revision:string}[];manifestDigest:string;attestationVersion:typeof PROMISED_LINK_VERSION;sourceReferences:string[]};
export function planPromisedLink(uid:string,events:EventSnapshot[],attestation:PromisedLinkAttestation,members:PaperMember[],checks:PhysicalKnownSuppression[],complete:boolean){
 const held=(reason:string)=>({preview:{state:'review_required' as const,reason,importEligible:0,marketingEligible:0,sendEnabled:false,phonesExposed:false},proofs:[] as PromisedLinkProof[]});
 if(!id(uid)||!validPromisedLink(attestation)||complete!==true||!events.length||events.length>50||events.some(e=>!id(e.id)||!hex(e.revision))||members.length>400||new Set(events.map(e=>e.id)).size!==events.length)return held('exact_promised_link_attestation_required');
 const byEvent=new Map(events.map(e=>[e.id,e.revision])),scopeTextDigest=hash([PROMISED_LINK_STATEMENT,PROMISED_LINK_VERSION,attestation.sourceReferences]),manifestDigest=hash(events.map(e=>[e.id,e.revision]).sort());
 const proofs:PromisedLinkProof[]=[],seen=new Set<string>();let suppressed=0,identityHeld=0,historyHeld=0;
 for(const m of members){const key=m.eventId+':'+m.customerId+':'+m.mobile;if(seen.has(key))return held('duplicate_exact_membership');seen.add(key);
  if(!m.active||!id(m.customerId)||!/^[6-9]\d{9}$/.test(m.mobile)||byEvent.get(m.eventId)!==m.eventRevision){identityHeld++;continue;}
  const matching=checks.filter(c=>c.customerId===m.customerId&&c.mobile===m.mobile);
  if(matching.some(c=>c.knownStop||c.currentOfferDecline||c.knownWithdrawal)){suppressed++;continue;}
  if(matching.length!==1||matching.some(c=>c.storedHistoryComplete!==true||c.knownStop!==false||c.currentOfferDecline!==false||c.knownWithdrawal!==false||!hex(c.currentProfileEvidenceDigest))){historyHeld++;continue;}
  const digest=hash([uid,m.eventId,m.eventRevision,m.customerId,m.mobile,hash(m.name??''),scopeTextDigest,manifestDigest,matching[0].currentProfileEvidenceDigest,m.rosterBinding??null]);
  proofs.push({source:'owner-attested-promised-app-link',customerId:m.customerId,mobile:m.mobile,eventId:m.eventId,eventRevision:m.eventRevision,scope:PROMISED_LINK_SCOPE,scopeTextDigest,ownerUid:uid,digest,manifestDigest,attestationVersion:PROMISED_LINK_VERSION,sourceReferences:[...attestation.sourceReferences],...(m.rosterBinding?{rosterBinding:m.rosterBinding,rosterBindingSources:m.rosterBindingSources}: {})});
 }
 const digest=hash([uid,manifestDigest,scopeTextDigest,proofs.map(p=>p.digest).sort(),members.length,suppressed,identityHeld,historyHeld]);
 return {preview:{state:'review_only' as const,digest,exactMembershipRows:members.length,uniqueReviewCustomers:new Set(proofs.map(p=>p.mobile)).size,importEligible:proofs.length,suppressed,identityHeld,historyHeld,marketingEligible:0,sendEnabled:false,phonesExposed:false,writeEnabled:true},proofs};
}
