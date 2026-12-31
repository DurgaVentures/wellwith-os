import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {inspectIdentity,createWhatsAppCrmLead,runtimePath} from './crmLeadWorkflow.js';
import {CRM_AUTOMATION_SETTINGS,crmAutomationConfig} from '../crm/crmAutomationConfig.js';
import {indiaAttendanceClock} from '../hr/attendanceSites.js';
import {selectVisualRosterCaller} from './visualCallerRosterRouting.js';
import {parseCallerRoster,activeCallerRole} from '../crm/crmCallerRoster.js';
import {exactAssignmentChat,writeChatAssignment} from './crmChatAssignment.js';
import {PRESENT_ROUTING_MODE,type PresentRoutingDecision} from './attendanceRouting.js';

const runs='whatsappWorkflowRuns';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const activeOwner=(p:FirebaseFirestore.DocumentData|undefined)=>p?.status==='active'&&['owner','super_admin'].includes(p.role);
type RunWriter=(result:string,leadNo?:string,leadId?:string,reviewReason?:string,routing?:PresentRoutingDecision)=>{result:string;leadNo:string};

/** Internal adapter only, after existing visual worker validates immutable activation,
 * exact graph shape, epoch, event proof, control revision and job/node identities
 * IN THIS SAME transaction. Never call from browser or a separately committed gate. */
export async function executeVisualCrmNodesInTransaction(db:Firestore,tx:FirebaseFirestore.Transaction,input:{
 workflowId:string;version:number;epoch:number;runId:string;assignNodeId:string;followUpNodeId:string;conversationId:string;messageId:string;waId:string;phoneNumberId:string;actorUid:string;eventAtMs:number;followUpMinutes:60;
}){
 const {conversationId,messageId,waId,phoneNumberId,actorUid}=input;
 if(!uuid(input.workflowId)||!validId(actorUid)||!validId(input.runId)||!validId(input.assignNodeId)||!validId(input.followUpNodeId)||input.assignNodeId===input.followUpNodeId||!Number.isSafeInteger(input.version)||input.version<1||!Number.isSafeInteger(input.epoch)||input.epoch<1||input.followUpMinutes!==60||!Number.isSafeInteger(input.eventAtMs)||input.eventAtMs<=0||input.eventAtMs>Date.now()||!phoneNumberId||conversationId!==hash(phoneNumberId+':'+waId))return {result:'ignored'};
 const stateRef=db.doc(runtimePath),runRef=db.collection(runs).doc(hash(conversationId+':'+messageId));
 const [cursor,prior,msg,conv,owner]=await Promise.all([tx.get(stateRef),tx.get(runRef),tx.get(db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId)),tx.get(db.doc('whatsappConversations/'+conversationId)),tx.get(db.doc('users/'+actorUid))]);
 const receiptId=hash(JSON.stringify(['visual-crm-v1',phoneNumberId,input.workflowId,input.version,input.epoch,input.runId,input.assignNodeId,input.followUpNodeId]));
 if(prior.exists)return {result:prior.data()?.visualCrmReceiptId===receiptId?prior.data()?.result??'processed':'already_processed',replayed:true};
 const m=msg.data(),c=conv.data();
 if(cursor.data()?.enabled===true||!cursor.exists||!activeOwner(owner.data())||!m||!c||m.direction!=='inbound'||m.automationSuppressed===true||m.phoneNumberId!==phoneNumberId||c.phoneNumberId!==phoneNumberId||m.waId!==waId||c.waId!==waId||typeof m.wamid!=='string'||messageId!==hash(phoneNumberId+':'+m.wamid)||m.visualCrmEvidenceId!==messageId||m.visualWorkflowClaimId!==messageId||m.ownerSignedChallengeId||m.ownerPaymentPilotEvidenceId||m.adInquiryEvidenceId||m.privateGraphPilotEvidenceId||m.privateGraphPilotHeldEvidenceId||m.linearWorkflowEvidenceId||m.orderServiceConsentEvidenceId||m.visualOwnerPilotEvidenceId||m.messageAt?.toMillis?.()!==input.eventAtMs)return {result:'ignored'};
 const state={...cursor.data(),enabledBy:actorUid,routingMode:PRESENT_ROUTING_MODE};
 const writeRun:RunWriter=(result,leadNo='',leadId='',reviewReason='',routing)=>{
  tx.create(runRef,{workflowId:input.workflowId,workflowRevision:input.version,activationVersion:input.epoch,result,leadNo,leadId,conversationId,messageId,visualCrmReceiptId:receiptId,visualRunId:input.runId,visualAssignNodeId:input.assignNodeId,visualFollowUpNodeId:input.followUpNodeId,...(reviewReason?{reviewReason}:{}),...(routing?{routingMode:PRESENT_ROUTING_MODE,routingReason:routing.reason,routingDay:routing.day,assignedToUid:routing.uid}:{}),createdAt:FieldValue.serverTimestamp()});
  return {result,leadNo};
 };
 const mobile=/^\d{10}$/.test(waId)?waId:/^91\d{10}$/.test(waId)?waId.slice(2):'';
 if(!mobile)return writeRun('unsupported_mobile');
 const identity=await inspectIdentity(db,tx,mobile);
 if(identity.kind==='blocked')return writeRun('identity_review_required','','',identity.reason);
 if(identity.kind==='existing'){
  const {leadId,leadNo}=identity,existing=(await tx.get(db.doc('leads/'+leadId))).data();
  if(!existing||existing.source!=='WhatsApp')return writeRun('identity_review_required',leadNo,leadId,'non_whatsapp_lead');
  if(!identity.linked)tx.create(db.collection('whatsappWorkflowLeadLinks').doc(hash(mobile)),{leadId,createdAt:FieldValue.serverTimestamp()});
  return writeRun('existing_lead',leadNo,leadId);
 }
 const settings=(await tx.get(db.doc(CRM_AUTOMATION_SETTINGS))).data(),customer=identity.customer,roster=parseCallerRoster(settings?.callerRoster);
 if(!exactAssignmentChat(conversationId,c,mobile)||c.crmAssignmentLeadId!==undefined||typeof (c.assignedToUid??'')!=='string')return writeRun('identity_review_required','','','existing_chat_assignment_review');
 const inheritedUid=String(c.assignedToUid??'');let inherited:PresentRoutingDecision|undefined,inheritedStaffAccess=false;
 if((c.staffAccessUid??'')!==''&&c.staffAccessUid!==inheritedUid)return writeRun('identity_review_required','','','existing_chat_assignment_review');
 if(inheritedUid){
  if(inheritedUid.length>150||inheritedUid.includes('/')||inheritedUid==='.'||inheritedUid==='..'||/^__.*__$/.test(inheritedUid))return writeRun('identity_review_required','','','existing_chat_assignment_review');
  const person=(await tx.get(db.doc('users/'+inheritedUid))).data();
  if(person?.status!=='active'||!['owner','super_admin','manager','marketing','cashier','telecaller'].includes(person.role))return writeRun('identity_review_required','','','existing_chat_assignment_review');
  inheritedStaffAccess=activeCallerRole(person);
  inherited={day:indiaAttendanceClock().date,uid:inheritedUid,name:String(c.assignedToName||person.displayName||person.name||'Staff').slice(0,200),reason:'assigned'};
 }
 const name=String(customer?.[1]?.name||c.customerName||'WhatsApp enquiry').trim().slice(0,200)||'WhatsApp enquiry';
 try{
  const routing=inherited??await selectVisualRosterCaller(db,tx,state,new Date(),roster,crmAutomationConfig(settings).roundRobinWorkloadEnabled);
  const lead=await createWhatsAppCrmLead(db,tx,{actorUid,conversationId,mobile,name,customerId:customer?.[0]??'',attendanceRouting:routing,...(!inherited?{attendanceRoutingRunId:runRef.id}:{}),automationSettings:settings});
  const due=input.eventAtMs+3600000;
  tx.update(db.doc('leads/'+lead.leadId),{followUpDate:new Date(due+19800000).toISOString().slice(0,10),nextFollowUpAt:Timestamp.fromMillis(due),followUpPrecision:'minute',followUpAlertDueAt:Timestamp.fromMillis(due)});
  const final=lead.attendanceRouting;
  if(inherited){
   // Preserve the existing manual chat ownership and invoice-specific
   // assignedAt grant; never advance the automatic round-robin cursor.
   if(final?.uid!==inherited.uid)throw Error('Existing chat assignment day changed. Retry.');
   const stamp=FieldValue.serverTimestamp();
   tx.update(db.doc('leads/'+lead.leadId),{lastAssignmentHistoryId:runRef.id});
   tx.update(conv.ref,{crmAssignmentLeadId:lead.leadId,crmAssignmentHistoryId:runRef.id,...(inheritedStaffAccess?{staffAccessUid:inherited.uid}:{}),...(!c.assignedToName?{assignedToName:inherited.name}:{})});
   tx.create(db.doc('leads/'+lead.leadId+'/assignmentHistory/'+runRef.id),{previousAssignedToUid:'',previousAssignedTo:'',newAssignedToUid:inherited.uid,newAssignedTo:inherited.name,reason:'Preserved existing WhatsApp conversation assignment',changedBy:actorUid,changedByName:String(owner.data()?.displayName||owner.data()?.name||'Workflow owner').slice(0,200),changedAt:stamp});
  }else if(final?.uid){
   tx.update(stateRef,{routingCursorDay:final.day,routingCursorUid:final.uid});
   writeChatAssignment(tx,{ref:conv.ref,leadId:lead.leadId},final.uid,final.name,runRef.id,FieldValue.serverTimestamp());
   tx.create(db.doc('leads/'+lead.leadId+'/assignmentHistory/'+runRef.id),{previousAssignedToUid:'',previousAssignedTo:'',newAssignedToUid:final.uid,newAssignedTo:final.name,reason:'Automatic WhatsApp assignment to a checked-in telecaller',changedBy:actorUid,changedByName:String(owner.data()?.displayName||owner.data()?.name||'Workflow owner').slice(0,200),changedAt:FieldValue.serverTimestamp()});
  }
  return writeRun(lead.assignedToUid?'created_assigned':'created_unassigned',lead.leadNo,lead.leadId,'',inherited?undefined:final);
 }catch(e){if(e instanceof Error&&e.message==='CRM lead numbering needs review.')return writeRun('sequence_review_required');throw e;}
}
