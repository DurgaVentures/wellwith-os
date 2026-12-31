/** Stable exact owner proof digest and epoch claim identity. No provider access. */
import {createHash} from 'node:crypto';
import type {OwnerSignedProof} from './ownerSignedChallenge.js';
export function visualOwnerProofDigest(p:OwnerSignedProof){
 return createHash('sha256').update(JSON.stringify(['visual-owner-proof-v1',p.schema,p.challengeId,p.purpose,p.scope.accountId,p.scope.phoneNumberId,p.ownerUid,p.ownerRevision,p.recipientHash,p.conversationId,p.sourceMessageId,p.sourceAtMs,p.automationRevision,p.consumedAtMs,p.expiresAtMs])).digest('hex');
}
export const visualOwnerRunPath=(scopeKey:string,epoch:number)=>'automationWorkflowRuntime/'+scopeKey+'/ownerRuns/'+String(epoch);
