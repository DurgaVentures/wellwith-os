/** Aggregate-only exact assignment drift review. No PII, data repair, queue,
 * writes or partial totals. Reads bounded snapshots in one transaction. */
import type {Firestore,DocumentData,Transaction} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {exactAssignmentChat} from './crmAssignmentIdentity.js';
import {activeCallerRole} from '../crm/crmCallerRoster.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const owner=(p:DocumentData|undefined,role:string)=>p?.status==='active'&&p.role===role&&['owner','super_admin'].includes(role);
const mobile=(v:unknown):v is string=>typeof v==='string'&&/^[6-9]\d{9}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/');
export async function auditCrmChatAssignmentDrift(db:Firestore,tx:Transaction,uid:string,role:string){
 const [actor,leads,chats]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.collection('leads').where('source','==','WhatsApp').limit(501)),tx.get(db.collection('whatsappConversations').limit(1001))]);
 if(!owner(actor.data(),role))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 if(leads.size>500||chats.size>1000)return {complete:false,reason:'bounded_audit_limit'};
 const byChat=new Map(chats.docs.map(x=>[x.id,x.data()])),mobileCount=new Map<string,number>(),chatCount=new Map<string,number>(),linked=new Set<string>();
 const linkMobiles=[...new Set(leads.docs.map(x=>x.get('mobile')).filter(mobile))];
 const links=linkMobiles.length?await tx.getAll(...linkMobiles.map(n=>db.doc('whatsappWorkflowLeadLinks/'+hash(n)))):[];
 const byLink=new Map(links.map((x,i)=>[linkMobiles[i],x.data()]));
 const uids=[...new Set([...leads.docs.map(x=>x.get('assignedToUid')),...chats.docs.map(x=>x.get('assignedToUid'))].filter(id))];
 const users=uids.length?await tx.getAll(...uids.map(x=>db.doc('users/'+x))):[],byUser=new Map(users.map(x=>[x.id,x.data()]));
 for(const d of leads.docs){const n=d.get('mobile'),c=d.get('whatsappConversationId');if(mobile(n))mobileCount.set(n,(mobileCount.get(n)??0)+1);if(id(c))chatCount.set(c,(chatCount.get(c)??0)+1);}
 const counts={whatsappLeads:leads.size,conversations:chats.size,matchedAssigned:0,matchedUnassigned:0,leadAssignedChatUnassigned:0,chatAssignedLeadUnassigned:0,conflictingAssigned:0,missingOrInvalidLink:0,duplicateLeadOrChat:0,assignedInactiveOrUnsupported:0,unlinkedConversations:0,unlinkedAssigned:0};
 for(const d of leads.docs){const l=d.data(),n=l.mobile,cid=l.whatsappConversationId,c=byChat.get(cid),a=l.assignedToUid??'',b=c?.assignedToUid??'';
  if(mobileCount.get(n)!>1||chatCount.get(cid)!>1){counts.duplicateLeadOrChat++;continue;}
  if(!mobile(n)||!exactAssignmentChat(cid,c,n)||byLink.get(n)?.leadId!==d.id||c?.crmAssignmentLeadId!==undefined&&c.crmAssignmentLeadId!==d.id||typeof a!=='string'||typeof b!=='string'){counts.missingOrInvalidLink++;continue;}
  linked.add(cid);
  if(a&&!activeCallerRole(byUser.get(a))||b&&!activeCallerRole(byUser.get(b))){counts.assignedInactiveOrUnsupported++;continue;}
  if(a===b){if(a)counts.matchedAssigned++;else counts.matchedUnassigned++;}
  else if(a&&!b)counts.leadAssignedChatUnassigned++;else if(b&&!a)counts.chatAssignedLeadUnassigned++;else counts.conflictingAssigned++;
 }
 for(const d of chats.docs)if(!linked.has(d.id)){counts.unlinkedConversations++;if(d.get('assignedToUid'))counts.unlinkedAssigned++;}
 return {complete:true,counts};
}
