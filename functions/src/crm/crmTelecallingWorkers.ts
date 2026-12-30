import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {CRM_AUTOMATION_SETTINGS,crmAutomationConfig} from './crmAutomationConfig.js';
import {CRM_OPEN_STAGES,CRM_AUTOMATION_DEFAULTS,followUpAnchor} from './crmTelecallingSchema.js';
import {PRESENT_ROUTING_MODE,selectPresentTelecaller,currentDayRouting} from '../whatsapp/attendanceRouting.js';
import {runtimePath,validRecipe} from '../whatsapp/crmLeadWorkflow.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',MAX=50;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const dueNow=(v:unknown,now:number)=>{const n=millis(v);return n!==null&&n<=now;};
const open=(v:unknown)=>(CRM_OPEN_STAGES as readonly unknown[]).includes(v);
function exactFollowUp(lead:FirebaseFirestore.DocumentData){
 const next=millis(lead.nextFollowUpAt),date=lead.followUpDate;if(next===null||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
 try{if(lead.followUpPrecision==='minute'){const local=new Date(next+19800000).toISOString();if(local.slice(0,10)!==date)return null;const anchor=followUpAnchor(date,local.slice(11,16));if(anchor.queueAtMs!==next)return null;return anchor;}if(lead.followUpPrecision==='date'){const anchor=followUpAnchor(date);if(anchor.queueAtMs!==next)return null;return anchor;}}catch{}return null;
}
export async function flagOneOverdue(db:Firestore,leadId:string,now=Date.now()){
 if(!id(leadId))return 'held';const ref=db.doc('leads/'+leadId),cfg=db.doc(CRM_AUTOMATION_SETTINGS);
 return db.runTransaction(async tx=>{
  const [settings,doc]=await Promise.all([tx.get(cfg),tx.get(ref)]),c=crmAutomationConfig(settings.data()),lead=doc.data();
  if(!c.overdueEnabled||!lead||!dueNow(lead.followUpAlertDueAt,now))return 'off_or_changed';
  const anchor=exactFollowUp(lead);
  if(!open(lead.stage)||!anchor){tx.update(ref,{followUpAlertDueAt:null});return 'closed_or_inconsistent';}
  if(anchor.alertDueAtMs>now){tx.update(ref,{followUpAlertDueAt:Timestamp.fromMillis(anchor.alertDueAtMs)});return 'not_due';}
  if(anchor.alertDueAtMs<c.overdueEnabledAt.toMillis()){tx.update(ref,{followUpAlertDueAt:null});return 'before_activation';}
  const uid=lead.assignedToUid;if(!id(uid)){tx.update(ref,{followUpAlertDueAt:Timestamp.fromMillis(now+CRM_AUTOMATION_DEFAULTS.overdueScanMinutes*60000)});return 'unassigned';}
  const actor=await tx.get(db.doc('users/'+uid));if(actor.get('status')!=='active'||actor.get('role')!=='telecaller'){tx.update(ref,{followUpAlertDueAt:null});return 'inactive_or_not_caller';}
  const alert=db.doc('crmStaffAlerts/'+hash(uid+':'+leadId+':'+anchor.alertDueAtMs)),prior=await tx.get(alert);
  if(!prior.exists)tx.create(alert,{type:'overdue_follow_up',leadId,staffUid:uid,dueAt:Timestamp.fromMillis(anchor.alertDueAtMs),state:'unread',createdAt:FieldValue.serverTimestamp()});
  tx.update(ref,{followUpAlertDueAt:null,lastFollowUpAlertAt:FieldValue.serverTimestamp()});return prior.exists?'existing':'created';
 });
}
export async function reassignOneStale(db:Firestore,leadId:string,now=Date.now()){
 if(!id(leadId))return 'held';const ref=db.doc('leads/'+leadId),cfg=db.doc(CRM_AUTOMATION_SETTINGS),stateRef=db.doc(runtimePath);
 return db.runTransaction(async tx=>{
  const [settings,doc,stateDoc]=await Promise.all([tx.get(cfg),tx.get(ref),tx.get(stateRef)]),c=crmAutomationConfig(settings.data()),lead=doc.data(),state=stateDoc.data();
  if(!c.staleEnabled||!lead||!dueNow(lead.staleReviewAt,now))return 'off_or_changed';
  const assigned=millis(lead.assignedAt),count=lead.reassignCount,oldUid=lead.assignedToUid;
  if(lead.stage!=='new'||lead.assignmentSource!=='round_robin'||!id(oldUid)||lead.automaticAssignedToUid!==oldUid||!id(lead.automaticAssignmentHistoryId)||lead.automaticAssignmentHistoryId!==lead.lastAssignmentHistoryId||assigned===null||!Number.isSafeInteger(count)||count<0||lead.firstResponseAt!=null||lead.lastCallAt!=null||lead.lastContactAt!=null||Number(lead.callCount??0)>0||assigned<c.staleEnabledAt.toMillis()){tx.update(ref,{staleReviewAt:null});return 'worked_or_ineligible';}
  const deadline=assigned+c.staleSlaMinutes*60000;if(deadline>now){tx.update(ref,{staleReviewAt:Timestamp.fromMillis(deadline)});return 'not_due';}
  // Never treat a lead as untouched when an accepted staff WhatsApp reply exists.
  // Modern accepted message records all have createdAt even when messageAt is absent.
  // A bounded history check is conservative: unknown/ambiguous outbound evidence holds
  // reassignment rather than guessing a staff action or skipping an already worked lead.
  if(lead.source==='WhatsApp'){
   const conversationId=lead.whatsappConversationId;
   if(typeof conversationId!=='string'||!/^[a-f0-9]{64}$/.test(conversationId)){tx.update(ref,{staleReviewAt:null});return 'conversation_review';}
   const conversation=db.doc('whatsappConversations/'+conversationId);
   const [conv,messages]=await Promise.all([tx.get(conversation),tx.get(conversation.collection('messages').where('createdAt','>=',Timestamp.fromMillis(assigned)).orderBy('createdAt','asc').limit(101))]);
   if(!conv.exists||messages.size>100){tx.update(ref,{staleReviewAt:Timestamp.fromMillis(now+CRM_AUTOMATION_DEFAULTS.staleScanMinutes*60000)});return 'conversation_review';}
   for(const msg of messages.docs){const m=msg.data();if(m.direction!=='outbound')continue;
    if(m.phoneNumberId!==conv.get('phoneNumberId')||m.waId!==conv.get('waId')){tx.update(ref,{staleReviewAt:null});return 'conversation_review';}
    if(id(m.senderUid)&&['sent','delivered','read'].includes(String(m.status))){const at=millis(m.createdAt);if(at!==null){tx.update(ref,{firstResponseAt:Timestamp.fromMillis(at),staleReviewAt:null});return 'staff_replied';}}
    // Signed internal CTWA workers persist exact server-owned automatic reply markers.
    if(typeof m.adOrderReplyHash==='string'&&/^[a-f0-9]{64}$/.test(m.adOrderReplyHash)&&typeof m.adOrderStage==='string'&&m.adOrderStage&&['sent','delivered','read'].includes(String(m.status)))continue;
    tx.update(ref,{staleReviewAt:null});return 'outbound_review';
   }
  }
  if(!state?.enabled||state.routingMode!==PRESENT_ROUTING_MODE||!id(state.enabledBy)||!id(state.draftId)){return 'routing_off';}
  const [owner,draft]=await Promise.all([tx.get(db.doc('users/'+state.enabledBy)),tx.get(db.doc('whatsappWorkflowDrafts/'+state.draftId))]);
  if(owner.get('status')!=='active'||!['owner','super_admin'].includes(owner.get('role'))||!validRecipe(draft.data())||draft.get('revision')!==state.draftRevision)return 'routing_review';
  const historyId=hash('crm-stale:'+leadId+':'+assigned+':'+count),history=ref.collection('assignmentHistory').doc(historyId),prior=await tx.get(history);
  if(prior.exists){tx.update(ref,{staleReviewAt:null});return 'existing_audit';}
  const ownerName=String(owner.get('displayName')??owner.get('name')??'Workflow owner').slice(0,150),reason='stale_sla_'+c.staleSlaMinutes+'m';
  if(count>=c.maxReassignments){const alert=db.doc('crmStaffAlerts/'+hash('crm-stale-escalation:'+leadId+':'+assigned)),oldAlert=await tx.get(alert);if(!oldAlert.exists)tx.create(alert,{type:'stale_escalation',leadId,staffUid:state.enabledBy,state:'unread',createdAt:FieldValue.serverTimestamp()});
   tx.create(history,{previousAssignedToUid:oldUid,previousAssignedTo:String(lead.assignedTo??''),newAssignedToUid:oldUid,newAssignedTo:String(lead.assignedTo??''),reason:'stale_sla_cap',changedBy:state.enabledBy,changedByName:ownerName,changedAt:FieldValue.serverTimestamp()});tx.update(ref,{staleReviewAt:null,autoReassignEscalatedAt:FieldValue.serverTimestamp()});return 'escalated';}
  const routing=currentDayRouting(await selectPresentTelecaller(db,tx,state,new Date(now),oldUid,c.roundRobinWorkloadEnabled));
  if(!routing.uid){tx.update(ref,{staleReviewAt:Timestamp.fromMillis(now+CRM_AUTOMATION_DEFAULTS.staleScanMinutes*60000)});return routing.reason==='pool_limit'?'workload_or_pool_review':'no_alternative_present';}
  const stamp=FieldValue.serverTimestamp();
  tx.update(stateRef,{routingCursorDay:routing.day,routingCursorUid:routing.uid});
  tx.create(history,{previousAssignedToUid:oldUid,previousAssignedTo:String(lead.assignedTo??''),newAssignedToUid:routing.uid,newAssignedTo:routing.name,reassignedFrom:oldUid,reassignedTo:routing.uid,reason,changedBy:state.enabledBy,changedByName:ownerName,changedAt:stamp});
  tx.update(ref,{assignedToUid:routing.uid,assignedTo:routing.name,assignedAt:Timestamp.fromMillis(now),reassignCount:count+1,lastAssignmentHistoryId:historyId,automaticAssignmentHistoryId:historyId,automaticAssignedToUid:routing.uid,staleReviewAt:Timestamp.fromMillis(now+c.staleSlaMinutes*60000),updatedAt:stamp,updatedBy:state.enabledBy});return 'reassigned';
 });
}
async function runDue(kind:'overdue'|'stale',db:Firestore,now=Date.now()){
 const c=crmAutomationConfig((await db.doc(CRM_AUTOMATION_SETTINGS).get()).data());if(kind==='overdue'?!c.overdueEnabled:!c.staleEnabled)return;
 const field=kind==='overdue'?'followUpAlertDueAt':'staleReviewAt';
 const due=await db.collection('leads').where(field,'<=',Timestamp.fromMillis(now)).orderBy(field).limit(MAX).get();
 for(const d of due.docs){try{await (kind==='overdue'?flagOneOverdue:reassignOneStale)(db,d.id,now);}catch{console.warn('CRM '+kind+' worker held one candidate; will retry next scheduled check.');}}
}
export const flagCrmOverdueFollowUps=onSchedule({schedule:'every 15 minutes',timeZone:'Asia/Kolkata',region:'asia-south1',serviceAccount:runtime},()=>runDue('overdue',getFirestore()));
export const reassignStaleCrmLeads=onSchedule({schedule:'every 10 minutes',timeZone:'Asia/Kolkata',region:'asia-south1',serviceAccount:runtime},()=>runDue('stale',getFirestore()));

export const manageMyCrmAlerts=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime},async request=>{
 const uid=request.auth?.uid,role=String(request.auth?.token?.role??'');if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),actor=db.doc('users/'+uid),allowed=(p:FirebaseFirestore.DocumentData|undefined)=>p?.status==='active'&&p.role===role&&['telecaller','owner','super_admin'].includes(role);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM alert access required.');
 const input=request.data??{};
 if(input.action==='list'){
  const source=await db.collection('crmStaffAlerts').where('staffUid','==',uid).where('state','==','unread').limit(26).get();
  const rows=await Promise.all(source.docs.slice(0,25).map(async d=>{const v=d.data();if(!id(v.leadId))return null;const lead=await db.doc('leads/'+v.leadId).get();
   if(!lead.exists)return null;
   if(v.type==='overdue_follow_up'){const anchor=exactFollowUp(lead.data()!);if(role!=='telecaller'||lead.get('assignedToUid')!==uid||!open(lead.get('stage'))||!anchor||anchor.alertDueAtMs!==millis(v.dueAt))return {id:d.id,type:'outdated',leadId:'',name:'Follow-up changed',dueAtMs:null};}
   else if(v.type!=='stale_escalation'||!['owner','super_admin'].includes(role))return null;
   return {id:d.id,type:v.type,leadId:v.leadId,name:String(lead.get('name')??'Lead').slice(0,150),dueAtMs:millis(v.dueAt)};
  }));
  if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM alert access changed.');
  return {rows:rows.filter(Boolean),more:source.size>25};
 }
 if(input.action==='ack'&&typeof input.alertId==='string'&&/^[a-f0-9]{64}$/.test(input.alertId)){
  const ref=db.doc('crmStaffAlerts/'+input.alertId);return db.runTransaction(async tx=>{const [p,r]=await Promise.all([tx.get(actor),tx.get(ref)]);if(!allowed(p.data())||!r.exists||r.get('staffUid')!==uid)throw new HttpsError('permission-denied','Alert unavailable.');if(r.get('state')==='read')return {acknowledged:true,replayed:true};if(r.get('state')!=='unread')throw new HttpsError('failed-precondition','Alert changed.');tx.update(ref,{state:'read',readAt:FieldValue.serverTimestamp(),readBy:uid});return {acknowledged:true,replayed:false};});
 }
 throw new HttpsError('invalid-argument','Select an alert action.');
});
