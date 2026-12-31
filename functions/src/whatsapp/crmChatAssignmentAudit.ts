/** Aggregate-only exact assignment drift review. No PII, data repair, queue,
 * writes or partial totals. Reads bounded snapshots in one transaction. */
import {Timestamp,type Firestore,type DocumentData,type Transaction,type DocumentReference,type DocumentSnapshot} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {exactAssignmentChat} from './crmAssignmentIdentity.js';
import {activeCallerRole} from '../crm/crmCallerRoster.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const owner=(p:DocumentData|undefined,role:string)=>p?.status==='active'&&p.role===role&&['owner','super_admin'].includes(role);
const mobile=(v:unknown):v is string=>typeof v==='string'&&/^[6-9]\d{9}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const timestamp=(v:unknown)=>v==null?null:v instanceof Timestamp?[v.seconds,v.nanoseconds]:undefined;
export type AssignmentProjectionProposal={leadId:string;conversationId:string;mobileHash:string;assigneeUid:string;assigneeName:string;leadHistoryId:string|null;leadAssignedAt:number[]|null;leadAssignedName:string;profileRole:string;historyEvidence:{changedBy:string;changedAt:number[]|null}|null;chatBefore:{presentFields:string[];assignedToUid:string|null;assignedToName:string|null;assignedAt:null;staffAccessUid:string|null;crmAssignmentLeadId:string|null;crmAssignmentHistoryId:string|null}};
/** Internal proposal records never cross the owner callable response. */
export async function inspectCrmChatAssignmentDrift(db:Firestore,tx:Transaction,uid:string,role:string){
 const [actor,leads,chats]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.collection('leads').where('source','==','WhatsApp').limit(501)),tx.get(db.collection('whatsappConversations').limit(1001))]);
 if(!owner(actor.data(),role))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 if(leads.size>500||chats.size>1000)return {summary:{complete:false as const,reason:'bounded_audit_limit'},proposals:[] as AssignmentProjectionProposal[]};
 const byChat=new Map(chats.docs.map(x=>[x.id,x.data()])),mobileCount=new Map<string,number>(),chatCount=new Map<string,number>(),linked=new Set<string>();
 const linkMobiles=[...new Set(leads.docs.map(x=>x.get('mobile')).filter(mobile))];
 const links=linkMobiles.length?await tx.getAll(...linkMobiles.map(n=>db.doc('whatsappWorkflowLeadLinks/'+hash(n)))):[];
 const byLink=new Map(links.map((x,i)=>[linkMobiles[i],x.data()]));
 const uids=[...new Set([...leads.docs.map(x=>x.get('assignedToUid')),...chats.docs.map(x=>x.get('assignedToUid'))].filter(id))];
 const users=uids.length?await tx.getAll(...uids.map(x=>db.doc('users/'+x))):[],byUser=new Map(users.map(x=>[x.id,x.data()]));
 for(const d of leads.docs){const n=d.get('mobile'),c=d.get('whatsappConversationId');if(mobile(n))mobileCount.set(n,(mobileCount.get(n)??0)+1);if(id(c))chatCount.set(c,(chatCount.get(c)??0)+1);}
 // Only potentially exact lead→empty-chat pairs require history/grant
 // review. Existing explicit invoice grants are never silently invalidated.
 const evidenceRefs=new Map<string,DocumentReference>();
 for(const d of leads.docs){const l=d.data(),c=byChat.get(l.whatsappConversationId);if(!l.assignedToUid||c?.assignedToUid||!hex(l.whatsappConversationId))continue;
  const grant=db.doc('whatsappInvoicePermissionAssignments/'+l.whatsappConversationId);evidenceRefs.set(grant.path,grant);
  if(id(l.lastAssignmentHistoryId)){const hist=d.ref.collection('assignmentHistory').doc(l.lastAssignmentHistoryId);evidenceRefs.set(hist.path,hist);}
 }
 const evidence=new Map<string,DocumentSnapshot>(),refs=[...evidenceRefs.values()];
 for(let i=0;i<refs.length;i+=100){for(const x of await tx.getAll(...refs.slice(i,i+100)))evidence.set(x.ref.path,x);}
 const proposals:AssignmentProjectionProposal[]=[],repairHeld={staleChatMetadata:0,invoiceGrantReview:0,assignmentHistoryReview:0,invalidLeadAssignment:0};
 const counts={whatsappLeads:leads.size,conversations:chats.size,matchedAssigned:0,matchedUnassigned:0,leadAssignedChatUnassigned:0,chatAssignedLeadUnassigned:0,conflictingAssigned:0,missingOrInvalidLink:0,duplicateLeadOrChat:0,assignedInactiveOrUnsupported:0,unlinkedConversations:0,unlinkedAssigned:0,safeProjectionCount:0,projectionHeld:0};
 for(const d of leads.docs){const l=d.data(),n=l.mobile,cid=l.whatsappConversationId,c=byChat.get(cid),a=l.assignedToUid??'',b=c?.assignedToUid??'';
  if(mobileCount.get(n)!>1||chatCount.get(cid)!>1){counts.duplicateLeadOrChat++;continue;}
  if(!mobile(n)||!exactAssignmentChat(cid,c,n)||byLink.get(n)?.leadId!==d.id||c?.crmAssignmentLeadId!==undefined&&c.crmAssignmentLeadId!==d.id||typeof a!=='string'||typeof b!=='string'){counts.missingOrInvalidLink++;continue;}
  linked.add(cid);
  if(a&&!activeCallerRole(byUser.get(a))||b&&!activeCallerRole(byUser.get(b))){counts.assignedInactiveOrUnsupported++;continue;}
  if(a===b){if(a)counts.matchedAssigned++;else counts.matchedUnassigned++;}
  else if(a&&!b){
   counts.leadAssignedChatUnassigned++;
   const person=byUser.get(a),historyRaw=l.lastAssignmentHistoryId??'',leadAt=timestamp(l.assignedAt);
   const hold=(reason:keyof typeof repairHeld)=>{counts.projectionHeld++;repairHeld[reason]++;};
   if(!id(a)||leadAt===undefined||typeof (l.assignedTo??'')!=='string'||(!id(historyRaw)&&historyRaw!=='')){hold('invalidLeadAssignment');continue;}
   if((c?.staffAccessUid??'')!==''||(c?.assignedToName??'')!==''||c?.assignedAt!=null||c?.crmAssignmentProjectionReceiptId!==undefined||c?.crmAssignmentHistoryId!==undefined&&c.crmAssignmentHistoryId!==historyRaw){hold('staleChatMetadata');continue;}
   if(evidence.get('whatsappInvoicePermissionAssignments/'+cid)?.exists){hold('invoiceGrantReview');continue;}
   let historyEvidence:AssignmentProjectionProposal['historyEvidence']=null;
   if(historyRaw){const history=evidence.get('leads/'+d.id+'/assignmentHistory/'+historyRaw)?.data(),changedAt=timestamp(history?.changedAt);if(!history||history.newAssignedToUid!==a||!id(history.changedBy)||(changedAt===undefined||changedAt===null)){hold('assignmentHistoryReview');continue;}historyEvidence={changedBy:history.changedBy,changedAt};}
   const name=String(l.assignedTo||person?.displayName||person?.name||'').trim().slice(0,200);
   if(!name){hold('invalidLeadAssignment');continue;}
   proposals.push({leadId:d.id,conversationId:cid,mobileHash:hash(n),assigneeUid:a,assigneeName:name,leadHistoryId:historyRaw||null,leadAssignedAt:leadAt,leadAssignedName:String(l.assignedTo??''),profileRole:String(person?.role??''),historyEvidence,chatBefore:{presentFields:['assignedToUid','assignedToName','assignedAt','staffAccessUid','crmAssignmentLeadId','crmAssignmentHistoryId'].filter(k=>Object.hasOwn(c??{},k)),assignedToUid:c?.assignedToUid??null,assignedToName:c?.assignedToName??null,assignedAt:null,staffAccessUid:c?.staffAccessUid??null,crmAssignmentLeadId:c?.crmAssignmentLeadId??null,crmAssignmentHistoryId:c?.crmAssignmentHistoryId??null}});
   counts.safeProjectionCount++;
  }else if(b&&!a)counts.chatAssignedLeadUnassigned++;else counts.conflictingAssigned++;
 }
 for(const d of chats.docs)if(!linked.has(d.id)){counts.unlinkedConversations++;if(d.get('assignedToUid'))counts.unlinkedAssigned++;}
 proposals.sort((a,b)=>a.leadId<b.leadId?-1:a.leadId>b.leadId?1:0);
 const reviewDigest=hash(JSON.stringify(['crm-chat-projection-review-v1',proposals]));
 return {summary:{complete:true as const,counts,repairHeld,reviewDigest},proposals};
}
export async function auditCrmChatAssignmentDrift(db:Firestore,tx:Transaction,uid:string,role:string){return (await inspectCrmChatAssignmentDrift(db,tx,uid,role)).summary;}
