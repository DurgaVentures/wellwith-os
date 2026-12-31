/** Canonical WhatsApp conversation access shared by staff callables.
 * Owner/Super Admin see all. Ordinary active staff see only exact assigned
 * conversations; linked CRM ownership must agree. No provider calls/writes. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const assignedRoles=['owner','super_admin','manager','marketing','telecaller','cashier'];
export type ConversationActor={uid:string;role:string};
export const ownerConversationVisibility=(role:string)=>['owner','super_admin'].includes(role);
const deny=()=>new HttpsError('permission-denied','Conversation is not assigned to your account.');
export function exactConversationIdentity(cid:string,c:DocumentData|undefined){
 return !!c&&hex(cid)&&typeof c.phoneNumberId==='string'&&/^[1-9]\d{0,31}$/.test(c.phoneNumberId)&&typeof c.waId==='string'&&/^[0-9]{10,15}$/.test(c.waId)&&hash(c.phoneNumberId+':'+c.waId)===cid;
}
export async function assertConversationActor(db:Firestore,tx:Transaction,actor:ConversationActor){
 if(!id(actor.uid)||!assignedRoles.includes(actor.role))throw deny();
 const p=(await tx.get(db.doc('users/'+actor.uid))).data();if(p?.status!=='active'||p.role!==actor.role)throw deny();return p;
}
type Input={conversationId:string;phoneNumberId?:string;waId?:string;allowNewOwnerConversation?:boolean};
export async function inspectAssignedConversation(db:Firestore,tx:Transaction,actor:ConversationActor,input:Input){
 await assertConversationActor(db,tx,actor);
 if(!hex(input.conversationId))throw deny();
 const ref=db.doc('whatsappConversations/'+input.conversationId),s=await tx.get(ref),c=s.data(),owner=ownerConversationVisibility(actor.role);
 if(!s.exists){
  if(owner&&input.allowNewOwnerConversation===true&&typeof input.phoneNumberId==='string'&&typeof input.waId==='string'&&hash(input.phoneNumberId+':'+input.waId)===input.conversationId)return {ref,conversation:null,ownershipFingerprint:'new_owner_conversation'};
  throw deny();
 }
 if(!exactConversationIdentity(input.conversationId,c)||input.phoneNumberId!==undefined&&c!.phoneNumberId!==input.phoneNumberId||input.waId!==undefined&&c!.waId!==input.waId)throw deny();
 if(!owner){
  if(c!.assignedToUid!==actor.uid)throw deny();
  const n=String(c!.waId).replace(/^91(?=\d{10}$)/,'');if(/^[6-9]\d{9}$/.test(n)){
   const link=(await tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(n)))).data();
   if(link){if(!id(link.leadId))throw deny();const l=(await tx.get(db.doc('leads/'+link.leadId))).data();if(!l||l.source!=='WhatsApp'||l.mobile!==n||l.whatsappConversationId!==input.conversationId||l.assignedToUid!==actor.uid||c!.crmAssignmentLeadId!==undefined&&c!.crmAssignmentLeadId!==link.leadId)throw deny();}
   else if(c!.crmAssignmentLeadId!==undefined&&c!.crmAssignmentLeadId!==null)throw deny();
  }
 }
 const t=c!.assignedAt,ownershipFingerprint=hash(JSON.stringify([input.conversationId,c!.phoneNumberId,c!.waId,c!.assignedToUid??'',t instanceof Timestamp?[t.seconds,t.nanoseconds]:null,c!.crmAssignmentLeadId??null,c!.crmAssignmentHistoryId??null,c!.crmAssignmentProjectionReceiptId??null]));
 return {ref,conversation:c!,ownershipFingerprint};
}
export async function readAssignedConversation(db:Firestore,actor:ConversationActor,input:Input){return db.runTransaction(tx=>inspectAssignedConversation(db,tx,actor,input),{readOnly:true});}
export async function verifySameAssignedConversation(db:Firestore,actor:ConversationActor,input:Input,fingerprint:string){const latest=await readAssignedConversation(db,actor,input);if(latest.ownershipFingerprint!==fingerprint)throw deny();return latest;}
