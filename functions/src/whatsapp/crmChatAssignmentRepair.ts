/** Owner-only exact bounded assignment projection. No lead/history/queue updates.
 * This is deliberately separate from canonical transfer and access enforcement. */
import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {inspectCrmChatAssignmentDrift} from './crmChatAssignmentAudit.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const owner=(p:FirebaseFirestore.DocumentData|undefined,role:string)=>p?.status==='active'&&p.role===role&&['owner','super_admin'].includes(role);
export const MAX_ASSIGNMENT_PROJECTIONS=100;
export async function repairExactCrmChatAssignments(db:Firestore,uid:string,role:string,reviewDigest:string,expectedCount:number,requestId:string){
 if(!/^[a-f0-9]{64}$/.test(reviewDigest)||!Number.isSafeInteger(expectedCount)||expectedCount<1||expectedCount>MAX_ASSIGNMENT_PROJECTIONS||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))throw new HttpsError('invalid-argument','Review the exact assignment count before applying.');
 const receiptId=hash(uid+':'+requestId.toLowerCase()),fingerprint=hash(JSON.stringify(['crm-chat-projection-repair-v1',uid,reviewDigest,expectedCount])),rr=db.doc('crmAssignmentProjectionReceipts/'+receiptId);
 return db.runTransaction(async tx=>{
  const [actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(rr)]);
  if(!owner(actor.data(),role))throw new HttpsError('permission-denied','Owner access changed.');
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Assignment review request already used.');return {applied:prior.get('applied') as number,replayed:true};}
  const review=await inspectCrmChatAssignmentDrift(db,tx,uid,role);
  if(!review.summary.complete||review.summary.reviewDigest!==reviewDigest||review.proposals.length!==expectedCount)throw new HttpsError('failed-precondition','Assignments changed. Run the read-only check again.');
  // A safe candidate's existing exact lead owner is authoritative. Copy only
  // the projection metadata; never invent a historical assignment time.
  const projections=review.proposals.map(p=>{
   const assignedAt=p.leadAssignedAt===null?null:new Timestamp(p.leadAssignedAt[0],p.leadAssignedAt[1]);
   const after={assignedToUid:p.assigneeUid,staffAccessUid:p.assigneeUid,assignedToName:p.assigneeName,assignedAt,crmAssignmentLeadId:p.leadId,crmAssignmentHistoryId:p.leadHistoryId,crmAssignmentProjectionReceiptId:receiptId};
   return {p,after};
  });
  for(const {p,after} of projections)tx.update(db.doc('whatsappConversations/'+p.conversationId),after);
  // Private receipt captures exact preimage and after-projection. Future
  // rollback must separately CAS the receipt marker+all assignment fields,
  // canonical lead ownership/history and absence of newly granted invoice
  // permission; this path deliberately cannot roll back or clear assignments.
  tx.create(rr,{schema:1,fingerprint,reviewDigest,applied:expectedCount,createdBy:uid,createdAt:FieldValue.serverTimestamp(),projections:projections.map(({p,after})=>({proposal:p,after}))});
  return {applied:expectedCount,replayed:false};
 });
}
