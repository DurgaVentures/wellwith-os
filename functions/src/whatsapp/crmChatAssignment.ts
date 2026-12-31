/** Exact CRM→WhatsApp assignment projection. No new queue/cursor and no
 * repair/backfill; ambiguous identity or conflicting existing owner is held. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentData,type DocumentReference} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const held=()=>new HttpsError('failed-precondition','CRM and WhatsApp assignment need review. Refresh or resolve the exact linked conversation.');
export function exactAssignmentChat(conversationId:string,chat:DocumentData|undefined,mobile:string){
 return !!chat&&hex(conversationId)&&/^[6-9]\d{9}$/.test(mobile)&&typeof chat.phoneNumberId==='string'&&/^\d{1,64}$/.test(chat.phoneNumberId)&&typeof chat.waId==='string'&&[mobile,'91'+mobile].includes(chat.waId)&&hash(chat.phoneNumberId+':'+chat.waId)===conversationId;
}
export type ChatProjection={ref:DocumentReference;leadId:string};
export async function inspectLinkedChatAssignment(db:Firestore,tx:Transaction,leadId:string,lead:DocumentData,previousUid:string):Promise<ChatProjection|null>{
 if(lead.source!=='WhatsApp')return null;
 const cid=lead.whatsappConversationId,mobile=lead.mobile;if(!hex(cid)||typeof mobile!=='string'||!/^\d{10}$/.test(mobile))throw held();
 const ref=db.doc('whatsappConversations/'+cid),[chat,link]=await Promise.all([tx.get(ref),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)))]);
 const c=chat.data(),owner=c?.assignedToUid??'';
 if(!exactAssignmentChat(cid,c,mobile)||!link.exists||link.get('leadId')!==leadId||typeof owner!=='string'||owner!==''&&owner!==previousUid||c?.crmAssignmentLeadId!==undefined&&c.crmAssignmentLeadId!==leadId)throw held();
 return {ref,leadId};
}
export function writeChatAssignment(tx:Transaction,projection:ChatProjection|null,uid:string,name:string,historyId:string,stamp:FieldValue){
 if(!projection)return;tx.update(projection.ref,{assignedToUid:uid,assignedToName:name,assignedAt:stamp,crmAssignmentLeadId:projection.leadId,crmAssignmentHistoryId:historyId});
}
/** Existing chat assign is still used for an invoice-specific grant, but must
 * never create a divergent CRM assignment. Transfers use the canonical CRM
 * callable and its compare-and-set history. This is a read-only guard. */
export async function guardChatAssignmentAgainstLinkedLead(db:Firestore,tx:Transaction,cid:string,c:DocumentData|undefined,assigneeUid:string){
 if(!c||typeof c.waId!=='string')return;
 const mobile=c.waId.replace(/^91(?=\d{10}$)/,'');if(!exactAssignmentChat(cid,c,mobile))return;
 const link=await tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)));if(!link.exists)return;
 const leadId=link.get('leadId');if(typeof leadId!=='string'||!leadId||leadId.includes('/'))throw held();
 const lead=(await tx.get(db.doc('leads/'+leadId))).data();
 if(!lead||lead.source!=='WhatsApp'||lead.whatsappConversationId!==cid||lead.mobile!==mobile||lead.assignedToUid!==assigneeUid||c.assignedToUid!==assigneeUid)throw new HttpsError('failed-precondition','Transfer the linked WhatsApp lead in CRM first.');
}
