import {readAutomationControl,automationRevisionAllowed} from './conversationAutomationControl.js';
import {refreshReleasedPaymentLink,linkRefreshSecrets} from './paymentLinkReachability.js';
import {paymentLinkCtwaQuote,paymentLinkCtwaReadiness} from './ctwaPaymentLinkBridge.js';
import {prepareGenericWelcome,routeGenericWelcomeChoice} from './ctwaWelcomeRuntime.js';
import {processCtwaInbound} from './ctwaPrepaidRuntime.js';
import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {CRM_AUTOMATION_SETTINGS,crmAutomationConfig,newRoundRobinFields,dateOnlyFollowUpFields} from '../crm/crmAutomationConfig.js';
import { PRESENT_ROUTING_MODE, selectPresentTelecaller, currentDayRouting, type PresentRoutingDecision } from './attendanceRouting.js';

export const runtimePath='whatsappWorkflowRuntime/crmLead';
const drafts='whatsappWorkflowDrafts', runs='whatsappWorkflowRuns', links='whatsappWorkflowLeadLinks';
const roles=new Set(['owner','super_admin']);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const activeOwner=(p:FirebaseFirestore.DocumentData|undefined)=>p?.status==='active'&&typeof p.role==='string'&&roles.has(p.role);
export const validRecipe=(d:FirebaseFirestore.DocumentData|undefined)=>d?.status==='draft'&&d?.definition?.trigger?.kind==='message_received'&&d.definition.trigger.match===''&&d.definition.trigger.template===''&&d.definition.requireConsent===false&&Array.isArray(d.definition.steps)&&d.definition.steps.length===1&&d.definition.steps[0]?.kind==='create_crm_lead'&&d.definition.steps[0]?.value==='default'&&d.definition.steps[0]?.language==='';
function norm(value:unknown):string{
 if(typeof value!=='string')return '';
 let v=value.replace(/[^0-9]/g,'');
 if(v.length===12&&v.startsWith('91'))v=v.slice(2);
 if(v.length===11&&v.startsWith('0'))v=v.slice(1);
 return /^\d{10}$/.test(v)?v:'';
}
const publicState=(d:FirebaseFirestore.DocumentData|undefined)=>({enabled:d?.enabled===true,version:d?.version??0,draftId:String(d?.draftId??''),draftRevision:Number(d?.draftRevision??0),enabledAt:d?.enabledAt?.toDate?.()?.toISOString?.()??'',...(d?.routingMode===PRESENT_ROUTING_MODE?{routingMode:PRESENT_ROUTING_MODE}:{})});
const runtimeAccount='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';

const reviewReasons=['invalid_link','missing_lead','link_mismatch','multiple_leads','multiple_customers','customer_leads','customer_mismatch'] as const;
type Reason=typeof reviewReasons[number];
function blocked(reason:Reason, leads:FirebaseFirestore.DocumentData[]=[]){
 const numbers=leads.map(l=>l.leadNo).filter(n=>typeof n==='string'&&/^LD-\d{6,9}$/.test(n));
 return {kind:'blocked',reason,candidates:[...new Set(numbers)].slice(0,3)} as const;
}

// One read-only decision path for both the inbound transaction and owner recheck.
async function inspectIdentity(db:Firestore,tx:FirebaseFirestore.Transaction,mobile:string){
  const linked=await tx.get(db.collection(links).doc(hash(mobile)));
  if(linked.exists){
   const leadId=linked.data()?.leadId;
   if(!validId(leadId))return blocked('invalid_link');
   const existing=await tx.get(db.doc('leads/'+leadId));
   const l=existing.data();
   if(!l)return blocked('missing_lead');
   if(![norm(l.mobile),norm(l.alternateMobile)].includes(mobile))return blocked('link_mismatch',[l]);
   return {kind:'existing',leadId,leadNo:String(l.leadNo??''),linked:linked.exists} as const;
  }
  const variants=[mobile,'91'+mobile,'+91'+mobile,'0'+mobile,'+91 '+mobile];
  const matches=new Map<string,FirebaseFirestore.DocumentData>();
  for(const field of ['mobile','alternateMobile','mobileNormalized']){
   const found=await tx.get(db.collection('leads').where(field,'in',variants).limit(3));
   found.docs.forEach(d=>matches.set(d.id,d.data()));
  }
  if(matches.size>1)return blocked('multiple_leads',[...matches.values()]);
  if(matches.size===1){
   const [leadId,l]=[...matches][0];
   return {kind:'existing',leadId,leadNo:String(l.leadNo??''),linked:linked.exists} as const;
  }
  const customers=new Map<string,FirebaseFirestore.DocumentData>();
  for(const field of ['mobile','mobileNormalized']){
   const found=await tx.get(db.collection('customers').where(field,'in',variants).limit(3));
   found.docs.forEach(d=>customers.set(d.id,d.data()));
  }
  if(customers.size>1)return blocked('multiple_customers');
  const customer=customers.size===1?[...customers][0]:undefined;
  if(customer){
   const existing=await tx.get(db.collection('leads').where('customerId','==',customer[0]).limit(2));
   if(existing.size>1)return blocked('customer_leads',existing.docs.map(d=>d.data()));
   if(existing.size===1){
    const d=existing.docs[0],l=d.data();
    // Never associate a different mobile with a customer-linked lead.
    if(![norm(l.mobile),norm(l.alternateMobile)].includes(mobile))return blocked('customer_mismatch',[l]);
    return {kind:'existing',leadId:d.id,leadNo:String(l.leadNo??''),linked:false} as const;
   }
  }
  return {kind:'new',customer} as const;
}

const digestId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
async function reviewIdentity(db:Firestore,uid:string,runId:string){
 return db.runTransaction(async tx=>{
  const actor=(await tx.get(db.doc('users/'+uid))).data();
  if(!activeOwner(actor))throw new HttpsError('permission-denied','Only active owners or super administrators can inspect identity conflicts.');
  const record=(await tx.get(db.collection(runs).doc(runId))).data();
  if(record?.result!=='identity_review_required'||!digestId(record.conversationId)||!digestId(record.messageId)||
     hash(record.conversationId+':'+record.messageId)!==runId)throw new HttpsError('not-found','Review unavailable.');
  const ref=db.collection('whatsappConversations').doc(record.conversationId);
  const c=(await tx.get(ref)).data(),m=(await tx.get(ref.collection('messages').doc(record.messageId))).data();
  const mobile=norm(c?.waId);
  const recorded=reviewReasons.includes(record.reviewReason)?record.reviewReason:null;
  const conversation=record.conversationId.slice(0,12);
  if(!c||!m||!mobile||m.direction!=='inbound'||m.waId!==c.waId||!m.phoneNumberId||m.phoneNumberId!==c.phoneNumberId||
     !(c.waId===mobile||c.waId==='91'+mobile)||typeof m.wamid!=='string'||
     hash(c.phoneNumberId+':'+c.waId)!==ref.id||hash(c.phoneNumberId+':'+m.wamid)!==record.messageId)
   return {conversation,recorded,current:'unavailable',candidates:[]};
  const result=await inspectIdentity(db,tx,mobile);
  return {conversation,recorded,current:result.kind==='blocked'?result.reason:'not_reproduced',
   candidates:result.kind==='blocked'?result.candidates:[]};
 },{readOnly:true});
}

export const manageWhatsAppCrmLeadWorkflow=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtimeAccount},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),profile=db.doc('users/'+uid),ref=db.doc(runtimePath);
 const actor=(await profile.get()).data();
 if(!activeOwner(actor))throw new HttpsError('permission-denied','Only active owners or super administrators manage this workflow.');
 const input=request.data;
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpsError('invalid-argument','Invalid workflow request.');
 if(input.action==='reviewIdentity'){
  if(!digestId(input.runId)||Object.keys(input).length!==2)throw new HttpsError('invalid-argument','Select a review run.');
  return reviewIdentity(db,uid,input.runId);
 }
 if(input.action==='status'){
  const [state,recent]=await Promise.all([ref.get(),db.collection(runs).orderBy('createdAt','desc').limit(20).get()]);
  return {...publicState(state.data()),canReviewIdentity:activeOwner(actor),recent:recent.docs.map(s=>({id:s.id,result:String(s.data().result??''),leadNo:String(s.data().leadNo??''),createdAt:s.data().createdAt?.toDate?.()?.toISOString?.()??''}))};
 }
 const enabling=input.action==='enable',changingMode=input.action==='setRoutingMode';
 const legacyMode='legacy_default';
 const targetMode=input.routingMode;
 if(changingMode){
  if(Object.keys(input).sort().join(',')!=='action,expectedVersion,requestId,routingMode'||![PRESENT_ROUTING_MODE,legacyMode].includes(targetMode))throw new HttpsError('invalid-argument','Choose the assignment policy.');
 }else if((!enabling&&input.action!=='disable')||Object.keys(input).some(k=>!['action','draftId','draftRevision','expectedVersion','requestId','routingMode'].includes(k))||(targetMode!==undefined&&(!enabling||targetMode!==PRESENT_ROUTING_MODE)))throw new HttpsError('invalid-argument','Invalid activation request.');
 if(!uuid(input.requestId)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0||(enabling&&(!uuid(input.draftId)||!Number.isSafeInteger(input.draftRevision)||input.draftRevision<1)))throw new HttpsError('invalid-argument','Invalid activation request.');
 // Exact prior fingerprint retained for legacy activation/disable and present-enabled recipes.
 const fingerprint=hash(JSON.stringify(changingMode?[input.action,targetMode,input.expectedVersion]:[input.action,input.draftId??'',input.draftRevision??0,input.expectedVersion,...(targetMode===PRESENT_ROUTING_MODE?[PRESENT_ROUTING_MODE]:[])]));
 const receipt=db.collection('whatsappWorkflowActivationReceipts').doc(hash(uid+':'+input.requestId));
 const modeOf=(d:FirebaseFirestore.DocumentData|undefined)=>d?.routingMode===PRESENT_ROUTING_MODE?PRESENT_ROUTING_MODE:legacyMode;
 const auditState=(d:FirebaseFirestore.DocumentData|undefined)=>({enabled:d?.enabled===true,version:d?.version??0,draftId:String(d?.draftId??''),draftRevision:Number(d?.draftRevision??0),routingMode:modeOf(d)});
 return db.runTransaction(async tx=>{
  const [actor,old,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);
  if(!activeOwner(actor.data()))throw new HttpsError('permission-denied','Your access changed.');
  if(prior.exists){if(prior.data()?.fingerprint!==fingerprint)throw new HttpsError('already-exists','Activation request already used.');return {...publicState(old.data()),replayed:true,...(prior.data()?.after?{applied:prior.data()?.after}:{})};}
  const current=old.data(),v=current?.version??0;
  if(v!==input.expectedVersion)throw new HttpsError('aborted','Workflow state changed. Reload.');
  const before=auditState(current);
  if(changingMode){
   if(current?.enabled!==true||!uuid(current.draftId)||!Number.isSafeInteger(current.draftRevision))throw new HttpsError('failed-precondition','Enable a reviewed CRM lead workflow first.');
   // The original enabler is the trusted inbound actor, not merely the owner
   // pressing this button. A mode change must not silently replace that actor.
   const ownerReview='Active workflow owner needs review; disable and re-enable under an active owner.';
   if(!validId(current.enabledBy)||!(current.enabledAt instanceof Timestamp)||!Number.isFinite(current.enabledAt.toMillis())||current.enabledAt.toMillis()<=0||current.enabledAt.toMillis()>Date.now())throw new HttpsError('failed-precondition',ownerReview);
   const [activationOwner,draftSnapshot]=await Promise.all([tx.get(db.doc('users/'+current.enabledBy)),tx.get(db.collection(drafts).doc(current.draftId))]);
   if(!activeOwner(activationOwner.data()))throw new HttpsError('failed-precondition',ownerReview);
   const draft=draftSnapshot.data();
   if(!validRecipe(draft)||draft?.revision!==current.draftRevision)throw new HttpsError('failed-precondition','Active workflow configuration needs review.');
   if(modeOf(current)===targetMode)throw new HttpsError('failed-precondition','Assignment policy is already active.');
   // Preserve active recipe, enabledBy/enabledAt, no inactive window for incoming messages.
   // Reset cursor only at an explicit mode transition; atomic with immutable audit receipt.
   tx.update(ref,{version:v+1,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid,routingMode:targetMode===PRESENT_ROUTING_MODE?PRESENT_ROUTING_MODE:FieldValue.delete(),routingCursorUid:FieldValue.delete(),routingCursorDay:FieldValue.delete()});
   const after={...before,version:v+1,routingMode:targetMode};
   tx.create(receipt,{fingerprint,action:input.action,before,after,createdAt:FieldValue.serverTimestamp(),actorUid:uid});
   return {enabled:true,version:v+1,draftId:before.draftId,draftRevision:before.draftRevision,...(targetMode===PRESENT_ROUTING_MODE?{routingMode:PRESENT_ROUTING_MODE}:{}),applied:after};
  }
  if(enabling){
   const draft=(await tx.get(db.collection(drafts).doc(input.draftId))).data();
   if(!validRecipe(draft)||draft?.revision!==input.draftRevision)throw new HttpsError('failed-precondition','Save and review the single incoming-message CRM lead workflow first.');
   if(current?.enabled===true)throw new HttpsError('failed-precondition','Disable the existing CRM lead workflow before enabling another.');
  }else if(current?.enabled!==true)throw new HttpsError('failed-precondition','Workflow is not active.');
  const next={enabled:enabling,version:v+1,draftId:enabling?input.draftId:current?.draftId??'',draftRevision:enabling?input.draftRevision:current?.draftRevision??0,enabledBy:enabling?uid:current?.enabledBy??'',enabledAt:enabling?FieldValue.serverTimestamp():current?.enabledAt??null,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid,...(enabling&&targetMode===PRESENT_ROUTING_MODE?{routingMode:PRESENT_ROUTING_MODE}:{})};
  const after=auditState(next);
  tx.set(ref,next);
  tx.create(receipt,{fingerprint,action:input.action,before,after,createdAt:FieldValue.serverTimestamp(),actorUid:uid});
  return {enabled:enabling,version:v+1,draftId:next.draftId,draftRevision:next.draftRevision,...(enabling&&targetMode===PRESENT_ROUTING_MODE?{routingMode:PRESENT_ROUTING_MODE}:{}),applied:after};
 });
});

// Shared CRM lead allocation: only callers that have already verified identity and
// actor scope may invoke this inside their transaction. No customer/account creation.
export async function createWhatsAppCrmLead(db:Firestore,tx:FirebaseFirestore.Transaction,input:{
 actorUid:string;conversationId:string;mobile:string;name:string;customerId:string;
 details?:{address:string;city:string;state:string;pincode:string;alternateMobile:string};
 assignedSelf?:string;
 attendanceRouting?:PresentRoutingDecision;
 attendanceRoutingRunId?:string;
 automationSettings?:FirebaseFirestore.DocumentData;
 followUpFields?:ReturnType<typeof minuteFollowUpFields>;
}){
 const sequence=db.doc('invoiceSequences/crm_leads_permanent'),routing=db.doc('businessSettings/crmAssignment');
 const [seq,route]=await Promise.all([tx.get(sequence),tx.get(routing)]),s=seq.data(),r=route.data();
 let assignedToUid='',assignedTo='';
 const candidate=input.assignedSelf||(r?.enabled===true&&validId(r.defaultAssigneeUid)?r.defaultAssigneeUid:'');
 if(!input.attendanceRouting&&candidate){
  const u=(await tx.get(db.doc('users/'+candidate))).data();
  if(u?.status==='active'&&u.role==='telecaller'){assignedToUid=candidate;assignedTo=String(u.displayName||u.name||'Telecaller').slice(0,200);}
 }
 const bad=()=>{throw Error('CRM lead numbering needs review.');};
 if(seq.exists&&(s?.series!=='crm_leads'||s?.financialYear!=='PERMANENT'||s?.renumbering===true))bad();
 if(!seq.exists&&!(await tx.get(db.collection('leads').where('leadNo','>=','LD-').where('leadNo','<','LD-\uf8ff').limit(1))).empty)bad();
 const previous=seq.exists?s?.lastNumber:0;
 if(!Number.isSafeInteger(previous)||previous<0||previous>=999999999)bad();
 const next=previous+1,leadNo='LD-'+String(next).padStart(6,'0');
 if(!(await tx.get(db.collection('leads').where('leadNo','==',leadNo).limit(1))).empty)bad();
 // Last awaited numbering read is complete. Prevent a prior-day assignment and audit.
 const finalRouting=input.attendanceRouting?currentDayRouting(input.attendanceRouting):undefined;
 if(finalRouting){assignedToUid=finalRouting.uid;assignedTo=finalRouting.name;}
 const leadRef=db.collection('leads').doc(),stamp=FieldValue.serverTimestamp();
 if(seq.exists)tx.update(sequence,{lastNumber:next,updatedAt:stamp,updatedBy:input.actorUid});
 else tx.create(sequence,{series:'crm_leads',financialYear:'PERMANENT',lastNumber:next,lastLeadId:'',createdAt:stamp,createdBy:input.actorUid,updatedAt:stamp,updatedBy:input.actorUid});
 tx.create(leadRef,{leadNo,name:input.name,mobile:input.mobile,alternateMobile:'',email:'',address:'',city:'',state:'',pincode:'',postOffice:'',customerType:'retail',interest:'',source:'WhatsApp',stage:'new',priority:'normal',assignedTo,assignedToUid,...(finalRouting?.uid&&input.attendanceRoutingRunId?{lastAssignmentHistoryId:input.attendanceRoutingRunId,...newRoundRobinFields(Date.now(),input.automationSettings,true,finalRouting.uid,input.attendanceRoutingRunId)}:{}),followUpDate:finalRouting?.day??'',...(finalRouting?.day?dateOnlyFollowUpFields(finalRouting.day):{}),...input.followUpFields,estimatedValue:0,notes:input.details?'Created from WhatsApp Sales Desk.':'Created from incoming WhatsApp enquiry.',customerId:input.customerId,lostReason:'',campaignId:'',campaignCode:'',campaignName:'',utmSource:'',utmMedium:'',utmCampaign:'',utmTerm:'',whatsappConversationId:input.conversationId,createdBy:input.actorUid,...(!input.details?{createdByAutomation:'whatsapp_crm_lead'}:{}),...input.details,createdAt:stamp,updatedAt:stamp,updatedBy:input.actorUid});
 tx.create(db.collection(links).doc(hash(input.mobile)),{leadId:leadRef.id,createdAt:stamp});
 return {leadId:leadRef.id,leadNo,assignedToUid,...(finalRouting?{attendanceRouting:finalRouting}:{})};
}

// Trusted Firestore event only. Never invoke from a browser or create a customer record.
export async function processIncomingCrmLead(db:Firestore,conversationId:string,messageId:string,expectedPhone:string){
 const messageRef=db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId),conversationRef=db.doc('whatsappConversations/'+conversationId);
 const runRef=db.collection(runs).doc(hash(conversationId+':'+messageId)),stateRef=db.doc(runtimePath);
 return db.runTransaction(async tx=>{
  const [stateDoc,prior,msg,conv]=await Promise.all([tx.get(stateRef),tx.get(runRef),tx.get(messageRef),tx.get(conversationRef)]);
  if(prior.exists)return {result:prior.data()?.result??'processed',replayed:true};
  const state=stateDoc.data(),m=msg.data(),c=conv.data();
  if(!state?.enabled||!m||m.direction!=='inbound'||!c)return {result:'ignored'};
  const received=m.createdAt as Timestamp|undefined,enabled=state.enabledAt as Timestamp|undefined;
  if(!received?.toMillis||!enabled?.toMillis||received.toMillis()<enabled.toMillis())return {result:'ignored'};
  const type=String(m.type??'');
  if(!['text','button','interactive','image','audio','video','document','sticker','location','contacts','order','unsupported','unknown'].includes(type))return {result:'ignored'};
  if(!expectedPhone||m.phoneNumberId!==expectedPhone||c.phoneNumberId!==expectedPhone||m.waId!==c.waId||typeof m.waId!=='string'||typeof m.wamid!=='string'||conversationId!==hash(expectedPhone+':'+m.waId)||messageId!==hash(expectedPhone+':'+m.wamid))return {result:'ignored'};
  const writeRun=(result:string,leadNo='',leadId='',reviewReason='',routing?:PresentRoutingDecision)=>{
   tx.create(runRef,{workflowId:state.draftId,workflowRevision:state.draftRevision,activationVersion:state.version,result,...(reviewReason?{reviewReason}:{}),leadNo,leadId,conversationId,messageId,...(routing?{routingMode:PRESENT_ROUTING_MODE,routingReason:routing.reason,routingDay:routing.day,assignedToUid:routing.uid}:{}),createdAt:FieldValue.serverTimestamp()});
   return {result,leadNo};
  };
  if(!validId(state.enabledBy)||!uuid(state.draftId))return writeRun('configuration_review_required');
  const [owner,draft]=await Promise.all([tx.get(db.doc('users/'+state.enabledBy)),tx.get(db.collection(drafts).doc(state.draftId))]);
  if(!activeOwner(owner.data())||!validRecipe(draft.data())||draft.data()?.revision!==state.draftRevision)return writeRun('configuration_review_required');
  return runCrmLeadTransaction(db,tx,{state,stateRef,m,c,owner,runRef,conversationId,writeRun});
 });
}
type GraphCrmContext={eventAtMs:number;runId:string;assignNodeId:string;followUpNodeId:string};
type RunWriter=(result:string,leadNo?:string,leadId?:string,reviewReason?:string,routing?:PresentRoutingDecision)=>{result:string;leadNo:string};
function minuteFollowUpFields(due:number){
 const date=new Date(due+19800000).toISOString().slice(0,10);
 return {followUpDate:date,nextFollowUpAt:Timestamp.fromMillis(due),followUpPrecision:'minute',followUpAlertDueAt:Timestamp.fromMillis(due)};
}
async function runCrmLeadTransaction(db:Firestore,tx:FirebaseFirestore.Transaction,input:{state:FirebaseFirestore.DocumentData;stateRef:FirebaseFirestore.DocumentReference;m:FirebaseFirestore.DocumentData;c:FirebaseFirestore.DocumentData;owner:FirebaseFirestore.DocumentSnapshot;runRef:FirebaseFirestore.DocumentReference;conversationId:string;writeRun:RunWriter;graph?:GraphCrmContext}){
 const {state,stateRef,m,c,owner,runRef,conversationId,writeRun,graph}=input;
  const mobile=norm(m.waId);
  if(!mobile||!(m.waId===mobile||m.waId==='91'+mobile))return writeRun('unsupported_mobile');
  const identity=await inspectIdentity(db,tx,mobile);
  if(identity.kind==='blocked')return writeRun('identity_review_required','','',identity.reason);
  const linkRef=db.collection(links).doc(hash(mobile));
  const routeMode=state.routingMode===PRESENT_ROUTING_MODE;
  if(state.routingMode!==undefined&&!routeMode)return writeRun('configuration_review_required');
  const automationSettings=routeMode?(await tx.get(db.doc(CRM_AUTOMATION_SETTINGS))).data():undefined;
  const stamp=()=>FieldValue.serverTimestamp();
  const graphFollowUp=graph?minuteFollowUpFields(graph.eventAtMs+60*60000):undefined;
  const recordAssignment=(leadId:string, routing:PresentRoutingDecision)=>{
   if(!routing.uid)return;
   tx.update(stateRef,{routingCursorDay:routing.day,routingCursorUid:routing.uid});
   tx.create(db.doc('leads/'+leadId+'/assignmentHistory/'+runRef.id),{previousAssignedToUid:'',previousAssignedTo:'',newAssignedToUid:routing.uid,newAssignedTo:routing.name,reason:'Automatic WhatsApp assignment to a checked-in telecaller',changedBy:state.enabledBy,changedByName:String(owner.data()?.displayName||owner.data()?.name||'Workflow owner').slice(0,200),changedAt:stamp()});
  };
  if(identity.kind==='existing'){
   const {leadId,leadNo}=identity;
   let routing:PresentRoutingDecision|undefined;
   if(routeMode){
    const leadRef=db.doc('leads/'+leadId),existing=(await tx.get(leadRef)).data();
    if(graph&&(!existing||existing.source!=='WhatsApp'))return writeRun('identity_review_required',leadNo,leadId,'non_whatsapp_lead');
    if(existing&&['new','contacted','follow_up'].includes(existing.stage)&&(existing.assignedToUid===undefined||existing.assignedToUid===null||existing.assignedToUid==='')&&(existing.assignedTo===undefined||existing.assignedTo===null||existing.assignedTo==='')){
     routing=currentDayRouting(await selectPresentTelecaller(db,tx,state,new Date(),undefined,crmAutomationConfig(automationSettings).roundRobinWorkloadEnabled));
     const due=(!graph||(!existing.firstResponseAt&&!existing.lastCallAt&&!existing.lastContactAt&&!existing.callCount&&!existing.nextFollowUpAt))&&(existing.followUpDate===undefined||existing.followUpDate===null||existing.followUpDate==='');
     if(routing.uid||due)tx.update(leadRef,{...(routing.uid?{assignedToUid:routing.uid,assignedTo:routing.name,lastAssignmentHistoryId:runRef.id,...newRoundRobinFields(Date.now(),automationSettings,existing.stage==='new'&&!existing.firstResponseAt&&!existing.lastCallAt&&!existing.lastContactAt&&!existing.callCount,routing.uid,runRef.id)}:{}),...(due?(graphFollowUp??{followUpDate:routing.day,...dateOnlyFollowUpFields(routing.day)}):{}),updatedAt:stamp(),updatedBy:state.enabledBy});
     recordAssignment(leadId,routing);
    }else if(graphFollowUp&&existing?.stage==='new'&&!existing.firstResponseAt&&!existing.lastCallAt&&!existing.lastContactAt&&!existing.callCount&&!existing.nextFollowUpAt&&!existing.followUpDate){
     tx.update(leadRef,{...graphFollowUp,updatedAt:stamp(),updatedBy:state.enabledBy});
    }
   }
   if(!identity.linked)tx.create(linkRef,{leadId,createdAt:FieldValue.serverTimestamp()});
   return writeRun('existing_lead',leadNo,leadId,'',routing);
  }
  const customer=identity.customer;
  const name=String(customer?.[1]?.name||c.customerName||'WhatsApp enquiry').trim().slice(0,200)||'WhatsApp enquiry';
  try{
   const routing=routeMode?await selectPresentTelecaller(db,tx,state,new Date(),undefined,crmAutomationConfig(automationSettings).roundRobinWorkloadEnabled):undefined;
   const lead=await createWhatsAppCrmLead(db,tx,{actorUid:state.enabledBy,conversationId,mobile,name,customerId:customer?.[0]??'',...(routing?{attendanceRouting:routing,attendanceRoutingRunId:runRef.id,automationSettings}:{}),...(graphFollowUp?{followUpFields:graphFollowUp}:{})});
   if(lead.attendanceRouting)recordAssignment(lead.leadId,lead.attendanceRouting);
   return writeRun(lead.assignedToUid?'created_assigned':'created_unassigned',lead.leadNo,lead.leadId,'',lead.attendanceRouting);
  }catch(e){if(e instanceof Error&&e.message==='CRM lead numbering needs review.')return writeRun('sequence_review_required');throw e;}
}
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
 return runCrmLeadTransaction(db,tx,{state,stateRef,m,c,owner,runRef,conversationId,writeRun,graph:input});
}
/** Server-only signed callback marker plus exact stored message/line identity.
 * Never suppress an ordinary inbound, another automation claim or arbitrary marker. */
export function isExactPrivateGraphCrmExclusion(m:FirebaseFirestore.DocumentData|undefined,conversationId:string,messageId:string){
 return !!m&&m.direction==='inbound'&&m.type==='button'&&typeof m.content?.payload==='string'&&/^wg1_[a-f0-9]{32}$/.test(m.content.payload)&&typeof m.phoneNumberId==='string'&&/^[1-9]\d{0,39}$/.test(m.phoneNumberId)&&typeof m.waId==='string'&&/^91[6-9]\d{9}$/.test(m.waId)&&typeof m.wamid==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(m.wamid)&&hash(m.phoneNumberId+':'+m.waId)===conversationId&&hash(m.phoneNumberId+':'+m.wamid)===messageId&&m.adInquiryEvidenceId===undefined&&m.orderServiceConsentEvidenceId===undefined&&m.linearWorkflowEvidenceId===undefined&&((m.privateGraphPilotEvidenceId===messageId&&m.privateGraphPilotHeldEvidenceId===undefined)||(m.privateGraphPilotHeldEvidenceId===messageId&&m.privateGraphPilotEvidenceId===undefined));
}
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const captureWhatsAppCrmLead=onDocumentCreated({document:'whatsappConversations/{conversationId}/messages/{messageId}',region:'asia-south1',serviceAccount:runtimeAccount,secrets:[phone,...linkRefreshSecrets],retry:true},async event=>{
 // Exact owner verification messages are server-marked only by the signed webhook.
 const source=event.data?.data(),id=event.params.messageId;
 if(source?.ownerPaymentPilotEvidenceId===id)return;
 if(isExactPrivateGraphCrmExclusion(source,event.params.conversationId,id))return;
 const db=getFirestore(),conversationId=event.params.conversationId,messageId=event.params.messageId,line=phone.value().trim(),signed=event.data?.data()?.adInquiryEvidenceId===messageId;
 const allowed=!!source&&source.direction==='inbound'&&source.automationSuppressed!==true&&await db.runTransaction(async tx=>automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),source.automationControlRevision,source.messageAt?.toMillis?.()));
 const generic=signed&&allowed?await prepareGenericWelcome(db,conversationId,messageId,line):'ignored';
 await processIncomingCrmLead(db,conversationId,messageId,line);
 if(!allowed)return;
 if(generic==='neutral'){
  // Greeting already queued; only exact contextual Order Now may transfer.
  await routeGenericWelcomeChoice(db,conversationId,messageId,line,()=>refreshReleasedPaymentLink(db,{kind:'inbound',conversationId,messageId},line),()=>processCtwaInbound(db,conversationId,messageId,line,Date.now,(tx,state,gate)=>paymentLinkCtwaQuote(db,tx,state,gate),(tx,input)=>paymentLinkCtwaReadiness(db,tx,input),true));return;
 }
 // Explicit signed evidence + default-off server gate. Existing CRM capture is committed first.
 if(generic==='order'){if(await refreshReleasedPaymentLink(db,{kind:'inbound',conversationId,messageId},line)==='retry')throw Error('Scoped payment connection refresh pending');await processCtwaInbound(db,conversationId,messageId,line,Date.now,(tx,state,gate)=>paymentLinkCtwaQuote(db,tx,state,gate),(tx,input)=>paymentLinkCtwaReadiness(db,tx,input));}
});
