/** Draft paper evidence intake contract. No persistence. The input is a
 * reviewer request, never an opt-in. The protected reader must independently
 * verify document content/identity/withdrawal record before building Evidence. */
import {MARKETING_SCOPE,type Evidence} from './exhibitionInstallReview.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
const id=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const hex=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const date=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export type PaperReviewRequest={eventId:string;eventRevision:string;documentRef:string;rowReference:string;capturedDate:string;scope:string;reviewerAttestation:boolean};
type VerifiedSource={customerId:string;mobile:string;eventMembershipVerified:boolean;exactDocumentRef:string;exactRowReference:string;proofDigest:string;explicitMarketingWordingVerified:boolean;signatureOrRecordedExplicitYesVerified:boolean;withdrawalSourcesComplete:boolean;withdrawn:boolean};
/** Never receives VerifiedSource from browser. Proof reviewer must bind
 * exact document reference/row to a single current matched identity. */
export function preparePaperReviewEvidence(event:EventSnapshot,request:PaperReviewRequest,source:VerifiedSource,ownerUid:string):Evidence|null{
 if(!event||!request||!source||!id(ownerUid)||!id(event.id)||!hex(event.revision)||request.eventId!==event.id||request.eventRevision!==event.revision||!id(request.documentRef)||!id(request.rowReference)||!date(request.capturedDate)||request.capturedDate<event.startDate||request.capturedDate>event.endDate||request.scope!==MARKETING_SCOPE||request.reviewerAttestation!==true||!id(source.customerId)||!/^([6-9]\d{9})$/.test(source.mobile)||source.eventMembershipVerified!==true||source.exactDocumentRef!==request.documentRef||source.exactRowReference!==request.rowReference||!hex(source.proofDigest)||source.explicitMarketingWordingVerified!==true||source.signatureOrRecordedExplicitYesVerified!==true||source.withdrawalSourcesComplete!==true||source.withdrawn!==false)return null;
 return {eventId:event.id,eventRevision:event.revision,customerId:source.customerId,mobile:source.mobile,scope:MARKETING_SCOPE,source:'paper-signed-roster',evidenceRef:request.documentRef,capturedDate:request.capturedDate,verifiedBy:ownerUid,proofDigest:source.proofDigest,explicitYes:true};
}
export const PAPER_EVIDENCE_WRITES_ENABLED=false;
