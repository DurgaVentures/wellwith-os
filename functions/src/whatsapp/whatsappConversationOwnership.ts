/** Owner's explicit Inbox ownership control; linked leads use the existing
 * canonical reassignSingleCrmLeadCore, not another assignment engine. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {reassignSingleCrmLeadCore} from '../crm/reassignSingleCrmLead.js';
import {ownerConversationVisibility,inspectAssignedConversation,readAssignedConversation,type ConversationActor} from './assignedConversationAccess.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex'),id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const roles=['owner','super_admin','manager','marketing','telecaller','cashier'];
export async function transferInboxOwnership(db:Firestore,actor:ConversationActor,i:any){
 if(!ownerConversationVisibility(actor.role))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 if(!i||Object.keys(i).sort().join(',')!=='action,assigneeUid,conversationId,previousName,previousUid,requestId'||!id(i.assigneeUid)||!/^[a-f0-9]{64}$/.test(String(i.conversationId??''))||typeof i.previousUid!=='string'||i.previousUid!==''&&!id(i.previousUid)||typeof i.previousName!=='string'||i.previousName.length>500||i.previousUid===i.assigneeUid||typeof i.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(i.requestId))throw new HttpsError('invalid-argument','Review the exact current chat owner before transfer.');
 const guard={conversationId:i.conversationId},a=await readAssignedConversation(db,actor,guard),mobile=String(a.conversation?.waId??'').replace(/^91(?=\d{10}$)/,'');
 const receipt=db.doc('whatsappOwnershipRequests/'+hash(actor.uid+':'+i.requestId.toLowerCase())),fingerprint=hash(JSON.stringify(['unlinked-chat-ownership-v1',actor.uid,i.conversationId,i.previousUid,i.previousName,i.assigneeUid]));const existing=await receipt.get();if(existing.exists){if(existing.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Ownership request already used.');return {assigned:true,replayed:true};}
 const link=/^[6-9]\d{9}$/.test(mobile)?db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)):null,linked=link?await link.get():null;
 if(linked?.exists){
  const leadId=linked.get('leadId');if(!id(leadId))throw new HttpsError('failed-precondition','Linked lead needs review.');
  const l=(await db.doc('leads/'+leadId).get()).data();if(!l||l.source!=='WhatsApp'||l.mobile!==mobile||l.whatsappConversationId!==i.conversationId)throw new HttpsError('failed-precondition','Linked lead needs review.');
  const r=await reassignSingleCrmLeadCore(db,actor.uid,actor.role,{mode:'single',assigneeUid:i.assigneeUid,reason:'Owner transfer from WhatsApp Inbox',requestId:i.requestId,targets:[{id:leadId,previousUid:i.previousUid,previousName:i.previousName}]});
  return {assigned:r.count===1,replayed:r.replayed};
 }
 return db.runTransaction(async tx=>{
  const [current,target,prior,grant,nowLink]=await Promise.all([inspectAssignedConversation(db,tx,actor,guard),tx.get(db.doc('users/'+i.assigneeUid)),tx.get(receipt),tx.get(db.doc('whatsappInvoicePermissionAssignments/'+i.conversationId)),link?tx.get(link):Promise.resolve(null)]);
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Ownership request already used.');return {assigned:true,replayed:true};}
  const c=current.conversation,t=target.data();
  if(!c||nowLink?.exists||c.crmAssignmentLeadId!==undefined&&c.crmAssignmentLeadId!==null||grant.exists||String(c.assignedToUid??'')!==i.previousUid||String(c.assignedToName??'')!==i.previousName)throw new HttpsError('failed-precondition','Chat ownership or invoice permission changed. Review again.');
  if(t?.status!=='active'||!roles.includes(t.role))throw new HttpsError('failed-precondition','Choose an active WhatsApp staff member.');
  tx.update(current.ref,{assignedToUid:i.assigneeUid,assignedToName:String(t.displayName||t.name||'Staff').slice(0,200),assignedAt:FieldValue.serverTimestamp()});
  tx.create(receipt,{schema:1,fingerprint,conversationId:i.conversationId,previousUid:i.previousUid,newUid:i.assigneeUid,createdAt:FieldValue.serverTimestamp(),createdBy:actor.uid});return {assigned:true,replayed:false};
 });
}
