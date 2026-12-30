/** Dormant deletion design contract. No Firestore, callable, worker or provider I/O.
 * All evidence must eventually be assembled by a trusted server transaction.
 * No production writer currently provides reference-completeness protocol v1.
 */
import {createHash} from 'node:crypto';
export const WORKFLOW_DELETE_EXECUTION_ENABLED=false as const;
export const DELETE_LIMITS={versions:80,receipts:160,childBytes:4*1024*1024,reviewMs:5*60*1000} as const;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const int=(x:unknown,min:number,max:number):x is number=>Number.isSafeInteger(x)&&Number(x)>=min&&Number(x)<=max;
const exact=(x:unknown,k:string[]):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(key=>Object.hasOwn(x,key));
export type DeleteActor={uid:string;role:string;activeProfileRole:string;active:boolean;scopeKey:string};
export type DeleteRoot={workflowId:string;scopeKey:string;name:string;schemaVersion:number;deletionEligibilityVersion:number;draftRevision:number;draftDigest:string;archived:boolean;publicationVersion:number;publishedDraftRevision:number|null;activeVersion:number|null;activationState:string;activationEpoch:number;deletionLocked:boolean};
export type LifecycleEvidence={workflowId:string;scopeKey:string;protocolVersion:number;createdAtomicallyWithDraft:boolean;referenceRegistryComplete:boolean;generation:number;everPublished:boolean;state:string;publicationBindings:number;runtimeRuns:number;outboxItems:number;externalRefs:number;unknownRefs:boolean};
export type VersionEvidence={id:string;scopeKey:string;schemaVersion:number;kind:string;revision:number;digest:string;computedDigest:string;executionEnabled:boolean;publicationEnabled:boolean;bytes:number};
export type ReceiptEvidence={id:string;scopeKey:string;action:string;revision:number;fingerprint:string;bytes:number};
export type DeleteEvidence={root:DeleteRoot;lifecycle:LifecycleEvidence|null;children:{complete:boolean;collections:string[];unknownDescendants:boolean;versions:VersionEvidence[];receipts:ReceiptEvidence[]}};
export type DeleteReview={reviewId:string;actorUid:string;scopeKey:string;workflowId:string;draftRevision:number;draftDigest:string;generation:number;evidenceDigest:string;versionCount:number;receiptCount:number;confirmation:string;createdAtMs:number;expiresAtMs:number;executionEnabled:false};
export type DeleteRequest={action:'deleteDraft';workflowId:string;requestId:string;reviewId:string;expectedRevision:number;expectedDigest:string;confirmation:string};
export type DeletionAudit={kind:'never_published_draft_deleted';schemaVersion:1;workflowId:string;scopeKey:string;actorUid:string;requestFingerprint:string;reviewId:string;finalRevision:number;finalDigest:string;generation:number;versionCount:number;receiptCount:number;evidenceDigest:string;deletedAtMs:number};
const permitted=(a:DeleteActor)=>!!a&&typeof a.uid==='string'&&a.uid.length>0&&a.uid.length<=128&&!a.uid.includes('/')&&a.active===true&&['owner','super_admin'].includes(a.role)&&a.activeProfileRole===a.role&&digest(a.scopeKey);
function issueList(e:DeleteEvidence,a:DeleteActor):string[]{
 const issues:string[]=[],r=e?.root,g=e?.lifecycle,c=e?.children;
 if(!permitted(a))issues.push('owner-role');
 if(!r||!uuid(r.workflowId)||!digest(r.scopeKey)||r.scopeKey!==a?.scopeKey||r.schemaVersion!==1||r.deletionEligibilityVersion!==1||typeof r.name!=='string'||!r.name.trim()||r.name.length>80||/[\x00-\x1f\x7f]/.test(r.name)||!digest(r.draftDigest)||!int(r.draftRevision,1,DELETE_LIMITS.versions))issues.push('new-draft-marker-or-identity');
 if(!r||r.archived!==true||r.publicationVersion!==0||r.publishedDraftRevision!==null||r.activeVersion!==null||r.activationState!=='off'||r.activationEpoch!==0||r.deletionLocked!==false)issues.push('not-never-published-archived');
 if(!g||g.protocolVersion!==1||g.createdAtomicallyWithDraft!==true||g.referenceRegistryComplete!==true||g.workflowId!==r?.workflowId||g.scopeKey!==r?.scopeKey||!int(g.generation,0,Number.MAX_SAFE_INTEGER-1)||g.everPublished!==false||g.state!=='draft_only'||g.publicationBindings!==0||g.runtimeRuns!==0||g.outboxItems!==0||g.externalRefs!==0||g.unknownRefs!==false)issues.push('reference-completeness-unproven');
 if(!c||c.complete!==true||c.unknownDescendants!==false||!Array.isArray(c.collections)||c.collections.length!==2||new Set(c.collections).size!==2||!c.collections.includes('versions')||!c.collections.includes('receipts')||!Array.isArray(c.versions)||!Array.isArray(c.receipts)||c.versions.length>DELETE_LIMITS.versions||c.receipts.length>DELETE_LIMITS.receipts||c.versions.some(v=>!v||typeof v!=='object'||Array.isArray(v))||c.receipts.some(v=>!v||typeof v!=='object'||Array.isArray(v))){issues.push('unbounded-or-unknown-children');return issues;}
 const versions=c.versions.slice().sort((x,y)=>x.revision-y.revision),receipts=c.receipts;
 if(!r||versions.length!==r.draftRevision||versions.some((v,i)=>v.id!=='draft-'+(i+1)||v.revision!==i+1||v.scopeKey!==r.scopeKey||v.schemaVersion!==1||v.kind!=='draft_snapshot'||v.executionEnabled!==false||v.publicationEnabled!==false||!digest(v.digest)||v.computedDigest!==v.digest||!int(v.bytes,1,64*1024))||versions.at(-1)?.digest!==r?.draftDigest)issues.push('version-integrity');
 if(!r||new Set(receipts.map(v=>v.id)).size!==receipts.length||receipts.some(v=>!digest(v.id)||v.scopeKey!==r.scopeKey||!['save','restore','archive','unarchive'].includes(v.action)||!int(v.revision,1,r.draftRevision)||!digest(v.fingerprint)||!int(v.bytes,1,16*1024)))issues.push('receipt-integrity');
 for(let rev=1;rev<=versions.length;rev++)if(receipts.filter(v=>v.revision===rev&&['save','restore'].includes(v.action)).length!==1){issues.push('receipt-version-coverage');break;}
 if([...versions,...receipts].reduce((n,v)=>n+v.bytes,0)>DELETE_LIMITS.childBytes)issues.push('child-byte-limit');
 return issues;
}
function evidenceDigest(e:DeleteEvidence){const r=e.root,g=e.lifecycle!,c=e.children;return hash(['workflow-delete-review-v1',r.workflowId,r.scopeKey,hash(r.name),r.schemaVersion,r.deletionEligibilityVersion,r.draftRevision,r.draftDigest,r.archived,r.publicationVersion,r.publishedDraftRevision,r.activeVersion,r.activationState,r.activationEpoch,r.deletionLocked,g.protocolVersion,g.generation,g.state,g.everPublished,g.publicationBindings,g.runtimeRuns,g.outboxItems,g.externalRefs,g.unknownRefs,c.versions.slice().sort((a,b)=>a.revision-b.revision).map(v=>[v.id,v.digest,v.bytes]),c.receipts.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(v=>[v.id,v.action,v.revision,v.fingerprint,v.bytes])]);}
export function reviewFutureDraftDeletion(e:DeleteEvidence,a:DeleteActor,reviewId:string,now:number):{eligibleForFutureReview:boolean;executionEnabled:false;issues:string[];review?:DeleteReview}{
 const issues=issueList(e,a);if(!uuid(reviewId)||!int(now,1,Number.MAX_SAFE_INTEGER-DELETE_LIMITS.reviewMs))issues.push('review-identity');
 if(issues.length)return {eligibleForFutureReview:false,executionEnabled:false,issues};
 const r=e.root,g=e.lifecycle!;return {eligibleForFutureReview:true,executionEnabled:false,issues:[],review:{reviewId,actorUid:a.uid,scopeKey:r.scopeKey,workflowId:r.workflowId,draftRevision:r.draftRevision,draftDigest:r.draftDigest,generation:g.generation,evidenceDigest:evidenceDigest(e),versionCount:e.children.versions.length,receiptCount:e.children.receipts.length,confirmation:'DELETE '+r.name,createdAtMs:now,expiresAtMs:now+DELETE_LIMITS.reviewMs,executionEnabled:false}};
}
function requestValid(v:unknown):v is DeleteRequest{return exact(v,['action','workflowId','requestId','reviewId','expectedRevision','expectedDigest','confirmation'])&&v.action==='deleteDraft'&&uuid(v.workflowId)&&uuid(v.requestId)&&uuid(v.reviewId)&&int(v.expectedRevision,1,DELETE_LIMITS.versions)&&digest(v.expectedDigest)&&typeof v.confirmation==='string'&&v.confirmation.length<=87;}
function fingerprint(a:DeleteActor,r:DeleteRequest){return hash(['workflow-delete-request-v1',a.uid,a.scopeKey,r.workflowId,r.requestId,r.reviewId,r.expectedRevision,r.expectedDigest,hash(r.confirmation)]);}
export function checkFutureDeletionCommit(e:DeleteEvidence|null,storedReview:DeleteReview|null,a:DeleteActor,request:unknown,now:number,priorAudit:DeletionAudit|null=null):{state:'held'|'would_delete'|'would_replay';executionEnabled:false;reason:string;audit?:DeletionAudit}{
 const held=(reason:string)=>({state:'held' as const,executionEnabled:false as const,reason});
 if(!permitted(a)||!requestValid(request)||!int(now,1,Number.MAX_SAFE_INTEGER))return held('invalid-actor-or-request');
 const f=fingerprint(a,request);
 if(priorAudit){if(e!==null)return held('tombstone-root-conflict');if(priorAudit.kind!=='never_published_draft_deleted'||priorAudit.schemaVersion!==1||priorAudit.workflowId!==request.workflowId||priorAudit.scopeKey!==a.scopeKey||priorAudit.actorUid!==a.uid||priorAudit.requestFingerprint!==f||priorAudit.reviewId!==request.reviewId||priorAudit.finalRevision!==request.expectedRevision||priorAudit.finalDigest!==request.expectedDigest)return held('tombstone-conflict');return {state:'would_replay',executionEnabled:false,reason:'exact-prior-audit',audit:priorAudit};}
 if(!e||!storedReview)return held('missing-trusted-evidence');
 const issues=issueList(e,a);if(issues.length)return held(issues.join(','));
 const r=e.root,g=e.lifecycle!,v=storedReview;
 if(v.executionEnabled!==false||v.reviewId!==request.reviewId||v.actorUid!==a.uid||v.scopeKey!==a.scopeKey||v.workflowId!==request.workflowId||r.workflowId!==request.workflowId||v.draftRevision!==request.expectedRevision||r.draftRevision!==request.expectedRevision||v.draftDigest!==request.expectedDigest||r.draftDigest!==request.expectedDigest||v.generation!==g.generation||v.evidenceDigest!==evidenceDigest(e)||v.versionCount!==e.children.versions.length||v.receiptCount!==e.children.receipts.length||!int(v.createdAtMs,1,Number.MAX_SAFE_INTEGER-DELETE_LIMITS.reviewMs)||v.expiresAtMs!==v.createdAtMs+DELETE_LIMITS.reviewMs||now<v.createdAtMs||now>=v.expiresAtMs)return held('review-drift-or-expired');
 if(request.confirmation!==v.confirmation||v.confirmation!=='DELETE '+r.name)return held('confirmation-mismatch');
 const audit:DeletionAudit={kind:'never_published_draft_deleted',schemaVersion:1,workflowId:r.workflowId,scopeKey:r.scopeKey,actorUid:a.uid,requestFingerprint:f,reviewId:v.reviewId,finalRevision:r.draftRevision,finalDigest:r.draftDigest,generation:g.generation,versionCount:v.versionCount,receiptCount:v.receiptCount,evidenceDigest:v.evidenceDigest,deletedAtMs:now};
 return {state:'would_delete',executionEnabled:false,reason:'synthetic-plan-only',audit};
}
