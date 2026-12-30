/** Protected enrolled-customer fence. No enrollment creation, sender, trigger or provider access.
 * Call inside the same transaction as a credential mutation, BEFORE any writes.
 * Missing fence is an intentional no-op for all non-enrolled existing customers.
 */
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
export type EnrollmentMutation='issue_pin'|'reset_pin'|'disable'|'mobile_change'|'pin_change'|'recreate_pin'|'service_preference_withdrawal';
export async function readEnrollmentFence(db:Firestore,tx:Transaction,customerId:string){
 const ref=db.doc('whatsappOrderIdentityEpochs/'+customerId),snap=await tx.get(ref);
 if(!snap.exists)return null;
 const v=snap.data()!;
 if(v.schema!==1||v.customerId!==customerId||!Number.isSafeInteger(v.epoch)||v.epoch<1||v.epoch>=Number.MAX_SAFE_INTEGER||!['active','revoked'].includes(v.status))throw new HttpsError('failed-precondition','Order update enrollment requires review. Customer access was not changed.');
 return {ref,epoch:Number(v.epoch)};
}
export function revokeEnrollmentFence(tx:Transaction,fence:Awaited<ReturnType<typeof readEnrollmentFence>>,reason:EnrollmentMutation,actorUid:string){
 if(!fence)return false;
 tx.update(fence.ref,{status:'revoked',epoch:fence.epoch+1,revokedAt:FieldValue.serverTimestamp(),revokedBy:actorUid,revocationReason:reason});
 return true;
}
