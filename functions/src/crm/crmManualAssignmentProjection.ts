/** Owner-only canonical WhatsApp assignment transfer. No invoice grant is
 * inferred or revoked by an ordinary ownership action. */
import type {Firestore,Transaction,DocumentData} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {activeCallerRole} from './crmCallerRoster.js';
import {inspectLinkedChatAssignment} from '../whatsapp/crmChatAssignment.js';
export {writeChatAssignment} from '../whatsapp/crmChatAssignment.js';
export const manualAssignmentOwner=(p:DocumentData|undefined,claim:string)=>p?.status==='active'&&p.role===claim&&['owner','super_admin'].includes(claim);
export async function reviewManualAssignment(db:Firestore,tx:Transaction,leadId:string,lead:DocumentData,previousUid:string,actor:DocumentData|undefined,claim:string,assignee:DocumentData|undefined){
 if(lead.source!=='WhatsApp'){if(assignee?.role!=='telecaller'||assignee.status!=='active')throw new HttpsError('failed-precondition','Choose an active telecaller.');return null;}
 if(!manualAssignmentOwner(actor,claim))throw new HttpsError('permission-denied','Owner or Super Admin required for WhatsApp ownership changes.');
 if(!activeCallerRole(assignee))throw new HttpsError('failed-precondition','Choose an active eligible caller.');
 const projection=await inspectLinkedChatAssignment(db,tx,leadId,lead,previousUid);
 if(!projection)throw new HttpsError('failed-precondition','Linked WhatsApp conversation needs review.');
 const chat=await tx.get(projection.ref),grant=await tx.get(db.doc('whatsappInvoicePermissionAssignments/'+projection.ref.id));
 // Do not silently invalidate a still-existing protected grant or project
 // through conflicting assignment metadata. Exact separate grant review first.
 if(grant.exists||String(chat.get('assignedToUid')??'')!==previousUid)throw new HttpsError('failed-precondition','Review linked chat ownership and existing invoice permission before transfer.');
 return projection;
}
