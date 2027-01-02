<script lang="ts">
  import {takeLinkedCrmLead} from '../whatsapp/crmLeadLink';
  import RecordPager from '../shared/RecordPager.svelte';
  import {dialNumber,beginManualTimer,elapsedManualSeconds,pauseManualTimer,resumeManualTimer,endManualTimer,durationLabel,indiaDay,timestampMs,callQueueRank,prioritizedCallQueue,type ManualTimer} from './callPanelModel';
  import { onMount,untrack } from 'svelte';
  import {crmCallingQueueMemo} from './crmCallingQueueMemo';
  import type {QueueLease} from './crmCallingQueueCache';
  import CrmStatusPill from './components/CrmStatusPill.svelte';
  import {isCrmStatus,type CrmStatus} from './crmStatusLabels';
  import { onAuthStateChanged } from 'firebase/auth';
  import {
    collection, deleteDoc, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, query, serverTimestamp, updateDoc, where, orderBy, limit, startAfter,
    type DocumentData, type QueryDocumentSnapshot
  } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { legacyLeadMetadataSnapshot } from '../../../functions/src/crm/legacyLeadMetadataSnapshot';
  import { canAccessModule } from '../../permissions/rbac';
  import { normalizeIndianMobile } from '../../services/customerIdentity';
  import { findWhatsAppLeadChat, inboxNumber } from '../whatsapp/callingDesk';
  import CrmWorkspaceNav from './components/CrmWorkspaceNav.svelte';
  import CrmVerifiedReports from './components/CrmVerifiedReports.svelte';
  import PostSaleTasks from './components/PostSaleTasks.svelte';
  import CrmAutomationPanel from './components/CrmAutomationPanel.svelte';
  import CrmLeadCleanupPanel from './components/CrmLeadCleanupPanel.svelte';
  import CrmReorderFollowUps from './components/CrmReorderFollowUps.svelte';
  import CrmStaffAlerts from './components/CrmStaffAlerts.svelte';

  type Stage = 'new' | 'contacted' | 'follow_up' | 'converted' | 'lost';
  type CallOutcome = 'answered' | 'no_answer' | 'busy' | 'switched_off' | 'interested' | 'not_interested' | 'callback';
  type Source = 'WhatsApp' | 'Instagram' | 'Facebook' | 'Website' | 'Phone call' | 'Walk-in' | 'Referral' | 'Exhibition' | 'POS Store' | 'POS Online' | 'POS B2B' | 'POS Exhibition' | 'Other';
  type Lead = {
    id: string; leadNo: string; assignedToUid: string; name: string; mobile: string; alternateMobile: string; email: string;
    address: string; city: string; state: string; pincode: string; postOffice: string;
    customerType: 'retail' | 'b2b' | 'online'; interest: string; source: Source;
    stage: Stage; priority: 'low' | 'normal' | 'high'; assignedTo: string;
    followUpDate: string; nextFollowUpAtMs?:number|null; followUpPrecision?:'date'|'minute'|null; estimatedValue: number; notes: string;
    customerId: string; lostReason: string; latestInvoiceNo?: string; convertedInvoiceNos?: string[]; campaignId?:string; campaignCode?:string; campaignName?:string; utmSource:string; utmMedium:string; utmCampaign:string; utmContent:string; utmTerm:string; convertedAt?: unknown; convertedBy?: string; lostAt?: unknown; lostBy?: string; callCount?: number; lastCallOutcome?: string; lastContactAt?: unknown; createdAt?: unknown; updatedAt?: unknown;
  };
  type LeadForm = Omit<Lead, 'id' | 'leadNo' | 'createdAt' | 'updatedAt'>;
  type CustomerOption = { id: string; name: string; mobile: string };
  type CampaignOption = { id:string; campaignCode:string; name:string; platform:string; status:string };
  let campaignOptions = $state<CampaignOption[]>([]);
  let defaultLeadAssignmentUid = $state('');
  let defaultLeadAssignmentName = $state('');
  let defaultLeadAssignmentEnabled = $state(false);
  let savingDefaultLeadAssignment = $state(false);
  let defaultAssignmentVersion = $state('');
  let defaultAssignmentPending: {uid:string;assigneeUid:string;expectedVersion:string;requestId:string}|null=null;
  function readDefaultAssignment(snap:{exists:()=>boolean;data:()=>DocumentData|undefined;metadata?:{fromCache?:boolean}}) {
    const assignment=snap.exists()?snap.data()??{}:{};
    const ts=assignment.updatedAt;
    defaultAssignmentVersion=snap.metadata?.fromCache?'':!snap.exists()?'missing':ts===undefined?'legacy':Number.isInteger(ts?.seconds)&&Number.isInteger(ts?.nanoseconds)?String(ts.seconds)+':'+String(ts.nanoseconds):'';
    defaultLeadAssignmentEnabled=assignment.enabled===true&&typeof assignment.defaultAssigneeUid==='string'&&assignment.defaultAssigneeUid.length>0;
    defaultLeadAssignmentUid=defaultLeadAssignmentEnabled?String(assignment.defaultAssigneeUid):'';
    defaultLeadAssignmentName=defaultLeadAssignmentEnabled?String(assignment.defaultAssigneeName??''):'';
  }
  // Calling campaigns reuse existing marketingCampaigns and lead attribution; no duplicate campaign collection.
  let autoDistributing = $state(false);
  let showAutoAssignPreview = $state(false);

  const blank = (): LeadForm => ({
    name: '', mobile: '', alternateMobile: '', email: '', address: '', city: '', state: 'Karnataka', pincode: '', postOffice: '', customerType: 'retail', interest: '', source: 'WhatsApp',
    stage: 'new', priority: 'normal', assignedTo: '', assignedToUid: '', followUpDate: '', estimatedValue: 0,
    notes: '', customerId: '', lostReason: '', campaignId:'', campaignCode:'', campaignName:'', utmSource:'', utmMedium:'', utmCampaign:'', utmContent:'', utmTerm:''
  });
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,10); };
  const digits = (v: string) => v.replace(/\D/g, '');
  const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number.isFinite(v) ? v : 0);
  const stageName = (s: Stage) => ({ new: 'New', contacted: 'Contacted', follow_up: 'Follow-up', converted: 'Converted', lost: 'Lost' }[s]);
  const sources: Source[] = ['WhatsApp','Instagram','Facebook','Website','Phone call','Walk-in','Referral','Exhibition','POS Store','POS Online','POS B2B','POS Exhibition','Other'];

  let leads = $state<Lead[]>([]);
  let selectedLead = $state<Lead | null>(null);
  let deleteLeadTarget = $state<Lead | null>(null);
  let deletingLead = $state(false);
  type LeadTimelineItem = { id:string; kind:'call'|'assignment'|'note'; title:string; detail:string; actor:string; createdAt:unknown };
  let leadTimeline = $state<LeadTimelineItem[]>([]);
  let leadTimelineLoading = $state(false);
  let leadTimelineError = $state('');
  let updatingLeadStage = $state(false);
  let pendingExhibitionFollowUp=$state<Record<string,{uid:string;requestId:string}>>({});
  async function loadLeadTimeline(lead: Lead) {
    if (!db) return;
    leadTimelineLoading = true;
    leadTimelineError = '';
    try {
      const activityRef = collection(db, 'leads', lead.id, 'activities');
      const noteRef = collection(db, 'leads', lead.id, 'internalNotes');
      const activityPromise = getDocs(query(activityRef, orderBy('createdAt', 'desc'), limit(12)));
      const notePromise = getDocs(query(noteRef, orderBy('createdAt', 'desc'), limit(8)));
      const assignmentPromise = isManagerView
        ? getDocs(query(collection(db, 'leads', lead.id, 'assignmentHistory'), orderBy('changedAt', 'desc'), limit(8)))
        : Promise.resolve(null);
      const [activities, notes, assignments] = await Promise.all([activityPromise, notePromise, assignmentPromise]);
      const items: LeadTimelineItem[] = [
        ...activities.docs.map(d => ({ id:d.id, kind:'call' as const, title:`Call · ${String(d.data().outcome ?? 'activity').replaceAll('_',' ')}`, detail:[String(d.data().notes ?? ''), d.data().completedFollowUpDate ? `Completed due follow-up: ${String(d.data().completedFollowUpDate)}` : 'Follow-up not marked completed', d.data().nextFollowUpDate ? `Next follow-up: ${String(d.data().nextFollowUpDate)}` : ''].filter(Boolean).join(' · '), actor:String(d.data().createdByName ?? ''), createdAt:d.data().createdAt })),
        ...notes.docs.map(d => ({ id:d.id, kind:'note' as const, title:'Internal note added', detail:String(d.data().text ?? ''), actor:String(d.data().createdByName ?? ''), createdAt:d.data().createdAt })),
        ...(assignments?.docs ?? []).map(d => ({ id:d.id, kind:'assignment' as const, title:`Assignment · ${String(d.data().previousAssignedTo || 'Unassigned')} → ${String(d.data().newAssignedTo || 'Unknown')}`, detail:String(d.data().reason ?? ''), actor:String(d.data().changedByName ?? ''), createdAt:d.data().changedAt }))
      ];
      leadTimeline = items.sort((a,b) => timestampValue(b.createdAt) - timestampValue(a.createdAt)).slice(0,20);
    } catch (e) {
      leadTimeline = [];
      leadTimelineError = e instanceof Error ? e.message : 'Unable to load lead activity.';
    } finally { leadTimelineLoading = false; }
  }
  function openLeadDetail(lead: Lead) {
    selectedLead = lead; error = ''; success = ''; leadTimeline = []; leadTimelineError = '';
    void loadLeadTimeline(lead);
  }
  function closeLeadDetail() { selectedLead = null; }
  function requestLeadDeletion(lead: Lead) {
    if (userRole !== 'super_admin') return;
    deleteLeadTarget = lead;
    error = '';
  }
  async function confirmLeadDeletion() {
    const lead = deleteLeadTarget;
    if (!db || !lead || userRole !== 'super_admin' || deletingLead) return;
    deletingLead = true;
    error = '';
    try {
      invalidateCallingQueueCache();
      await deleteDoc(doc(db, 'leads', lead.id));
      leads = leads.filter(item => item.id !== lead.id);
      selectedLeadIds = selectedLeadIds.filter(id => id !== lead.id);
      if (selectedLead?.id === lead.id) selectedLead = null;
      deleteLeadTarget = null;
      success = `Lead ${lead.leadNo} was deleted.`;
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to delete this lead. Check your Super Admin permissions and try again.';
    } finally {
      deletingLead = false;
    }
  }
  let customers = $state<CustomerOption[]>([]);
  let customerOptionsLoading=$state(false),customerOptionsReady=$state(false),customerOptionsError=$state(''),exportingLeads=$state(false);
  let customerOptionsScope='',customerOptionsGeneration=0,customerOptionsFlight:Promise<CustomerOption[]>|null=null;
  function resetCustomerOptions(){
    customerOptionsGeneration++;customerOptionsScope='';customerOptionsFlight=null;customers=[];customerOptionsLoading=false;customerOptionsReady=false;customerOptionsError='';
  }
  async function loadCustomerOptions():Promise<CustomerOption[]>{
    if(!db||!authorized||!uid||auth?.currentUser?.uid!==uid||!navigator.onLine)throw Error('Connect and verify your account before loading customer links.');
    if(userRole==='telecaller')return [];
    const actor=uid,role=userRole,scope=actor+'|'+role;
    if(customerOptionsScope!==scope)resetCustomerOptions();
    if(customerOptionsReady&&customerOptionsScope===scope)return customers;
    if(customerOptionsFlight&&customerOptionsScope===scope)return customerOptionsFlight;
    customerOptionsScope=scope;customerOptionsLoading=true;customerOptionsError='';
    const generation=customerOptionsGeneration;
    const current=()=>customerOptionsGeneration===generation&&authorized&&uid===actor&&auth?.currentUser?.uid===actor&&userRole===role&&navigator.onLine;
    const task=(async()=>{
      const raw=await getDocsFromServer(collection(db!,'customers'));
      if(!current()||raw.metadata?.fromCache||raw.metadata?.hasPendingWrites)throw Error('Current customer links could not be verified.');
      const result=raw.docs.filter(d=>String(d.data().status??'active')==='active').map(d=>({id:d.id,name:String(d.data().name??''),mobile:String(d.data().mobile??'')}));
      if(role!=='cashier')result.sort((a,b)=>a.name.localeCompare(b.name));
      customers=result;customerOptionsReady=true;return result;
    })();
    customerOptionsFlight=task;
    try{return await task;}
    catch(e){if(current()){customerOptionsError='Could not verify customer links. Retry to load them.';customers=[];customerOptionsReady=false;}throw e;}
    finally{if(customerOptionsGeneration===generation&&customerOptionsFlight===task){customerOptionsFlight=null;customerOptionsLoading=false;}}
  }
  function requestFormCustomerOptions(){
    if(userRole==='telecaller'||userRole==='cashier')return;
    void loadCustomerOptions().catch(()=>{});
  }

  let form = $state<LeadForm>(blank());
  let editingId = $state('');
  let formOpen = $state(false);
  let formReviewBaseline:LeadForm|null=null;
  let formCorrectionReview=$state<{uid:string;leadId:string;previousSelection:string[]}|null>(null);
  const openPipelineStages=new Set<Stage>(['new','contacted','follow_up']);
  // Only route edits whose existing full save payload would leave every
  // non-metadata field untouched. Legacy/malformed records stay on their
  // existing path; an attempted callable is never retried as a direct write.
  const metadataLimits:Record<string,number>={email:320,address:2000,city:200,state:200,pincode:6,postOffice:300,interest:1000,notes:5000};
  type MetadataRequest={leadId:string;expectedVersion:string;requestId:string;patch:Record<string,string>};
  let metadataPending=$state<{uid:string;payload:MetadataRequest}|null>(null);
  const metadataVersion=(v:any)=>Number.isInteger(v?.seconds)&&Number.isInteger(v?.nanoseconds)?String(v.seconds)+':'+String(v.nanoseconds):'';
  const legacyMetadataVersions=new Map<string,Promise<string>>();
  let editingLegacyMetadataVersion:Promise<string>|null=null;
  async function legacyMetadataDigest(snapshot:string):Promise<string>{
    try{const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot));return 'legacy-sha256:'+Array.from(new Uint8Array(raw),b=>b.toString(16).padStart(2,'0')).join('');}catch{return '';}
  }
  function valueEqual(a:unknown,b:unknown):boolean {
    if(a===b)return true;
    if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((x,i)=>typeof x==='string'&&x===b[i]);
    const av=metadataVersion(a),bv=metadataVersion(b);
    return !!av&&av===bv;
  }
  function metadataCandidate(payload:DocumentData,base:Record<string,unknown>):Record<string,string>|null {
    const patch:Record<string,string>={};
    for(const [key,value] of Object.entries(payload)){
      if(key==='updatedAt'||key==='updatedBy'||valueEqual(value,base[key]))continue;
      if(!Object.hasOwn(metadataLimits,key)||typeof value!=='string'||value.length>metadataLimits[key])return null;
      patch[key]=value;
    }
    return Object.keys(patch).length?patch:null;
  }
  function metadataDefinite(e:unknown):boolean {
    return /^(?:functions\/)?(?:invalid-argument|permission-denied|unauthenticated|failed-precondition|already-exists|not-found)$/.test(String((e as {code?:string})?.code??''));
  }
  async function submitMetadataCorrection() {
    const pending=metadataPending;
    if(!pending||pending.uid!==uid||auth?.currentUser?.uid!==pending.uid||!functions)return;
    try {
      invalidateCallingQueueCache();
      await httpsCallable(functions,'saveCrmLeadMetadata')(pending.payload);
      if(metadataPending?.payload.requestId!==pending.payload.requestId||uid!==pending.uid||auth?.currentUser?.uid!==pending.uid)return;
      metadataPending=null;success='Lead details updated.';closeForm();await load();
    } catch(e) {
      if(metadataPending?.payload.requestId!==pending.payload.requestId||uid!==pending.uid||auth?.currentUser?.uid!==pending.uid)return;
      if(metadataDefinite(e))metadataPending=null;
      error=metadataDefinite(e)?(e instanceof Error?e.message:'Lead correction rejected. Refresh and review.'):
        'The saved lead correction is awaiting confirmation. Retry the same correction; do not edit until confirmed.';
    }
  }

  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let uid = $state('');
  let userName = $state('');
  let userRole = $state('');
  let activityHistory = $state<Record<string, {id:string; outcome:string; notes:string; createdByName:string; createdBy:string; createdAt:unknown; nextFollowUpDate:string; completedFollowUpDate:string}[]>>({});
  let historyLead = $state<Lead | null>(null);
  let historyLoading = $state(false);
  let historyHasMore = $state(false);
  let historyCursor = $state<QueryDocumentSnapshot<DocumentData> | null>(null);
  const HISTORY_PAGE_SIZE = 50;
  type InternalNote = { id:string; text:string; createdBy:string; createdByName:string; createdAt:unknown };
  let notesLead = $state<Lead | null>(null);
  type LeadRecordPayload={kind:'note'|'communication';leadId:string;requestId:string;text:string;eventType?:'prepared'|'sent_manual'|'customer_replied'};
  const pendingLeadRecords=new Map<string,{uid:string;payload:LeadRecordPayload}>();
  let noteRetryPending=$state(false),communicationRetryType=$state<LeadRecordPayload['eventType']|null>(null);
  const leadRecordKey=(kind:string,leadId:string)=>kind+':'+leadId;
  function pendingRecord(kind:string,leadId:string){const key=leadRecordKey(kind,leadId),record=pendingLeadRecords.get(key);if(record&&record.uid!==uid){pendingLeadRecords.delete(key);return undefined;}return record;}
  const definitiveRecordError=(e:unknown)=>/invalid-argument|permission-denied|unauthenticated/.test(String((e as {code?:string})?.code??''));
  let internalNotes = $state<InternalNote[]>([]);
  let internalNoteText = $state('');
  type DuplicateGroup = { key:string; signal:string; matchType:'mobile'|'email'|'name_pin'; leads:Lead[] };
  let duplicateDecisionGroup = $state<DuplicateGroup | null>(null);
  let duplicateDecision = $state<'separate'|'same_customer'|'needs_review'>('needs_review');
  let duplicateDecisionReason = $state('');
  let savingDuplicateDecision = $state(false);
  let notesLoading = $state(false);
  let savingInternalNote = $state(false);
  type WhatsAppLog = {id:string; eventType:string; message:string; createdByName:string; createdBy:string; createdAt:unknown};
  let whatsappLead = $state<Lead | null>(null);
  let whatsappLogs = $state<WhatsAppLog[]>([]);
  let whatsappMessage = $state('');
  let whatsappLoading = $state(false);
  let whatsappSaving = $state(false);
  let notesHasMore = $state(false);
  let notesCursor = $state<QueryDocumentSnapshot<DocumentData> | null>(null);
  const NOTES_PAGE_SIZE = 50;
  let error = $state('');
  let success = $state('');
  let search = $state('');
  let stageFilter = $state('all');
  // Presentation only: last call outcome is separate from authoritative pipeline stage.
  let lastOutcomeFilter = $state('all');
  const queueOutcomeOptions = [{value:'all',label:'All call results'},{value:'none',label:'No result recorded'},{value:'answered',label:'Answered'},{value:'no_answer',label:'No answer'},{value:'busy',label:'Busy'},{value:'switched_off',label:'Switched off'},{value:'interested',label:'Interested'},{value:'not_interested',label:'Not interested'},{value:'callback',label:'Callback'}];
  let sourceFilter = $state('all');
  let ageFilter = $state('all');
  let leadSort = $state<'priority'|'newest'|'oldest'|'name'|'value'|'followup'>('priority');
  let callLead = $state<Lead | null>(null);
  let copiedMobile = $state('');
  let callOutcome = $state<CallOutcome>('answered');
  let callNotes = $state('');
  let nextCallDate = $state('');
  let loggingCall = $state(false);
  let callSaveNotice = $state('');
  let lastSavedCallHandoff=$state<{uid:string;leadId:string;name:string;activityId:string}|null>(null);
  let workbenchFilter = $state<'all'|'today'|'overdue'|'upcoming'|'uncontacted'>('all');
  let followUpQueueFilter = $state<'all'|'overdue'|'today'|'upcoming'|'unscheduled'>('all');
  let crmWorkspaceTab = $state<'call_now'|'leads'|'followups'|'post_sale'|'telecaller'|'team'|'manager'|'reports'>('call_now');
  type QueueTier='overdue'|'today'|'new';
  type IndexedQueuePage={rows:DocumentData[];nextCursor:unknown;complete:boolean;totalLeadRecords:number;convertedLeadStatusRecords:number};
  let indexedRows=$state<Lead[]>([]),indexedCursors=$state<Record<QueueTier,unknown>>({overdue:null,today:null,new:null}),indexedComplete=$state<Record<QueueTier,boolean>>({overdue:false,today:false,new:false}),indexedVerified=$state(false),indexedCompatibility=$state(false),indexedLoading=$state(false),indexedTotal=$state(0),indexedConverted=$state(0),allLeadsLoaded=$state(false);let indexedStamp=0;
  let indexedCachedAt=$state(0),indexedCacheExpiresAt=0,queueActionBusy=$state(false);
  let queueProfileEpoch=0;
  function clearIndexedDisplay(){indexedRows=[];indexedCursors={overdue:null,today:null,new:null};indexedComplete={overdue:false,today:false,new:false};indexedVerified=false;indexedCompatibility=false;indexedLoading=false;indexedTotal=0;indexedConverted=0;indexedCachedAt=0;indexedCacheExpiresAt=0;}
  function invalidateCallingQueueCache(){crmCallingQueueMemo.invalidate();indexedStamp++;clearIndexedDisplay();}
  function revokeCallingQueue(){crmCallingQueueMemo.revoke();indexedStamp++;clearIndexedDisplay();}
  const queueTiers:QueueTier[]=['overdue','today','new'];
  let callQueueNow=$state(Date.now()),callQueueSearch=$state(''),callQueuePage=$state(1),callingSession=$state(false),autoDial=$state(false),sessionSeen=$state<string[]>([]),sessionSize=$state(0),callTimer=$state<ManualTimer|null>(null),timerTick=$state(Date.now()),durationEdit=$state<number|null>(null),nextCallTime=$state(''),connectedReported=$state(false),callMiniHistory=$state<{id:string;outcome:string;notes:string;createdAt:unknown;talkDurationSeconds:number|null;actor:string}[]>([]),callHistoryStamp=0;
  onMount(()=>{const interval=setInterval(()=>{timerTick=Date.now();if(indexedCachedAt&&timerTick>=indexedCacheExpiresAt){indexedStamp++;clearIndexedDisplay();}if(Math.floor(timerTick/60000)!==Math.floor(callQueueNow/60000))callQueueNow=timerTick;},1000);return()=>clearInterval(interval);});
  let managerQuickFilter = $state<'all'|'open_pipeline'|'new_today'|'converted_today'|'unassigned'>('all');
  let calendarMonth = $state(today().slice(0,7));
  let calendarSelectedDate = $state(today());
  const monthLabel = (value:string) => new Date(`${value}-15T12:00:00`).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  function shiftCalendarMonth(delta:number) {
    const d = new Date(`${calendarMonth}-15T12:00:00`);
    d.setMonth(d.getMonth()+delta);
    calendarMonth = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
  }
  function calendarDateKey(d:Date) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  const calendarCells = $derived.by(() => {
    const [year,month] = calendarMonth.split('-').map(Number);
    const first = new Date(year,month-1,1,12);
    const start = new Date(year,month-1,1-first.getDay(),12);
    return Array.from({length:42},(_,i)=>{ const d=new Date(start); d.setDate(start.getDate()+i); const key=calendarDateKey(d); return {key,day:d.getDate(),inMonth:d.getMonth()===month-1,count:leads.filter(l=>l.followUpDate===key && !['converted','lost'].includes(l.stage)).length}; });
  });
  const selectedDateLeads = $derived(leads.filter(l=>l.followUpDate===calendarSelectedDate && !['converted','lost'].includes(l.stage)).sort((a,b)=>(a.priority==='high'?0:a.priority==='normal'?1:2)-(b.priority==='high'?0:b.priority==='normal'?1:2)));
  let billedByLead = $state<Record<string, {orders:number; revenue:number; dispatched:number}>>({});
  // Analytics cohort dates filter leads by their creation date. Attributed sales
  // remain lifetime-to-date for those leads and are labelled accordingly.
  const defaultAnalyticsStart = () => { const d=new Date(); d.setDate(d.getDate()-29); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
  let analyticsStart = $state(defaultAnalyticsStart());
  let analyticsEnd = $state(today());
  let reassignLeadTarget = $state<Lead | null>(null);
  let assignableStaff = $state<{uid:string;name:string;email:string}[]>([]);
  let selectedStaffUid = $state('');
  let reassignmentReason = $state('');
  let loadingAssignableStaff = $state(false);
  let savingReassignment = $state(false);
  type SingleAssignmentRequest={requestId:string;mode:'single';assigneeUid:string;reason:string;targets:{id:string;previousUid:string;previousName:string}[]};
  type PendingSingleAssignment={uid:string;payload:SingleAssignmentRequest};
  let pendingSingleAssignment=$state<PendingSingleAssignment|null>(null);
  let singleAssignmentBlocked=$state(false);
  const singleAssignmentKey=(account:string)=>'wellwith-crm-single-assignment-v1:'+account;
  function restoreSingleAssignment(account:string){
    pendingSingleAssignment=null;singleAssignmentBlocked=false;
    try{
      const raw=sessionStorage.getItem(singleAssignmentKey(account));if(!raw)return;
      const record=JSON.parse(raw) as PendingSingleAssignment;const r=record.payload,t=r?.targets?.[0];
      if(record.uid!==account||r?.mode!=='single'||typeof r.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(r.requestId)||typeof r.assigneeUid!=='string'||!r.assigneeUid||typeof r.reason!=='string'||r.reason.length<3||r.reason.length>500||r.targets.length!==1||!t||typeof t.id!=='string'||typeof t.previousUid!=='string'||typeof t.previousName!=='string')throw new Error('Invalid transfer marker');
      pendingSingleAssignment=record;
    }catch{singleAssignmentBlocked=true;}
  }
  function clearSingleAssignment(account:string){sessionStorage.removeItem(singleAssignmentKey(account));pendingSingleAssignment=null;}

  let selectedLeadIds = $state<string[]>([]);
  let bulkAssignOpen = $state(false);
  let bulkAssignUid = $state('');
  let bulkAssignReason = $state('');
  let savingBulkAssignment = $state(false);
  type BulkAssignmentTarget={leadNo:string;id:string;previousUid:string;previousName:string;requestId:string};
  type PendingBulkAssignment={uid:string;assigneeUid:string;reason:string;targets:BulkAssignmentTarget[];next:number};
  let pendingBulkAssignment=$state<PendingBulkAssignment|null>(null);
  let bulkAssignmentBlocked=$state(false);
  const bulkAssignmentKey=(account:string)=>'wellwith-crm-bulk-assignment-v1:'+account;
  function restoreBulkAssignment(account:string){
    pendingBulkAssignment=null;bulkAssignmentBlocked=false;
    try{
      const raw=sessionStorage.getItem(bulkAssignmentKey(account));if(!raw)return;
      const record=JSON.parse(raw) as PendingBulkAssignment;
      if(record.uid!==account||typeof record.assigneeUid!=='string'||!record.assigneeUid||typeof record.reason!=='string'||!record.reason.startsWith('Bulk transfer: ')||record.reason.length<18||record.reason.length>500||!Array.isArray(record.targets)||!record.targets.length||record.targets.length>200||!Number.isInteger(record.next)||record.next<0||record.next>record.targets.length||record.targets.some(t=>!t||typeof t.id!=='string'||!t.id||typeof t.leadNo!=='string'||typeof t.previousUid!=='string'||typeof t.previousName!=='string'||typeof t.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(t.requestId))||new Set(record.targets.map(t=>t.id)).size!==record.targets.length||new Set(record.targets.map(t=>t.requestId)).size!==record.targets.length)throw new Error('Invalid bulk transfer marker');
      pendingBulkAssignment=record;selectedLeadIds=record.targets.slice(record.next).map(t=>t.id);
    }catch{bulkAssignmentBlocked=true;}
  }
  function saveBulkMarker(record:PendingBulkAssignment){sessionStorage.setItem(bulkAssignmentKey(record.uid),JSON.stringify(record));pendingBulkAssignment=record;}
  function clearBulkMarker(account:string){sessionStorage.removeItem(bulkAssignmentKey(account));pendingBulkAssignment=null;}

  type AutoAssignmentTarget={id:string;leadNo:string;requestId:string};
  type AutoAssignmentStaff={uid:string;name:string;load:number};
  type PendingAutoAssignment={uid:string;targets:AutoAssignmentTarget[];staff:AutoAssignmentStaff[];next:number;completed:number;skipped:number;inFlightUid:string};
  let pendingAutoAssignment=$state<PendingAutoAssignment|null>(null);
  let autoAssignmentBlocked=$state(false);
  const autoAssignmentKey=(account:string)=>'wellwith-crm-auto-assignment-v1:'+account;
  const validAutoId=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
  function saveAutoMarker(task:PendingAutoAssignment){sessionStorage.setItem(autoAssignmentKey(task.uid),JSON.stringify(task));pendingAutoAssignment=task;}
  function clearAutoMarker(account:string){sessionStorage.removeItem(autoAssignmentKey(account));pendingAutoAssignment=null;}
  function restoreAutoAssignment(account:string){
    pendingAutoAssignment=null;autoAssignmentBlocked=false;
    try{
      const raw=sessionStorage.getItem(autoAssignmentKey(account));if(!raw)return;
      const task=JSON.parse(raw) as PendingAutoAssignment;
      if(task.uid!==account||!Array.isArray(task.targets)||!task.targets.length||task.targets.length>200||!Array.isArray(task.staff)||!task.staff.length||task.staff.length>250||
        !Number.isSafeInteger(task.next)||task.next<0||task.next>task.targets.length||!Number.isSafeInteger(task.completed)||!Number.isSafeInteger(task.skipped)||task.completed<0||task.skipped<0||task.completed+task.skipped!==task.next||
        task.targets.some(t=>!t||!validAutoId(t.id)||typeof t.leadNo!=='string'||typeof t.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(t.requestId))||
        new Set(task.targets.map(t=>t.id)).size!==task.targets.length||new Set(task.targets.map(t=>t.requestId)).size!==task.targets.length||
        task.staff.some(x=>!x||!validAutoId(x.uid)||typeof x.name!=='string'||!Number.isSafeInteger(x.load)||x.load<0)||new Set(task.staff.map(x=>x.uid)).size!==task.staff.length||
        typeof task.inFlightUid!=='string'||(task.inFlightUid!==''&&(task.next>=task.targets.length||!task.staff.some(x=>x.uid===task.inFlightUid))))throw new Error('Invalid saved distribution');
      pendingAutoAssignment=task;
    }catch{autoAssignmentBlocked=true;}
  }

  // V5.31: controlled, manager-only bulk lead data correction.
  let bulkCorrectionOpen = $state(false);
  let bulkCorrectionPreviewed = $state(false);
  let bulkCorrectionReason = $state('');
  let bulkCorrectionSourceEnabled = $state(false);
  let bulkCorrectionPriorityEnabled = $state(false);
  let bulkCorrectionFollowUpEnabled = $state(false);
  let bulkCorrectionStageEnabled = $state(false);
  let bulkCorrectionSource = $state<Source>('WhatsApp');
  let bulkCorrectionPriority = $state<'low'|'normal'|'high'>('normal');
  let bulkCorrectionFollowUpDate = $state('');
  let bulkCorrectionStage = $state<Stage>('new');
  let savingBulkCorrection = $state(false);
  let bulkCorrectionResult = $state('');
  type CorrectionField = 'source'|'priority'|'followUpDate'|'stage';
  type CorrectionPayload = {requestId:string;reason:string;changes:Partial<Record<CorrectionField,string>>;targets:Array<{id:string;leadNo:string;stage:Stage;before:Partial<Record<CorrectionField,string>>}>};
  type CorrectionPlan = {uid:string;tasks:Array<{id:string;leadNo:string;payload:CorrectionPayload|null}>;next:number;changed:number;ambiguous:boolean};
  let correctionPlan=$state<CorrectionPlan|null>(null);
  const correctionRetryLocked=$derived(correctionPlan?.ambiguous===true);
  const isCorrectionManager = $derived(['super_admin','owner','manager'].includes(userRole));
  const bulkCorrectionTargets = $derived(leads.filter(l => selectedLeadIds.includes(l.id)));
  const bulkCorrectionFields = $derived([
    ...(bulkCorrectionSourceEnabled ? ['source'] : []),
    ...(bulkCorrectionPriorityEnabled ? ['priority'] : []),
    ...(bulkCorrectionFollowUpEnabled ? ['followUpDate'] : []),
    ...(bulkCorrectionStageEnabled ? ['stage'] : [])
  ]);
  type AssignmentEvent = { id:string; previousAssignedTo:string; previousAssignedToUid:string; newAssignedTo:string; newAssignedToUid:string; reason:string; changedBy:string; changedByName:string; changedAt:unknown };
  let assignmentHistoryLead = $state<Lead | null>(null);
  let assignmentHistory = $state<AssignmentEvent[]>([]);
  let assignmentHistoryLoading = $state(false);
  let assignmentHistoryHasMore = $state(false);
  let assignmentHistoryCursor = $state<QueryDocumentSnapshot<DocumentData> | null>(null);
  const ASSIGNMENT_HISTORY_PAGE_SIZE = 50;
  // V5.32: manager audit centre reads immutable per-lead correction history.
  type DataCorrectionAudit = { id:string; leadId:string; leadNo:string; leadName:string; reason:string; changedFields:string[]; before:Record<string,unknown>; after:Record<string,unknown>; changedBy:string; changedByName:string; changedAt:unknown };
  let correctionAuditRows = $state<DataCorrectionAudit[]>([]);
  let correctionAuditLoading = $state(false);
  let correctionAuditLoaded = $state(false);
  let correctionAuditError = $state('');
  let correctionAuditFrom = $state('');
  let correctionAuditTo = $state('');
  let correctionAuditManager = $state('all');
  let correctionAuditField = $state('all');
  const filteredCorrectionAudit = $derived(correctionAuditRows.filter(row => {
    const stamp = timestampValue(row.changedAt);
    const day = stamp ? new Date(stamp * 1000).toISOString().slice(0,10) : '';
    const managerMatch = correctionAuditManager === 'all' || row.changedBy === correctionAuditManager;
    const fieldMatch = correctionAuditField === 'all' || row.changedFields.includes(correctionAuditField);
    const fromMatch = !correctionAuditFrom || (day && day >= correctionAuditFrom);
    const toMatch = !correctionAuditTo || (day && day <= correctionAuditTo);
    return managerMatch && fieldMatch && fromMatch && toMatch;
  }));
  type DailyCall = { id:string; leadId:string; leadNo:string; leadName:string; mobile:string; assignedTo:string; outcome:string; notes:string; createdBy:string; createdByName:string; createdAt:unknown; nextFollowUpDate:string; completedFollowUpDate:string };
  type DailySale = { id:string; leadNo:string; leadName:string; assignedTo:string; assignedToUid:string; invoiceNo:string; total:number; createdAt:unknown; dispatched:boolean };
  let dailyReportDate = $state(today());
  let reportWorkspaceTab = $state<'verified'|'performance'|'data_quality'>('verified');
  let dailyCalls = $state<DailyCall[]>([]);
  let dailySales = $state<DailySale[]>([]);
  let dailyReportLoading = $state(false);
  let crmPerformanceLoaded = $state(false);
  let crmPerformanceError = $state('');
  type DailyTarget = { calls:number; positive:number; followUps:number; onlineOrders:number };
  const DEFAULT_DAILY_TARGETS: DailyTarget = { calls:40, positive:10, followUps:5, onlineOrders:2 };
  let dailyTargets = $state<Record<string, DailyTarget>>({});
  let targetEditUid = $state('');
  type DuplicateReviewAudit = { signature:string; decision:string; reason:string; reviewedAt:unknown; reviewedBy:string; reviewedByName:string; leadIds:Set<string> };
  let duplicateReviewAudit = $state<DuplicateReviewAudit[]>([]);
  let duplicateReviewAuditLoading = $state(false);
  let duplicateReviewAuditLoaded = $state(false);
  let duplicateReviewAuditError = $state('');
  let duplicateReviewAuditScope = $state(0);
  let targetDraft = $state<DailyTarget>({...DEFAULT_DAILY_TARGETS});
  let savingDailyTarget = $state(false);

  function leadAgeDays(l: Lead): number {
    const base = timestampValue(l.lastContactAt) || timestampValue(l.createdAt);
    if (!base) return 0;
    return Math.max(0, Math.floor((Date.now() - base * 1000) / 86400000));
  }
  const staleOpenLeads = $derived(leads.filter(l => !['converted','lost'].includes(l.stage) && leadAgeDays(l) >= 7));
  const recoveryCandidates = $derived.by(() => {
    const cutoff = Date.now() / 1000 - 30 * 86400;
    return leads.map(l => {
      const overdue = !['converted','lost'].includes(l.stage) && Boolean(l.followUpDate) && l.followUpDate < today();
      const stale = !['converted','lost'].includes(l.stage) && leadAgeDays(l) >= 7;
      const recentlyLost = l.stage === 'lost' && timestampValue(l.lostAt) >= cutoff;
      if (!overdue && !stale && !recentlyLost) return null;
      const reason = recentlyLost ? 'Recently lost' : overdue ? 'Overdue callback' : 'No contact for 7+ days';
      const score = (overdue ? 4 : 0) + (recentlyLost ? 2 : 0) + (l.priority === 'high' ? 3 : l.priority === 'normal' ? 1 : 0) + Math.min(leadAgeDays(l),30)/30;
      return { lead:l, reason, score };
    }).filter((x): x is {lead:Lead;reason:string;score:number} => Boolean(x)).sort((a,b)=>b.score-a.score).slice(0,100);
  });
  // Duplicate review groups exact normalized identity signals. Email is a strong
  // candidate signal; name + PIN is weaker and must always be manually verified.
  // A lead may appear in more than one group when it matches multiple signals.
  const duplicateGroups = $derived.by(() => {
    const buckets = new Map<string, { signal:string; matchType:'mobile'|'email'|'name_pin'; leads:Lead[] }>();
    const add = (key:string, signal:string, matchType:'mobile'|'email'|'name_pin', lead:Lead) => {
      const bucket = buckets.get(key) ?? { signal, matchType, leads:[] };
      if (!bucket.leads.some(item => item.id === lead.id)) bucket.leads.push(lead);
      buckets.set(key, bucket);
    };
    for (const lead of leads) {
      const numbers = new Set([normalizeIndianMobile(lead.mobile), normalizeIndianMobile(lead.alternateMobile || '')].filter(n => n.length === 10));
      for (const number of numbers) add(`mobile:${number}`, number, 'mobile', lead);
      const email = String(lead.email || '').trim().toLowerCase();
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) add(`email:${email}`, email, 'email', lead);
      const normalizedName = String(lead.name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
      const pin = String(lead.pincode || '').replace(/\D/g, '');
      if (normalizedName.length >= 4 && /^\d{6}$/.test(pin)) add(`name_pin:${normalizedName}|${pin}`, `${lead.name.trim()} · PIN ${pin}`, 'name_pin', lead);
    }
    const rank = { mobile:3, email:2, name_pin:1 };
    return [...buckets.entries()]
      .filter(([, group]) => group.leads.length > 1)
      .map(([key, group]) => ({ key, signal:group.signal, matchType:group.matchType, leads:group.leads.sort((a,b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))) }))
      .sort((a,b) => rank[b.matchType]-rank[a.matchType] || b.leads.length-a.leads.length)
      .slice(0, 150);
  });
  async function loadDuplicateReviewAudit() {
    if (!db || !isManagerView || duplicateReviewAuditLoading) return;
    duplicateReviewAuditLoading = true;
    duplicateReviewAuditError = '';
    try {
      const candidateLeadMap = new Map<string, Lead>();
      for (const group of duplicateGroups) for (const lead of group.leads) candidateLeadMap.set(lead.id, lead);
      const targets = [...candidateLeadMap.values()].slice(0, 200);
      const chunks: DuplicateReviewAudit[][] = [];
      for (let offset = 0; offset < targets.length; offset += 5) {
        const chunk = targets.slice(offset, offset + 5);
        const results = await Promise.all(chunk.map(async lead => {
          const snap = await getDocs(query(collection(db!, 'leads', lead.id, 'internalNotes'), orderBy('createdAt', 'desc'), limit(20)));
          return snap.docs.flatMap(d => {
            const x = d.data();
            const body = String(x.text ?? '');
            if (!body.startsWith('[CRM DUPLICATE REVIEW]')) return [];
            const decision = body.match(/^Decision: (.+)$/m)?.[1] ?? 'Decision not specified';
            const signal = body.match(/^Matched signal \((.+?)\): (.+)$/m);
            const records = body.match(/^Records reviewed: (.+)$/m)?.[1] ?? '';
            const reason = body.match(/^Reason: ([\s\S]*)$/m)?.[1] ?? '';
            if (!signal || !records) return [];
            const signature = `${signal[1]}|${signal[2]}|${records}|${decision}|${reason}`;
            return [{ signature, decision, reason, reviewedAt:x.createdAt, reviewedBy:String(x.createdBy ?? ''), reviewedByName:String(x.createdByName ?? 'Unknown'), leadIds:new Set([lead.id]) } as DuplicateReviewAudit];
          });
        }));
        chunks.push(...results);
      }
      const merged = new Map<string, DuplicateReviewAudit>();
      for (const rows of chunks) for (const row of rows) {
        const existing = merged.get(row.signature);
        if (existing) {
          existing.leadIds.add([...row.leadIds][0]);
          if (timestampValue(row.reviewedAt) > timestampValue(existing.reviewedAt)) {
            existing.decision = row.decision; existing.reason = row.reason; existing.reviewedAt = row.reviewedAt; existing.reviewedBy = row.reviewedBy; existing.reviewedByName = row.reviewedByName;
          }
        } else merged.set(row.signature, row);
      }
      duplicateReviewAudit = [...merged.values()].sort((a,b)=>timestampValue(b.reviewedAt)-timestampValue(a.reviewedAt));
      duplicateReviewAuditScope = targets.length;
      duplicateReviewAuditLoaded = true;
    } catch (e) {
      duplicateReviewAuditError = firebaseErrorMessage(e, 'Could not load duplicate review decisions. Check manager permissions and Firestore connectivity.');
    } finally { duplicateReviewAuditLoading = false; }
  }

  function duplicateGroupAuditStatus(group: DuplicateGroup) {
    const records = group.leads.map(l => `${l.leadNo} (${l.name})`).join('; ');
    const prefix = `${group.matchType}|${group.signal}|${records}|`;
    const matches = duplicateReviewAudit.filter(row => row.signature.startsWith(prefix)).sort((a,b)=>timestampValue(b.reviewedAt)-timestampValue(a.reviewedAt));
    const latest = matches[0];
    const covered = latest ? group.leads.filter(l => latest.leadIds.has(l.id)).length : 0;
    return { latest, covered, complete:covered === group.leads.length };
  }

  function exportDuplicateReviewCsv() {
    const rows = [['Match type','Matched signal','Lead No','Name','Stage','Assigned to','Created at','Primary mobile','Alternate mobile','Email','PIN'], ...duplicateGroups.flatMap(group => group.leads.map(lead => [group.matchType,group.signal,lead.leadNo,lead.name,stageName(lead.stage),lead.assignedTo,formatTimestamp(lead.createdAt),lead.mobile,lead.alternateMobile,lead.email,lead.pincode]))];
    const csv = rows.map(row => row.map(value => `\"${String(value ?? '').replace(/\"/g,'\"\"')}\"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8;'}));
    const a = document.createElement('a'); a.href=url; a.download=`wellwith-crm-duplicate-review-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  type DataQualityIssue = { lead:Lead; issue:string; severity:'High'|'Medium' };
  const dataQualityIssues = $derived.by(() => {
    const rows:DataQualityIssue[] = [];
    for (const lead of leads) {
      const add=(issue:string,severity:'High'|'Medium'='Medium')=>rows.push({lead,issue,severity});
      const mobileDigits=normalizeIndianMobile(lead.mobile||'');
      if (!lead.name?.trim()) add('Missing customer name','High');
      if (mobileDigits.length!==10) add(mobileDigits.length===0?'Missing mobile number':'Mobile number is not 10 digits','High');
      const alternateDigits=normalizeIndianMobile(lead.alternateMobile||'');
      if (lead.alternateMobile?.trim() && alternateDigits.length!==10) add('Alternate mobile number is not 10 digits');
      if (alternateDigits.length===10 && alternateDigits===mobileDigits) add('Primary and alternate mobile numbers are identical','High');
      if (!String(lead.source||'').trim()) add('Missing lead source');
      if (!lead.assignedToUid) add('Lead is unassigned');
      if (!['converted','lost'].includes(lead.stage) && !lead.followUpDate) add('No follow-up date set','High');
      if (lead.stage==='lost' && !lead.lostReason?.trim()) add('Lost reason not recorded');
      if (lead.customerType==='b2b' && (!lead.address?.trim() || !lead.city?.trim() || !/^\d{6}$/.test(String(lead.pincode||'')))) add('Incomplete B2B address / PIN code','High');
      if (lead.pincode && !/^\d{6}$/.test(String(lead.pincode).trim())) add('PIN code must contain 6 digits');
    }
    const severityRank=(s:'High'|'Medium')=>s==='High'?0:1;
    return rows.sort((a,b)=>severityRank(a.severity)-severityRank(b.severity) || String(a.lead.name).localeCompare(String(b.lead.name))).slice(0,300);
  });
  const dataQualityLeadCount = $derived(new Set(dataQualityIssues.map(x=>x.lead.id)).size);
  const dataQualityHighCount = $derived(dataQualityIssues.filter(x=>x.severity==='High').length);
  function exportDataQualityCsv() {
    const rows=[['Lead No','Name','Mobile','Stage','Issue','Severity','Assigned to','Customer type'],...dataQualityIssues.map(x=>[x.lead.leadNo,x.lead.name,x.lead.mobile,stageName(x.lead.stage),x.issue,x.severity,x.lead.assignedTo,x.lead.customerType])];
    const csv=rows.map(row=>row.map(v=>`\"${String(v??'').replace(/\"/g,'\"\"')}\"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-data-quality-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  function exportRecoveryQueueCsv() {
    const rows=[['Lead No','Name','Mobile','Stage','Recovery reason','Lost reason','Assigned to','Last contact age days','Follow-up date','Priority','Lead value'],...recoveryCandidates.map(({lead,reason})=>[lead.leadNo,lead.name,lead.mobile,stageName(lead.stage),reason,lead.lostReason,lead.assignedTo,leadAgeDays(lead),lead.followUpDate,lead.priority,lead.estimatedValue])];
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-recovery-queue-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  const queueBaseMatches = $derived(leads.filter(l => {
    const q = search.trim().toLowerCase();
    const match = !q || `${l.leadNo} ${l.name} ${l.mobile} ${l.email} ${l.interest} ${l.source}`.toLowerCase().includes(q);
    const age = leadAgeDays(l);
    const ageMatch = ageFilter === 'all' || (ageFilter === '0-2' && age <= 2) || (ageFilter === '3-7' && age >= 3 && age <= 7) || (ageFilter === '8-14' && age >= 8 && age <= 14) || (ageFilter === '15+' && age >= 15);
    const managerCanReviewClosed = ['super_admin','owner','manager','marketing'].includes(userRole);
    const activeForTelecaller = managerCanReviewClosed || !['converted','lost'].includes(l.stage);
    return activeForTelecaller && match && ageMatch && (stageFilter === 'all' || l.stage === stageFilter) && (sourceFilter === 'all' || l.source === sourceFilter);
  }));
  const outcomeMatches = (l:Lead,value:string) => value==='all' || (value==='none' ? !l.lastCallOutcome : l.lastCallOutcome===value);
  const queueOutcomeCounts = $derived(Object.fromEntries(queueOutcomeOptions.map(o=>[o.value,queueBaseMatches.filter(l=>outcomeMatches(l,o.value)).length])));
  const filtered = $derived(queueBaseMatches.filter(l=>outcomeMatches(l,lastOutcomeFilter)));
  const openLeads = $derived(leads.filter(l => !['converted','lost'].includes(l.stage)));
  const smartCallingQueue=$derived(prioritizedCallQueue((crmWorkspaceTab==='call_now'?indexedRows:leads).filter(l=>[l.name,l.mobile,l.leadNo,l.interest].some(x=>x.toLowerCase().includes(callQueueSearch.trim().toLowerCase()))),callQueueNow));
  const currentCallQueuePage=$derived(Math.max(1,Math.min(callQueuePage,Math.ceil(smartCallingQueue.length/25)||1)));
  const dueToday = $derived(leads.filter(l => l.stage !== 'converted' && l.stage !== 'lost' && l.followUpDate === today()));
  const pipelineValue = $derived(openLeads.reduce((n,l) => n + l.estimatedValue, 0));
  const totalEstimatedValue = $derived(leads.reduce((n,l) => n + l.estimatedValue, 0));
  const conversionCount = $derived(leads.filter(l => l.stage === 'converted').length);
  const overdueLeads = $derived(leads.filter(l => l.followUpDate && l.followUpDate < today() && !['converted','lost'].includes(l.stage)));
  const uncontactedLeads = $derived(leads.filter(l => l.stage === 'new'));
  const upcomingLeads = $derived(leads.filter(l => l.followUpDate > today() && !['converted','lost'].includes(l.stage)));
  const unscheduledFollowUps = $derived(leads.filter(l => !l.followUpDate && !['converted','lost'].includes(l.stage)));
  const followUpQueue = $derived.by(() => {
    const open = leads.filter(l => !['converted','lost'].includes(l.stage));
    const matching = open.filter(l => followUpQueueFilter === 'all'
      || (followUpQueueFilter === 'overdue' && Boolean(l.followUpDate) && l.followUpDate < today())
      || (followUpQueueFilter === 'today' && l.followUpDate === today())
      || (followUpQueueFilter === 'upcoming' && l.followUpDate > today())
      || (followUpQueueFilter === 'unscheduled' && !l.followUpDate));
    return matching.sort((a,b) => {
      const overdueA = a.followUpDate && a.followUpDate < today() ? 1 : 0;
      const overdueB = b.followUpDate && b.followUpDate < today() ? 1 : 0;
      const priority = (b.priority === 'high' ? 2 : b.priority === 'normal' ? 1 : 0) - (a.priority === 'high' ? 2 : a.priority === 'normal' ? 1 : 0);
      return overdueB - overdueA || priority || (a.followUpDate || '9999-99-99').localeCompare(b.followUpDate || '9999-99-99') || leadAgeDays(b)-leadAgeDays(a);
    });
  });
  // Manager escalation is a read-only queue derived from existing lead fields:
  // 3+ calendar days overdue OR 7+ days since last contact/creation.
  function daysOverdue(l: Lead): number {
    if (!l.followUpDate || l.followUpDate >= today()) return 0;
    const due = Date.parse(`${l.followUpDate}T00:00:00`);
    const now = Date.parse(`${today()}T00:00:00`);
    return Number.isFinite(due) && Number.isFinite(now) ? Math.max(0, Math.floor((now-due)/86400000)) : 0;
  }
  const escalationLeads = $derived(leads.filter(l => !['converted','lost'].includes(l.stage) && (daysOverdue(l) >= 3 || leadAgeDays(l) >= 7)).sort((a,b) => {
    const score = (l: Lead) => Math.max(daysOverdue(l)/3, leadAgeDays(l)/7) + (l.priority==='high'?2:l.priority==='normal'?1:0);
    return score(b)-score(a);
  }));
  // Keep Save & next on the same queue as the visible calling desk.
  const whatsappCallbacks = $derived(leads.filter(l =>
    l.assignedToUid === uid && l.source === 'WhatsApp' && !['converted','lost'].includes(l.stage) &&
    (l.followUpDate ? l.followUpDate <= today() : l.stage === 'new')));
  let callbacksOnly = $state(false);
  let callbackSearch = $state('');
  const inCallbackQueue = $derived(crmWorkspaceTab === 'telecaller' && callbacksOnly);
  const callingList = $derived(inCallbackQueue
    ? whatsappCallbacks.filter(l => [l.leadNo,l.name,l.mobile].some(value =>
        value.toLowerCase().includes(callbackSearch.trim().toLowerCase())))
    : filtered);
  const workbenchLeads = $derived(callingList.filter(l => inCallbackQueue || (workbenchFilter === 'all' || (workbenchFilter === 'today' && l.followUpDate === today()) || (workbenchFilter === 'overdue' && l.followUpDate && l.followUpDate < today() && !['converted','lost'].includes(l.stage)) || (workbenchFilter === 'upcoming' && l.followUpDate > today() && !['converted','lost'].includes(l.stage)) || (workbenchFilter === 'uncontacted' && l.stage === 'new')) && (managerQuickFilter === 'all' || (managerQuickFilter === 'open_pipeline' && !['converted','lost'].includes(l.stage)) || (managerQuickFilter === 'new_today' && timestampDateKey(l.createdAt) === today()) || (managerQuickFilter === 'converted_today' && l.stage === 'converted' && timestampDateKey(l.convertedAt) === today()) || (managerQuickFilter === 'unassigned' && !l.assignedToUid && !['converted','lost'].includes(l.stage)))).sort((a,b) => {
    const overdueA = a.followUpDate && a.followUpDate < today() && !['converted','lost'].includes(a.stage) ? 1 : 0;
    const overdueB = b.followUpDate && b.followUpDate < today() && !['converted','lost'].includes(b.stage) ? 1 : 0;
    const priorityOrder = (a.priority==='high'?0:a.priority==='normal'?1:2) - (b.priority==='high'?0:b.priority==='normal'?1:2);
    const dateOrder = (a.followUpDate || '9999-99-99').localeCompare(b.followUpDate || '9999-99-99');
    const createdOrder = timestampValue(b.createdAt) - timestampValue(a.createdAt);
    if (leadSort === 'newest') return createdOrder;
    if (leadSort === 'oldest') return -createdOrder;
    if (leadSort === 'name') return a.name.localeCompare(b.name, 'en', {sensitivity:'base'});
    if (leadSort === 'value') return b.estimatedValue - a.estimatedValue || createdOrder;
    if (leadSort === 'followup') return dateOrder || priorityOrder;
    return overdueB - overdueA || priorityOrder || dateOrder || leadAgeDays(b)-leadAgeDays(a);
  }));
  // Only displayed records are paginated. Bulk operations intentionally retain all filtered leads and existing selection limits.
  let leadPage=$state(1);const leadPageSize=12;
  const currentLeadPage=$derived(Math.min(leadPage,Math.max(1,Math.ceil(workbenchLeads.length/leadPageSize))));
  const visibleLeadPage=$derived(workbenchLeads.slice((currentLeadPage-1)*leadPageSize,currentLeadPage*leadPageSize));
  // Current visible page only. Exact server evidence, no per-row provider calls
  // or new client Firestore reads. A panel consumes one of the 25 slots.
  let verifiedStatuses=$state<Record<string,CrmStatus>>({}),statusChecking=$state(false),statusRefresh=$state(0);
  let statusEpoch=0,statusKey='';
  const statusAllowed=$derived(['owner','super_admin','manager','marketing','telecaller'].includes(userRole));
  async function fetchVisibleStatuses(ids:string[],actor:string,role:string,stamp:number){
   if(!functions||!actor||auth?.currentUser?.uid!==actor||!ids.length)return;
   try{const r=await httpsCallable<{action:'leadStatuses';leadIds:string[]},{rows:unknown[]}>(functions,'readCrmReporting')({action:'leadStatuses',leadIds:ids});
    if(stamp!==statusEpoch||uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor)return;
    const rows=r.data?.rows;if(!Array.isArray(rows)||rows.length>ids.length)throw Error('Unverified status batch');
    const map:Record<string,CrmStatus>={};for(const raw of rows){const x=raw as {id?:string;status?:unknown};if(!x||typeof x.id!=='string'||!ids.includes(x.id)||!isCrmStatus(x.status)||Object.hasOwn(map,x.id))throw Error('Unverified status row');map[x.id]=x.status;}
    verifiedStatuses=map;
   }catch{if(stamp===statusEpoch)verifiedStatuses={};}finally{if(stamp===statusEpoch)statusChecking=false;}
  }
  $effect(()=>{
   const page=crmWorkspaceTab==='call_now'?smartCallingQueue.slice((currentCallQueuePage-1)*25,currentCallQueuePage*25).map(x=>x.lead):['leads','telecaller','followups'].includes(crmWorkspaceTab)?visibleLeadPage:[];
   const targets=[...(callLead?[callLead]:[]),...page].filter((l,i,a)=>l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')&&a.findIndex(x=>x.id===l.id)===i).slice(0,25);
   const actor=uid,role=userRole,allowed=statusAllowed&&authorized&&!loading&&actor===auth?.currentUser?.uid&&(crmWorkspaceTab!=='call_now'||indexedVerified);
   const key=JSON.stringify([actor,role,allowed,statusRefresh,targets.map(l=>[l.id,l.stage,l.callCount,l.lastCallOutcome,l.assignedToUid])]);
   if(key===statusKey)return;statusKey=key;const stamp=++statusEpoch;
   untrack(()=>{verifiedStatuses={};statusChecking=allowed&&targets.length>0;if(statusChecking)void fetchVisibleStatuses(targets.map(l=>l.id),actor,role,stamp);});
  });

  $effect(()=>{void search;void stageFilter;void lastOutcomeFilter;void sourceFilter;void ageFilter;void leadSort;void workbenchFilter;void managerQuickFilter;void crmWorkspaceTab;void callbacksOnly;void callbackSearch;leadPage=1;});
  const selectedVisibleLeadIds = $derived(workbenchLeads.filter(l => selectedLeadIds.includes(l.id)).map(l => l.id));
  const allVisibleSelected = $derived(workbenchLeads.length > 0 && selectedVisibleLeadIds.length === workbenchLeads.length);

  async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= items.length) return;
        results[index] = await mapper(items[index]);
      }
    }));
    return results;
  }

  function timestampValue(value: unknown): number {
    if (value && typeof value === 'object' && 'seconds' in value) return Number((value as { seconds?: unknown }).seconds ?? 0);
    if (value instanceof Date) return value.getTime() / 1000;
    return 0;
  }
  function timestampDateKey(value: unknown): string {
    const seconds=timestampValue(value);
    if (!seconds) return '';
    const d=new Date(seconds*1000);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  }

  function mapLead(id: string, d: DocumentData): Lead {
    const stages: Stage[] = ['new','contacted','follow_up','converted','lost'];
    const validSources = sources;
    return {
      id, leadNo: String(d.leadNo ?? id.slice(0,8).toUpperCase()), name: String(d.name ?? ''),
      mobile: String(d.mobile ?? ''), alternateMobile: String(d.alternateMobile ?? ''), email: String(d.email ?? ''),
      address: String(d.address ?? ''), city: String(d.city ?? ''), state: String(d.state ?? ''), pincode: String(d.pincode ?? ''), postOffice: String(d.postOffice ?? ''),
      customerType: d.customerType === 'b2b' || d.customerType === 'online' ? d.customerType : 'retail',
      interest: String(d.interest ?? ''), source: validSources.includes(d.source) ? d.source : 'Other',
      stage: stages.includes(d.stage) ? d.stage : 'new',
      priority: d.priority === 'high' || d.priority === 'low' ? d.priority : 'normal',
      assignedTo: String(d.assignedTo ?? ''), assignedToUid: String(d.assignedToUid ?? ''), followUpDate: String(d.followUpDate ?? ''), nextFollowUpAtMs:typeof d.nextFollowUpAtMs==='number'?d.nextFollowUpAtMs:timestampMs(d.nextFollowUpAt), followUpPrecision:d.followUpPrecision==='minute'||d.followUpPrecision==='date'?d.followUpPrecision:null,
      estimatedValue: Math.max(0, Number(d.estimatedValue ?? 0)), notes: String(d.notes ?? ''),
      customerId: String(d.customerId ?? ''), lostReason: String(d.lostReason ?? ''), convertedAt:d.convertedAt, convertedBy:String(d.convertedBy ?? ''), latestInvoiceNo:String(d.latestInvoiceNo ?? ''), convertedInvoiceNos:Array.isArray(d.convertedInvoiceNos) ? d.convertedInvoiceNos.map(String) : [], lostAt:d.lostAt, lostBy:String(d.lostBy ?? ''), callCount: Math.max(0, Number(d.callCount ?? 0)), lastCallOutcome: String(d.lastCallOutcome ?? ''), lastContactAt: d.lastContactAt, campaignId:String(d.campaignId ?? ''), campaignCode:String(d.campaignCode ?? ''), campaignName:String(d.campaignName ?? ''), utmSource:String(d.utmSource ?? ''), utmMedium:String(d.utmMedium ?? ''), utmCampaign:String(d.utmCampaign ?? ''), utmContent:String(d.utmContent ?? ''), utmTerm:String(d.utmTerm ?? ''), createdAt: typeof d.createdAtMs==='number'?{seconds:Math.floor(d.createdAtMs/1000)}:d.createdAt, updatedAt: d.updatedAt
    };
  }

  async function load(forceQueue=true) {
    if (!db || !auth?.currentUser) { revokeCallingQueue(); authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account to access CRM.'; return; }
    const actor=auth.currentUser.uid,profileStamp=++queueProfileEpoch;
    const currentProfile=()=>linkedCrmMounted&&profileStamp===queueProfileEpoch&&auth?.currentUser?.uid===actor;
    loading = true; error = '';
    try {
      const profile = await getDocFromServer(doc(db,'users',actor));
      if(!currentProfile())return;
      if (!profile.exists() || profile.metadata?.fromCache || profile.metadata?.hasPendingWrites || profile.data().status !== 'active' || !canAccessModule(profile.data().role,'crm')) throw new Error('Your assigned role does not have access to CRM & Leads.');
      const role = String(profile.data().role ?? '');
      if(customerOptionsScope&&customerOptionsScope!==actor+'|'+role)resetCustomerOptions();
      if(uid!==actor||userRole!==role){indexedStamp++;clearIndexedDisplay();}
      crmCallingQueueMemo.observeIdentity(actor);
      const lease=crmCallingQueueMemo.authorize({uid:actor,role,day:indiaDay(Date.now())});
      if(!lease)throw Error('Your CRM profile could not be verified.');
      authorized = true; uid = actor; userRole = role; userName = String(profile.data().displayName ?? auth.currentUser.email ?? (role === 'telecaller' ? 'Team member' : uid));
      const isTelecaller = role === 'telecaller';
      if(crmWorkspaceTab==='call_now'){loading=false;await refreshIndexedQueue(lease,!forceQueue);return;}
      if (isTelecaller || role==='cashier') {
        const targetDoc = await getDoc(doc(db,'crmDailyTargets',uid));
        if(!currentProfile())return;
        dailyTargets = targetDoc.exists() ? {[uid]: { calls:Number(targetDoc.data().calls ?? 40), positive:Number(targetDoc.data().positive ?? 10), followUps:Number(targetDoc.data().followUps ?? 5), onlineOrders:Number(targetDoc.data().onlineOrders ?? 2) }} : {};
      } else {
        const targetSnap = await getDocs(collection(db,'crmDailyTargets'));
        if(!currentProfile())return;
        dailyTargets = Object.fromEntries(targetSnap.docs.map(d=>[d.id,{calls:Number(d.data().calls ?? 40),positive:Number(d.data().positive ?? 10),followUps:Number(d.data().followUps ?? 5),onlineOrders:Number(d.data().onlineOrders ?? 2)}]));
      }
      const leadQuery = isTelecaller
        ? query(collection(db,'leads'), where('assignedToUid','==',uid))
        : query(collection(db,'leads'));
      const leadSnap = await getDocs(leadQuery);
        if(!currentProfile())return;
      legacyMetadataVersions.clear();
      // Capture the server snapshot before opening the form, keeping only
      // digest promises in memory. Cashier versionless edits remain disabled.
      if(role!=='cashier'&&!leadSnap.metadata.fromCache&&auth.currentUser?.uid===uid){
        for(const d of leadSnap.docs){
          const raw=d.data();
          if(String(raw.leadNo??'').startsWith('PS-'))continue;
          const snapshot=legacyLeadMetadataSnapshot(raw);
          if(snapshot!==null)legacyMetadataVersions.set(d.id,legacyMetadataDigest(snapshot));
        }
      }
      allLeadsLoaded=true;
      leads = leadSnap.docs.filter(d => !String(d.data().leadNo ?? '').startsWith('PS-')).map(d => mapLead(d.id,d.data())).sort((a,b) => timestampValue(b.createdAt) - timestampValue(a.createdAt) || b.leadNo.localeCompare(a.leadNo));
      if (role==='cashier') {
        const assignmentSnap=await getDoc(doc(db,'businessSettings','crmAssignment'));
        if(!currentProfile())return;
        readDefaultAssignment(assignmentSnap);assignableStaff=[];campaignOptions=[];
        // Customer links are fetched only for an explicit edit or export.
      } else if (!isTelecaller) {
        const [assignmentSnap, staffSnap] = await Promise.all([
          getDoc(doc(db, 'businessSettings', 'crmAssignment')),
          getDocs(query(collection(db, 'users'), where('role', '==', 'telecaller'), where('status', '==', 'active'), limit(250)))
        ]);
        if(!currentProfile())return;
        readDefaultAssignment(assignmentSnap);
        if(defaultAssignmentPending&&(defaultAssignmentPending.uid!==uid||defaultAssignmentPending.expectedVersion!==defaultAssignmentVersion))defaultAssignmentPending=null;
        assignableStaff = staffSnap.docs.map(d => ({uid:d.id,name:String(d.data().displayName || d.data().name || d.data().email || 'Telecaller'),email:String(d.data().email || '')})).sort((a,b)=>a.name.localeCompare(b.name));
        const campaignSnap = await getDocs(collection(db,'marketingCampaigns'));
        if(!currentProfile())return;
        campaignOptions = campaignSnap.docs.map(d=>({id:d.id,campaignCode:String(d.data().campaignCode ?? d.id.slice(0,8).toUpperCase()),name:String(d.data().name ?? ''),platform:String(d.data().platform ?? 'Other'),status:String(d.data().status ?? 'draft')})).sort((a,b)=>a.name.localeCompare(b.name));
        // Customer linking/export uses the existing directory only on demand.
      } else { customers = []; campaignOptions = []; defaultLeadAssignmentEnabled = false; defaultLeadAssignmentUid = ''; defaultLeadAssignmentName = ''; }
      // CRM workspace loading intentionally stops at core lead data. Attributed
      // sales, dispatch lookups and activity history are expensive N+1 reads and
      // are now fetched only when a user explicitly opens performance reporting.
      billedByLead = {};
      dailySales = [];
      dailyCalls = [];
      crmPerformanceLoaded = false;
      crmPerformanceError = '';
    } catch (e) { if(currentProfile()){resetCustomerOptions();revokeCallingQueue();authorized = false; error = e instanceof Error ? e.message : 'Unable to load CRM leads.';} }
    finally { if(currentProfile())loading = false; }
  }

  async function requestIndexed(tier:QueueTier,cursor?:unknown){if(!functions)throw Error('CRM queue unavailable');const r=await httpsCallable<{tier:QueueTier;cursor?:unknown},IndexedQueuePage>(functions,'readCrmCallingQueuePage')({tier,...(cursor?{cursor}:{})});if(!r.data||!Array.isArray(r.data.rows)||typeof r.data.complete!=='boolean')throw Error('Queue verification unavailable');return r.data;}
  function mergeIndexed(data:IndexedQueuePage){const by=new Map(indexedRows.map(l=>[l.id,l]));for(const raw of data.rows){if(typeof raw.id==='string')by.set(raw.id,mapLead(raw.id,raw));}indexedRows=[...by.values()];indexedTotal=data.totalLeadRecords;indexedConverted=data.convertedLeadStatusRecords;}
  /** Initial tier pages are fresh server responses. Only the allowlisted
   * display projection is memoized; cursors never survive a passive reopen. */
  async function refreshIndexedQueue(lease:QueueLease,allowDisplayCache:boolean){
    allLeadsLoaded=false;const actor=uid,role=userRole,stamp=++indexedStamp;
    clearIndexedDisplay();callQueuePage=1;
    const current=()=>linkedCrmMounted&&authorized&&uid===actor&&userRole===role&&auth?.currentUser?.uid===actor&&stamp===indexedStamp&&crmWorkspaceTab==='call_now'&&crmCallingQueueMemo.current(lease);
    if(allowDisplayCache){const cached=crmCallingQueueMemo.get(lease);if(cached&&current()){indexedRows=cached.rows.map(row=>mapLead(row.id,row));indexedTotal=cached.total;indexedConverted=cached.converted;indexedCachedAt=cached.verifiedAt;indexedCacheExpiresAt=cached.expiresAt;return;}}
    indexedLoading=true;
    try{
      const pages=await crmCallingQueueMemo.shared(lease,()=>Promise.all(queueTiers.map(tier=>requestIndexed(tier))));
      if(!current())return;
      for(const [i,page] of pages.entries()){mergeIndexed(page);indexedCursors={...indexedCursors,[queueTiers[i]]:page.nextCursor};indexedComplete={...indexedComplete,[queueTiers[i]]:page.complete};}
      indexedVerified=true;
      // Persist neither response/cursor nor full mapped lead. The pure memo
      // copies only allowlisted display fields; first pages max 3×25.
      const by=new Map<string,DocumentData>();for(const page of pages)for(const raw of page.rows)if(typeof raw.id==='string')by.set(raw.id,raw);
      crmCallingQueueMemo.put(lease,[...by.values()],indexedTotal,indexedConverted);
    }catch(e){if(current()){
      const code=String((e as {code?:string})?.code??'');
      if(/(?:not-found|unimplemented)$/.test(code)&&db){try{
        const collectionRef=collection(db,'leads'),fallback=role==='telecaller'?query(collectionRef,where('assignedToUid','==',actor),limit(200)):query(collectionRef,limit(200));
        const raw=await getDocsFromServer(fallback);if(!current())return;
        if(raw.metadata?.fromCache||raw.metadata?.hasPendingWrites)throw Error('Server read unavailable');indexedRows=raw.docs.filter(d=>!String(d.data().leadNo??'').startsWith('PS-')).map(d=>mapLead(d.id,d.data()));
        indexedTotal=indexedRows.length;indexedConverted=indexedRows.filter(l=>l.stage==='converted').length;indexedComplete={overdue:true,today:true,new:true};indexedCompatibility=true;indexedVerified=true;error='';
        // Compatibility queue is never cached: preserve the bounded legacy
        // fallback semantics without retaining raw Firestore document fields.
      }catch{if(current()){revokeCallingQueue();error='Calling queue could not be verified. Use All Leads.';}}}
      else{revokeCallingQueue();error='Calling queue could not be verified. Refresh; All Leads remains available.';}
    }}finally{if(stamp===indexedStamp)indexedLoading=false;}
  }
  async function loadMoreCallingQueue(tier?:QueueTier){const target=tier??queueTiers.find(k=>!indexedComplete[k]);if(!target||!indexedVerified||indexedLoading||!indexedCursors[target])return false;const actor=uid,role=userRole,stamp=indexedStamp;indexedLoading=true;try{const response=await requestIndexed(target,indexedCursors[target]);if(uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor||stamp!==indexedStamp||crmWorkspaceTab!=='call_now')return false;mergeIndexed(response);indexedCursors={...indexedCursors,[target]:response.nextCursor};indexedComplete={...indexedComplete,[target]:response.complete};return true;}catch{if(stamp===indexedStamp){revokeCallingQueue();error='Calling queue changed or its cursor expired. Refresh before continuing.';}return false;}finally{if(stamp===indexedStamp)indexedLoading=false;}}
  async function chooseCrmTab(tab:typeof crmWorkspaceTab){if(tab===crmWorkspaceTab)return;crmWorkspaceTab=tab;if(tab==='call_now')await load(false);else{indexedStamp++;clearIndexedDisplay();if(!allLeadsLoaded)await load(false);}}
  async function ensureFreshCallingQueue(){
    if(crmWorkspaceTab!=='call_now'){if(!callingSession)return false;crmWorkspaceTab='call_now';}
    if(!authorized||!uid||auth?.currentUser?.uid!==uid||typeof navigator!=='undefined'&&!navigator.onLine)return false;
    if(indexedVerified&&!indexedLoading)return true;
    const actor=uid,role=userRole;
    await load(true);
    return linkedCrmMounted&&authorized&&uid===actor&&userRole===role&&auth?.currentUser?.uid===actor&&crmWorkspaceTab==='call_now'&&indexedVerified&&!indexedLoading;
  }
  function currentQueueRow(l:Lead){return indexedVerified?indexedRows.find(row=>row.id===l.id&&row.assignedToUid===l.assignedToUid&&normalizeIndianMobile(row.mobile)===normalizeIndianMobile(l.mobile)):undefined;}
  async function openQueueLead(l:Lead,edit=false){if(!db||queueActionBusy)return;queueActionBusy=true;const actor=uid,role=userRole;try{
    if(!edit&&(!await ensureFreshCallingQueue()||!currentQueueRow(l))){error='Lead changed. Refresh before opening its details.';return;}
    const stamp=indexedStamp,d=await getDocFromServer(doc(db,'leads',l.id));if(!d.exists()||d.metadata?.fromCache||d.metadata?.hasPendingWrites||uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor||stamp!==indexedStamp||!authorized||userRole==='telecaller'&&d.data().assignedToUid!==actor)return;
    const fresh=mapLead(d.id,d.data());if(!edit&&(fresh.assignedToUid!==l.assignedToUid||normalizeIndianMobile(fresh.mobile)!==normalizeIndianMobile(l.mobile))){error='Lead assignment or number changed. Refresh before opening.';return;}
    if(edit){crmWorkspaceTab='leads';indexedStamp++;clearIndexedDisplay();await load(false);if(!authorized||uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor)return;const snap=legacyLeadMetadataSnapshot(d.data());if(snap!==null&&userRole!=='cashier')legacyMetadataVersions.set(d.id,legacyMetadataDigest(snap));openEdit(fresh);}else openLeadDetail(fresh);
  }catch{error='Could not confirm current lead details.';}finally{queueActionBusy=false;}}
  async function openQueueWhatsApp(l:Lead){if(!db||queueActionBusy)return;queueActionBusy=true;const actor=uid,role=userRole;try{
    if(!await ensureFreshCallingQueue()||!currentQueueRow(l))throw Error('Lead changed');
    const stamp=indexedStamp,d=await getDocFromServer(doc(db,'leads',l.id));
    if(!d.exists()||d.metadata?.fromCache||d.metadata?.hasPendingWrites||!authorized||!indexedVerified||uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor||stamp!==indexedStamp||crmWorkspaceTab!=='call_now')throw Error('Lead unavailable');
    const raw=d.data();if(!['new','contacted','follow_up'].includes(String(raw.stage))||String(raw.assignedToUid??'')!==l.assignedToUid||userRole==='telecaller'&&raw.assignedToUid!==actor||normalizeIndianMobile(String(raw.mobile??''))!==normalizeIndianMobile(l.mobile))throw Error('Lead changed');
    if(!findWhatsAppLeadChat(actor,l.id,normalizeIndianMobile(String(raw.mobile??'')),String(raw.assignedToUid??'')))throw Error('Current lead number is unavailable');
  }catch{error='Could not verify the current WhatsApp contact. Refresh before opening.';}finally{queueActionBusy=false;}}
  // Workbench and saved-call panels have no queue cursor. Recheck the exact
  // visible lead instead of reusing a previous CRM display row.
  async function openVerifiedLeadChat(l:Lead){
    if(!db||!authorized||!uid||queueActionBusy||!canAccessModule(userRole,'whatsappInbox'))return;
    const actor=uid,role=userRole,generation=linkedCrmGeneration;queueActionBusy=true;
    try{
      const d=await getDocFromServer(doc(db,'leads',l.id));const raw=d.data();
      if(!d.exists()||!raw||d.metadata?.fromCache||d.metadata?.hasPendingWrites||!authorized||uid!==actor||auth?.currentUser?.uid!==actor||role!==userRole||generation!==linkedCrmGeneration||String(raw.assignedToUid??'')!==l.assignedToUid||normalizeIndianMobile(String(raw.mobile??''))!==normalizeIndianMobile(l.mobile)||role==='telecaller'&&raw.assignedToUid!==actor)throw Error('Lead changed');
      if(!findWhatsAppLeadChat(actor,d.id,normalizeIndianMobile(String(raw.mobile??'')),String(raw.assignedToUid??'')))throw Error('Current lead number is unavailable');
    }catch{error='Could not verify the current lead contact. Refresh before opening WhatsApp.';}finally{queueActionBusy=false;}
  }
  async function saveDefaultLeadAssignment() {
    if (!db || !uid || !['super_admin','owner','manager'].includes(userRole) || savingDefaultLeadAssignment) return;
    if(!functions||!defaultAssignmentVersion){error='Refresh the default assignment before saving.';return;}
    const staff=assignableStaff.find(item=>item.uid===defaultLeadAssignmentUid);
    if(defaultLeadAssignmentUid&&!staff){error='Select an active telecaller from the list.';return;}
    const actorUid=uid,selected=staff?.uid??'';
    if(defaultAssignmentPending&&defaultAssignmentPending.uid===actorUid&&defaultAssignmentPending.assigneeUid!==selected){error='Resolve the previous assignment request or refresh the settings before saving a different one.';return;}
    let pending=defaultAssignmentPending;
    if(!pending||pending.uid!==actorUid||pending.expectedVersion!==defaultAssignmentVersion){pending={uid:actorUid,assigneeUid:selected,expectedVersion:defaultAssignmentVersion,requestId:crypto.randomUUID()};defaultAssignmentPending=pending;}
    savingDefaultLeadAssignment=true;error='';success='';
    try {
      invalidateCallingQueueCache();
      await httpsCallable<{assigneeUid:string;expectedVersion:string;requestId:string},{saved:boolean;replayed:boolean}>(functions,'saveDefaultCrmAssignment')({assigneeUid:pending.assigneeUid,expectedVersion:pending.expectedVersion,requestId:pending.requestId});
      if(auth?.currentUser?.uid!==actorUid)return;
      const current=await getDocFromServer(doc(db,'businessSettings','crmAssignment'));
      if(auth?.currentUser?.uid!==actorUid)return;
      readDefaultAssignment(current);
      defaultAssignmentPending=null;
      success=defaultLeadAssignmentEnabled?`Default lead assignment saved. New WhatsApp leads will go to ${defaultLeadAssignmentName}.`:'Default lead assignment disabled. New leads will use the normal creator assignment.';
    } catch(e){if(auth?.currentUser?.uid===actorUid){if(definitiveRecordError(e))defaultAssignmentPending=null;error=firebaseErrorMessage(e,'Unable to confirm the default lead assignment. Retry the same selection or refresh.');}}
    finally {savingDefaultLeadAssignment=false;}
  }

  async function loadCrmPerformanceData(force = false) {
    if (!db || !authorized || dailyReportLoading || (crmPerformanceLoaded && !force)) return;
    dailyReportLoading = true;
    crmPerformanceError = '';
    try {
      // Keep the existing lead-scoped queries: they are compatible with the
      // current telecaller Firestore ownership rules and do not broaden access.
      const [salesResults, activityResults] = await Promise.all([
        mapWithConcurrency(leads, 5, async lead => {
          const salesSnap = await getDocs(query(collection(db!,'sales'), where('channel','==','online'), where('sourceLeadId','==',lead.id)));
          const completed = salesSnap.docs.filter(d => d.data().status === 'completed' && d.data().channel === 'online');
          const dispatchSnaps = await mapWithConcurrency(completed, 5, d => getDoc(doc(db!,'dispatchOrders',d.id)));
          const salesForLead = completed.map((d,i) => ({ id:d.id, leadNo:lead.leadNo, leadName:lead.name, assignedTo:String(d.data().sourceLeadAssignedToName ?? lead.assignedTo), assignedToUid:String(d.data().sourceLeadAssignedToUid ?? lead.assignedToUid), invoiceNo:String(d.data().invoiceNo ?? d.id), total:Number(d.data().total ?? 0), createdAt:d.data().createdAt ?? d.data().completedAt ?? null, dispatched:dispatchSnaps[i]?.exists() && ['dispatched','delivered'].includes(String(dispatchSnaps[i].data()?.status ?? '').toLowerCase()) }));
          return { leadId:lead.id, totals:{ orders: completed.length, revenue: completed.reduce((sum,d) => sum + Number(d.data().total ?? 0),0), dispatched: dispatchSnaps.filter(d => d.exists() && ['dispatched','delivered'].includes(String(d.data().status ?? '').toLowerCase())).length }, sales:salesForLead };
        }),
        mapWithConcurrency(leads, 5, async lead => {
          const snap = await getDocs(query(collection(db!,'leads',lead.id,'activities'), orderBy('createdAt','desc'), limit(500)));
          return snap.docs.map(d => ({ id:d.id, leadId:lead.id, leadNo:lead.leadNo, leadName:lead.name, mobile:lead.mobile, assignedTo:lead.assignedTo, outcome:String(d.data().outcome ?? ''), notes:String(d.data().notes ?? ''), createdBy:String(d.data().createdBy ?? ''), createdByName:String(d.data().createdByName ?? ''), createdAt:d.data().createdAt, nextFollowUpDate:String(d.data().nextFollowUpDate ?? ''), completedFollowUpDate:String(d.data().completedFollowUpDate ?? '') } as DailyCall));
        })
      ]);
      billedByLead = Object.fromEntries(salesResults.map(r => [r.leadId, r.totals]));
      dailySales = salesResults.flatMap(r => r.sales);
      dailyCalls = activityResults.flat();
      crmPerformanceLoaded = true;
    } catch (e) {
      crmPerformanceError = e instanceof Error ? e.message : 'Unable to load CRM performance data.';
    } finally {
      dailyReportLoading = false;
    }
  }

  // One-use chat handoff waits for normal CRM role/list loading and a new server-authorized read.
  let linkedCrmMounted=false,linkedCrmGeneration=0;
  async function openLinkedCrmLead(actorUid:string){
    const generation=linkedCrmGeneration;
    const target=takeLinkedCrmLead(actorUid);
    if(!target||!linkedCrmMounted||!db||!authorized||uid!==actorUid||auth?.currentUser?.uid!==actorUid||selectedLead)return;
    try{
      const snap=await getDocFromServer(doc(db,'leads',target.leadId));
      if(!linkedCrmMounted||generation!==linkedCrmGeneration||!snap.exists()||snap.metadata?.fromCache||!authorized||uid!==actorUid||auth?.currentUser?.uid!==actorUid||Date.now()>target.expires||selectedLead)return;
      const latest=mapLead(snap.id,snap.data());
      if(userRole==='telecaller'&&latest.assignedToUid!==actorUid)return;
      openLeadDetail(latest);
    }catch{if(linkedCrmMounted&&generation===linkedCrmGeneration&&uid===actorUid&&auth?.currentUser?.uid===actorUid)error='Linked CRM lead is no longer available.';}
  }
  onMount(() => {
    linkedCrmMounted=true;
    if (!auth) { loading = false; error = 'Firebase Authentication is not configured.'; return; }
    const stop = onAuthStateChanged(auth, user => {resetCustomerOptions();exportingLeads=false; linkedCrmGeneration++;queueProfileEpoch++;crmCallingQueueMemo.observeIdentity(user?.uid??null);indexedStamp++;clearIndexedDisplay();queueActionBusy=false;lastSavedCallHandoff=null;allLeadsLoaded=false;crmWorkspaceTab='call_now';selectedLead=null;callLead=null;callTimer=null;callMiniHistory=[];callHistoryStamp++;callingSession=false;autoDial=false;sessionSeen=[];durationEdit=null;loggingCall=false;callRetryPending=false;restorePendingCall(user?.uid??''); if(formCorrectionReview){formCorrectionReview=null;bulkCorrectionOpen=false;bulkCorrectionPreviewed=false;correctionPlan=null;selectedLeadIds=[];}formReviewBaseline=null;metadataPending=null;legacyMetadataVersions.clear();editingLegacyMetadataVersion=null;formOpen=false;editingId='';form=blank();pendingAutoAssignment=null;autoAssignmentBlocked=false;showAutoAssignPreview=false;if (!user) { leads=[]; customers=[]; billedByLead={}; dailySales=[]; dailyCalls=[]; crmPerformanceLoaded=false; crmPerformanceError=''; uid=''; authorized=false; loading=false; pendingSingleAssignment=null;singleAssignmentBlocked=false;pendingBulkAssignment=null;bulkAssignmentBlocked=false;error='Sign in to access CRM.'; } else {pendingSingleAssignment=null;singleAssignmentBlocked=false;pendingBulkAssignment=null;bulkAssignmentBlocked=false;reassignLeadTarget=null;bulkAssignOpen=false;void load(false).then(()=>{if(auth?.currentUser?.uid===user.uid){restoreSingleAssignment(user.uid);restoreBulkAssignment(user.uid);restoreAutoAssignment(user.uid);void openLinkedCrmLead(user.uid);}});} });
    const offline=()=>{queueProfileEpoch++;resetCustomerOptions();revokeCallingQueue();loading=false;};
    window.addEventListener('offline',offline);
    return ()=>{resetCustomerOptions();linkedCrmMounted=false;linkedCrmGeneration++;queueProfileEpoch++;indexedStamp++;clearIndexedDisplay();window.removeEventListener('offline',offline);stop();};
  });

  function openEdit(l: Lead) {
    editingId=l.id;
    editingLegacyMetadataVersion=legacyMetadataVersions.get(l.id)??null;
    const { id, leadNo, createdAt, updatedAt, ...data } = l;
    void id; void leadNo; void createdAt; void updatedAt;
    form={...data};formReviewBaseline=$state.snapshot(form); formOpen=true; error=''; success=''; requestFormCustomerOptions();
  }
  function handleLeadPinInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    form.pincode = input.value.replace(/\\D/g, '').slice(0, 6);
    form.postOffice = '';
  }
  function closeForm() { if(metadataPending||formCorrectionReview)return;formReviewBaseline=null;editingLegacyMetadataVersion=null;formOpen=false; editingId=''; form=blank();resetCustomerOptions(); }

  async function saveLead() {
    if (!db || !uid || !authorized || saving) return;
    if(!editingId){error='New leads must come from an incoming WhatsApp enquiry.';return;}
    if(metadataPending){saving=true;error='';try{await submitMetadataCorrection();}finally{saving=false;}return;}
    const name=form.name.trim(); const mobile=normalizeIndianMobile(form.mobile); const alternateMobile=form.alternateMobile.trim()?normalizeIndianMobile(form.alternateMobile):'';
    const existingLead = editingId ? leads.find(l=>l.id===editingId) : undefined;
    const saveAccount=uid,saveLeadId=editingId;
    // Cashiers can update operational metadata on all leads via the verified callable.
    // Identity, campaign, stage corrections and reassignment stay protected.
    if(userRole==='cashier'&&editingId){
      const expectedVersion=metadataVersion(existingLead?.updatedAt);
      if(!existingLead||!expectedVersion||!functions){error='Refresh this lead before editing its details.';return;}
      const patch:Record<string,string>={};
      for(const field of Object.keys(metadataLimits)){const value=String((form as unknown as Record<string,unknown>)[field]??'').trim();const old=String((existingLead as unknown as Record<string,unknown>)[field]??'');if(value!==old)patch[field]=value;}
      if(!Object.keys(patch).length){closeForm();return;}
      metadataPending={uid,payload:{leadId:editingId,expectedVersion,requestId:crypto.randomUUID(),patch}};
      saving=true;error='';try{await submitMetadataCorrection();}finally{saving=false;}return;
    }
    // Existing manager correction owns ordinary open-pipeline stage/date
    // changes. Never invent call activity or split an unsaved mixed form.
    const baseline=formReviewBaseline;
    // The existing POS Exhibition preparation exception (stage + notes)
    // remains separate until its specific legacy scope is migrated.
    const legacyExhibitionPreparation=existingLead?.source==='POS Exhibition'&&baseline?.stage==='new'&&form.stage==='follow_up';
    if(editingId&&existingLead&&baseline&&!legacyExhibitionPreparation&&openPipelineStages.has(baseline.stage)&&openPipelineStages.has(form.stage)){
      const changedStage=form.stage!==baseline.stage,changedDate=form.followUpDate!==baseline.followUpDate;
      if(changedStage||changedDate){
        const changedOther=Object.keys({...baseline,...form}).some(key=>key!=='stage'&&key!=='followUpDate'&&!valueEqual((form as unknown as Record<string,unknown>)[key],(baseline as unknown as Record<string,unknown>)[key]));
        if(changedOther){error='Your draft has both status/follow-up and other changes. Nothing was saved. Restore the original status and follow-up to save other details, then use the reviewed status correction separately.';return;}
        if(!isCorrectionManager){error='Your draft is unchanged. Record a genuine call outcome or ask a CRM manager to review a manual status/follow-up correction.';return;}
        if(form.followUpDate&&form.followUpDate<today()){error='Follow-up date cannot be in the past. Review the date before continuing.';return;}
        if(!functions||correctionRetryLocked||savingBulkCorrection||bulkCorrectionOpen){error='Resolve the earlier correction before reviewing this draft.';return;}
        saving=true;error='';success='';
        try{
          const live=await getDocFromServer(doc(db,'leads',editingId));
          if(auth?.currentUser?.uid!==saveAccount||uid!==saveAccount||editingId!==saveLeadId||!isCorrectionManager)return;
          const data=live.data();
          if(!live.exists()||!data||data.leadNo!==existingLead.leadNo||data.stage!==baseline.stage||String(data.followUpDate??'')!==baseline.followUpDate||existingLead.stage!==baseline.stage||existingLead.followUpDate!==baseline.followUpDate){error='Lead status or follow-up changed. Nothing was saved; reopen the current record before reviewing the correction.';return;}
          const previousSelection=[...selectedLeadIds];selectedLeadIds=[existingLead.id];openBulkCorrection();
          formCorrectionReview={uid:saveAccount,leadId:saveLeadId,previousSelection};
          bulkCorrectionStageEnabled=changedStage;bulkCorrectionStage=form.stage;
          bulkCorrectionFollowUpEnabled=changedDate;bulkCorrectionFollowUpDate=form.followUpDate;
          formOpen=false;
        }catch(e){error=firebaseErrorMessage(e,'Unable to review current lead status. Your draft is unchanged.');}
        finally{saving=false;}
        return;
      }
    }
    if(userRole==='cashier'){form.stage='new';form.campaignId='';form.assignedTo=userName;form.assignedToUid=uid;}
    if (!name) { error='Enter the lead/customer name.'; return; }
    if (mobile.length !== 10) { error='Enter a valid 10-digit Indian mobile number.'; return; }
    if (alternateMobile && alternateMobile.length !== 10) { error='Alternate mobile must be a valid 10-digit number.'; return; }
    if (alternateMobile && alternateMobile === mobile) { error='Primary and alternate mobile numbers must be different.'; return; }
    if (form.pincode && !/^\d{6}$/.test(form.pincode)) { error='PIN code must contain exactly 6 digits.'; return; }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) { error='Enter a valid email address.'; return; }
    if (!Number.isFinite(Number(form.estimatedValue)) || Number(form.estimatedValue)<0) { error='Lead value cannot be negative.'; return; }
    if (form.stage === 'lost' && !form.lostReason.trim()) { error='Select or enter a reason before marking this lead as lost.'; return; }
    if (form.stage === 'converted' && existingLead?.stage !== 'converted') { error='A lead can only be marked Converted after a successful POS invoice. Open the lead details and use Create POS / online bill.'; return; }
    if (existingLead?.stage === 'converted' && form.stage !== 'converted') { error='A converted lead cannot be reopened. New enquiries must arrive through WhatsApp.'; return; }
    if (existingLead?.stage === 'converted' && normalizeIndianMobile(existingLead.mobile) !== mobile) { error='The mobile number on a converted lead is linked to its completed invoice and cannot be changed here.'; return; }
    if (form.followUpDate && form.followUpDate < today() && form.stage !== 'converted' && form.stage !== 'lost') { error='Follow-up date cannot be in the past. Update the date or close the lead.'; return; }
    saving=true; error=''; success='';
    try {
      // Freshly load the existing active link choices only if this edit needs them.
      if(userRole!=='telecaller'&&userRole!=='cashier')await loadCustomerOptions();
      if(auth?.currentUser?.uid!==saveAccount||uid!==saveAccount||editingId!==saveLeadId)throw Error('Account or lead changed. Review the details again.');
      // Check all primary/alternate combinations in the currently loaded, role-visible
      // lead set. This catches formatted legacy numbers after normalization without
      // widening telecaller access to another employee's records.
      const candidateNumbers = new Set([mobile, alternateMobile].filter(Boolean));
      const visibleMatches = leads.filter(lead => lead.id !== editingId &&
        [normalizeIndianMobile(lead.mobile), normalizeIndianMobile(lead.alternateMobile || '')]
          .some(number => number.length === 10 && candidateNumbers.has(number)));
      // Keep the existing Spark-compatible server check for exact primary-mobile matches
      // outside the current in-memory list. Telecallers remain assignment-scoped.
      const duplicateQuery = userRole === 'telecaller'
        ? query(collection(db, 'leads'), where('mobile', '==', mobile), where('assignedToUid', '==', uid), limit(20))
        : query(collection(db, 'leads'), where('mobile', '==', mobile), limit(20));
      const duplicateSnap = await getDocs(duplicateQuery);
      const serverMatches = duplicateSnap.docs.filter(d => d.id !== editingId);
      const matchedIds = new Set([...visibleMatches.map(lead => lead.id), ...serverMatches.map(d => d.id)]);
      if (matchedIds.size) {
        const refs = [...matchedIds].map(id => {
          const lead = leads.find(item => item.id === id);
          const remote = serverMatches.find(item => item.id === id)?.data();
          const leadNo = lead?.leadNo || String(remote?.leadNo || id);
          const leadName = lead?.name || String(remote?.name || '');
          return `${leadNo}${leadName ? ` — ${leadName}` : ''}`;
        }).join(', ');
        throw new Error(`A lead already uses the primary or alternate mobile number${refs ? ` (${refs})` : ''}. Review the existing record instead of creating a duplicate.`);
      }
      const enteredLost = form.stage === 'lost' && existingLead?.stage !== 'lost';
      const selectedCampaign = campaignOptions.find(c=>c.id===form.campaignId);
      // Firestore rejects undefined values. Older/legacy lead documents may not
      // contain conversion/loss audit fields; mapLead intentionally keeps those
      // optional fields undefined when absent. Omit only undefined properties so
      // existing audit values remain untouched by unrelated lead edits.
      const rawPayload = { ...form, campaignId:selectedCampaign?.id ?? '', campaignCode:selectedCampaign?.campaignCode ?? '', campaignName:selectedCampaign?.name ?? '', utmSource:form.utmSource.trim(), utmMedium:form.utmMedium.trim(), utmCampaign:form.utmCampaign.trim(), utmContent:form.utmContent.trim(), utmTerm:form.utmTerm.trim(), name, mobile, alternateMobile, pincode:digits(form.pincode).slice(0,6), postOffice:form.postOffice.trim(), email:form.email.trim(), interest:form.interest.trim(), assignedTo:!editingId && defaultLeadAssignmentEnabled ? defaultLeadAssignmentName : form.assignedTo.trim(), assignedToUid:!editingId && defaultLeadAssignmentEnabled ? defaultLeadAssignmentUid : (form.assignedToUid?.trim() || uid), notes:form.notes.trim(), lostReason:form.stage === 'lost' ? form.lostReason.trim() : '', estimatedValue:Number(form.estimatedValue), ...(enteredLost ? {lostAt:serverTimestamp(),lostBy:uid} : {}), updatedAt:serverTimestamp(), updatedBy:uid };
      const payload = Object.fromEntries(Object.entries(rawPayload).filter(([, value]) => value !== undefined)) as DocumentData;
      // Link a lead to an existing customer as soon as the mobile matches.
      // Do not create a permanent customer until the lead is actually converted.
      const matchedCustomerId = await findCustomerIdByMobile(mobile);
      let manuallySelectedCustomer = customers.find(c => c.id === form.customerId && normalizeIndianMobile(c.mobile) === mobile);
      if(!matchedCustomerId&&manuallySelectedCustomer){
        const live=await getDocFromServer(doc(db,'customers',manuallySelectedCustomer.id));
        if(!live.exists()||String(live.data().status??'active')!=='active'||normalizeIndianMobile(String(live.data().mobile??''))!==mobile)manuallySelectedCustomer=undefined;
      }
      if (matchedCustomerId) payload.customerId = matchedCustomerId;
      else if (manuallySelectedCustomer) payload.customerId = manuallySelectedCustomer.id;
      else payload.customerId = '';
      if (existingLead?.stage === 'converted') {
        const resolvedCustomerId = matchedCustomerId || manuallySelectedCustomer?.id || '';
        if (existingLead.customerId && resolvedCustomerId && existingLead.customerId !== resolvedCustomerId) {
          throw new Error('This converted lead is linked to a different Customer Master record. Resolve the customer identity before editing.');
        }
        payload.customerId = existingLead.customerId || resolvedCustomerId;
      }
      if(auth?.currentUser?.uid!==saveAccount||uid!==saveAccount||editingId!==saveLeadId)throw new Error('Account or lead changed. Review the details again.');
      if (editingId) {
        const editAccount=saveAccount,leadId=saveLeadId,expectedVersion=metadataVersion(existingLead?.updatedAt);
        const legacyVersion=editingLegacyMetadataVersion;
        const possible=existingLead&&(expectedVersion||legacyVersion)&&metadataCandidate(payload,existingLead);
        if(possible){
          // Validate the raw Firestore fields, not merely their mapped defaults,
          // before deciding whether this edit is genuinely metadata-only.
          const live=await getDocFromServer(doc(db,'leads',leadId));
          if(!live.exists())throw new Error('This lead changed. Refresh and review the details again.');
          let verifiedVersion=expectedVersion;
          if(legacyVersion){
            const snapshot=legacyLeadMetadataSnapshot(live.data());
            verifiedVersion=await legacyVersion;
            if(expectedVersion||snapshot===null||!verifiedVersion||(await legacyMetadataDigest(snapshot))!==verifiedVersion)throw new Error('This lead changed or could not be verified. Refresh and review the details again.');
          }else if(metadataVersion(live.data().updatedAt)!==expectedVersion){throw new Error('This lead changed. Refresh and review the details again.');}
          if(auth?.currentUser?.uid!==editAccount||uid!==editAccount||editingId!==leadId)throw new Error('Account or lead changed. Review the details again.');
          const patch=metadataCandidate(payload,live.data());
          if(patch){
            if(!functions)throw new Error('CRM metadata service unavailable. No changes were saved.');
            metadataPending={uid:editAccount,payload:{leadId,expectedVersion:verifiedVersion,requestId:crypto.randomUUID(),patch}};
            await submitMetadataCorrection();
            return;
          }
        }
        invalidateCallingQueueCache();
      await updateDoc(doc(db,'leads',editingId),payload);
        success = existingLead?.stage === 'converted' ? 'Converted lead details updated.' : 'Lead updated.';
      }
      closeForm(); await load();
    } catch(e) { error=e instanceof Error ? e.message : 'Unable to save lead.'; }
    finally { saving=false; }
  }

  async function findCustomerIdByMobile(value: string): Promise<string> {
    if (!db) return '';
    const mobile = normalizeIndianMobile(value);
    if (mobile.length !== 10) return '';
    const normalized = await getDocs(query(collection(db,'customers'), where('mobileNormalized','==',mobile), limit(3)));
    if (normalized.docs.length > 1) throw new Error('Multiple Customer Master records already share this mobile number. Resolve the duplicate customer records before converting this lead.');
    if (normalized.docs.length === 1) return normalized.docs[0].id;
    const raw = String(value ?? '').trim();
    if (raw && raw !== mobile) {
      const legacyRaw = await getDocs(query(collection(db,'customers'), where('mobile','==',raw), limit(3)));
      if (legacyRaw.docs.length > 1) throw new Error('Multiple legacy customer records match this mobile number. Resolve the duplicates before conversion.');
      if (legacyRaw.docs.length === 1) return legacyRaw.docs[0].id;
    }
    const legacy = await getDocs(query(collection(db,'customers'), where('mobile','==',mobile), limit(3)));
    if (legacy.docs.length > 1) throw new Error('Multiple legacy customer records match this mobile number. Resolve the duplicates before conversion.');
    if (legacy.docs.length === 1) return legacy.docs[0].id;
    const deterministic = await getDoc(doc(db,'customers',`mobile_${mobile}`));
    return deterministic.exists() ? deterministic.id : '';
  }

  async function saveExhibitionFollowUp(l:Lead) {
    if(!functions||!db||!uid||!isManagerView||updatingLeadStage)return;
    const prior=pendingExhibitionFollowUp[l.id];
    if(prior&&prior.uid!==uid){error='Sign in with the account that started this follow-up.';return;}
    if(!prior&&(l.source!=='POS Exhibition'||l.stage!=='new')){error='This quick action is only available for new POS Exhibition leads.';return;}
    const requestId=prior?.requestId??crypto.randomUUID();
    pendingExhibitionFollowUp[l.id]={uid,requestId};
    error='';success='';updatingLeadStage=true;
    try{
      invalidateCallingQueueCache();
      const response=await httpsCallable<{leadId:string;requestId:string},{saved:boolean;replayed:boolean}>(functions,'prepareCrmExhibitionFollowUp')({leadId:l.id,requestId});
      if(response.data?.saved!==true)throw new Error('Follow-up confirmation unavailable.');
      delete pendingExhibitionFollowUp[l.id];
      try{
        const snap=await getDocFromServer(doc(db,'leads',l.id));
        if(!snap.exists())throw new Error('Lead unavailable after save.');
        const updated=mapLead(snap.id,snap.data());
        leads=leads.map(x=>x.id===l.id?updated:x);
        if(selectedLead?.id===l.id){selectedLead=updated;await loadLeadTimeline(updated);}
        success=`${l.name} follow-up saved and verified.`;
      }catch{success='Follow-up saved. Refresh the lead to see the latest status.';}
    }catch(e){
      const code=String((e as {code?:string})?.code??'');
      if(['functions/invalid-argument','functions/failed-precondition','functions/permission-denied','functions/unauthenticated','functions/already-exists','functions/not-found'].includes(code)){
        delete pendingExhibitionFollowUp[l.id];error=firebaseErrorMessage(e,'Follow-up not applied. Refresh the lead.');
      }else{error='Follow-up outcome not confirmed. Retry the same request; do not submit a different stage change.';}
    }finally{updatingLeadStage=false;}
  }

  async function quickStage(l: Lead, stage: Stage) {
    if (!db || !uid || updatingLeadStage) return;
    if (pendingExhibitionFollowUp[l.id]) { error='Resolve the pending follow-up before another stage change.'; return; }
    if (l.stage === 'converted' && stage !== 'converted') { error='A converted lead cannot be reopened. New enquiries must arrive through WhatsApp.'; return; }
    if (stage === l.stage) return;
    if (stage === 'lost') { openEdit(l); form.stage='lost'; error='Add a lost reason before saving this lead as lost.'; return; }
    if (stage === 'converted' && l.stage !== 'converted') {
      createImmediateBill(l);
      success=`Opening POS for ${l.leadNo}. The lead will be marked Converted only after the invoice is saved.`;
      return;
    }
    if(l.source==='POS Exhibition'&&l.stage==='new'&&stage==='follow_up'&&isManagerView){await saveExhibitionFollowUp(l);return;}
    // General stage updates require existing correction or call-activity evidence.
    // Never bypass Firestore rules or invent a call just to change a stage.
    if(isCorrectionManager){
      selectedLeadIds=[l.id];selectedLead=null;openBulkCorrection();
      bulkCorrectionStageEnabled=true;bulkCorrectionStage=stage;
      return;
    }
    error='Record a call outcome or ask a CRM manager to review a manual stage correction.';
  }

    type TimedCallPayload={phoneDialed:string;startedAtMs:number;endedAtMs:number;measuredDurationSeconds:number;durationSeconds:number;durationSource:'manual_timer'|'manual_override';connectedReported:boolean};
  type LeadCallPayload={leadId:string;requestId:string;expectedStage:Stage;expectedFollowUpDate:string;nextFollowUpDate:string;outcome:CallOutcome;notes:string;expectedAssignedToUid?:string;expectedFollowUpAtMs?:number|null;expectedFollowUpPrecision?:'date'|'minute'|null;nextFollowUpTime?:string;timing?:TimedCallPayload|null};
  const pendingLeadCalls=new Map<string,{uid:string;payload:LeadCallPayload}>();
  const pendingCallKey='wellwith.crm.manual-call-pending.v1';
  function persistPendingCall(){try{const entries=[...pendingLeadCalls.values()];if(entries.length===1){sessionStorage.setItem(pendingCallKey,JSON.stringify(entries[0]));}else sessionStorage.removeItem(pendingCallKey);}catch{/* Same-page exact UUID retry remains available. */}}
  function restorePendingCall(actor:string){pendingLeadCalls.clear();try{const raw=sessionStorage.getItem(pendingCallKey);if(!raw)return;const item=JSON.parse(raw) as {uid?:unknown;payload?:LeadCallPayload};const data=item.payload;if(item.uid!==actor||!actor||!data||typeof data.leadId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(data.requestId)||typeof data.notes!=='string'||data.notes.length>12000){sessionStorage.removeItem(pendingCallKey);return;}pendingLeadCalls.set(data.leadId,{uid:actor,payload:data});}catch{try{sessionStorage.removeItem(pendingCallKey);}catch{/* unavailable */}}}

  let callRetryPending=$state(false);
  function dialCurrent(l:Lead){if(callRetryPending||callTimer||auth?.currentUser?.uid!==uid)return;const phone=dialNumber(l.mobile,l.alternateMobile);if(!phone){error='No valid customer telephone number.';return;}callTimer=beginManualTimer(phone);timerTick=Date.now();durationEdit=null;try{window.location.href='tel:'+phone;}catch{callSaveNotice='Device could not open the dialer. Use your phone to call the displayed number.';}}
  function callDraftDirty(){return !!callTimer||!!callNotes.trim()||!!callLead&&(callOutcome!=='answered'||nextCallDate!==callLead.followUpDate||nextCallTime!==((callLead.followUpPrecision==='minute'&&callLead.nextFollowUpAtMs!=null&&indiaDay(callLead.nextFollowUpAtMs)===callLead.followUpDate)?new Date(callLead.nextFollowUpAtMs+19800000).toISOString().slice(11,16):''));}
  function closeCallPanel(){if(loggingCall||callRetryPending)return false;if(callDraftDirty()&&!window.confirm('Discard this unsaved call draft?'))return false;callLead=null;callTimer=null;durationEdit=null;callMiniHistory=[];callHistoryStamp++;return true;}
  async function openSavedLeadOrder(l:Lead){if(!db||callDraftDirty()||callRetryPending)return;const actor=uid;try{const current=await getDocFromServer(doc(db,'leads',l.id));if(uid!==actor||auth?.currentUser?.uid!==actor||!current.exists()||!['new','contacted','follow_up'].includes(String(current.data().stage))||userRole==='telecaller'&&current.data().assignedToUid!==actor)throw Error('Lead changed');createImmediateBill(mapLead(current.id,current.data()));}catch{error='Could not verify saved lead details. Refresh before creating the order.';}}
  function openCallLog(l:Lead,dial=false) {
    callLead=l;callOutcome='answered';callNotes='';nextCallDate=l.followUpDate||'';nextCallTime=l.followUpPrecision==='minute'&&l.nextFollowUpAtMs!=null&&indiaDay(l.nextFollowUpAtMs)===nextCallDate?new Date(l.nextFollowUpAtMs+19800000).toISOString().slice(11,16):'';callTimer=null;durationEdit=null;connectedReported=false;callMiniHistory=[];callSaveNotice='';error='';success='';callRetryPending=false;
    const prior=pendingLeadCalls.get(l.id);
    if(prior&&prior.uid===uid){callOutcome=prior.payload.outcome;callNotes=prior.payload.notes;nextCallDate=prior.payload.nextFollowUpDate;nextCallTime=prior.payload.nextFollowUpTime??'';if(prior.payload.timing){const t=prior.payload.timing;callTimer={phoneDialed:t.phoneDialed,startedAtMs:t.startedAtMs,endedAtMs:t.endedAtMs,pausedAtMs:null,pausedMs:Math.max(0,t.endedAtMs-t.startedAtMs-t.measuredDurationSeconds*1000),phase:'ended'};durationEdit=t.durationSeconds;connectedReported=t.connectedReported;}callRetryPending=true;error='Earlier call save was not confirmed. Retry unchanged.';}
    else if(prior){pendingLeadCalls.delete(l.id);persistPendingCall();}
    if(dial&&!callRetryPending)dialCurrent(l);
    void loadCallMiniHistory(l);
  }
  async function loadCallMiniHistory(l:Lead){if(!db)return;const stamp=++callHistoryStamp,actor=uid;try{const rows=await getDocs(query(collection(db,'leads',l.id,'activities'),orderBy('createdAt','desc'),limit(5)));if(stamp!==callHistoryStamp||uid!==actor||auth?.currentUser?.uid!==actor||callLead?.id!==l.id)return;callMiniHistory=rows.docs.filter(d=>d.data().type==='call').map(d=>({id:d.id,outcome:String(d.data().outcome??''),notes:String(d.data().notes??''),createdAt:d.data().createdAt,actor:String(d.data().createdByName??''),talkDurationSeconds:Number.isSafeInteger(d.data().talkDurationSeconds)?Number(d.data().talkDurationSeconds):null}));}catch{if(stamp===callHistoryStamp)callMiniHistory=[];}}
  async function startCallingSession(){if(callLead||callingSession||queueActionBusy)return;queueActionBusy=true;try{if(!await ensureFreshCallingQueue()||!smartCallingQueue.length||callLead||callingSession)return;callingSession=true;sessionSeen=[];sessionSize=smartCallingQueue.length;}finally{queueActionBusy=false;}if(callingSession)void openFreshNext();}
  function stopCallingSession(){callingSession=false;autoDial=false;}
  async function openFreshCall(l:Lead){if(!db||callLead||queueActionBusy)return;queueActionBusy=true;const actor=uid,role=userRole;try{
    if(!await ensureFreshCallingQueue()||!currentQueueRow(l)||callLead){error='Lead assignment or primary number changed. Refresh before calling.';return;}
    const stamp=indexedStamp,d=await getDocFromServer(doc(db,'leads',l.id));if(uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor||!d.exists()||d.metadata?.fromCache||d.metadata?.hasPendingWrites||!indexedVerified||stamp!==indexedStamp||crmWorkspaceTab!=='call_now'||callLead)return;
    const raw=d.data();if(!['new','contacted','follow_up'].includes(String(raw.stage))||String(raw.assignedToUid??'')!==l.assignedToUid||userRole==='telecaller'&&raw.assignedToUid!==actor||normalizeIndianMobile(String(raw.mobile??''))!==normalizeIndianMobile(l.mobile)){error='Lead assignment or primary number changed. Refresh before calling.';return;}openCallLog(mapLead(d.id,raw),true);
  }catch{error='Could not confirm current lead assignment and number. Refresh before calling.';}finally{queueActionBusy=false;}}
  async function openFreshNext(){if(!db||queueActionBusy)return;queueActionBusy=true;try{if(!await ensureFreshCallingQueue())return;const actor=uid,role=userRole,stamp=indexedStamp;for(let round=0;round<4;round++){const candidates=smartCallingQueue.filter(x=>!sessionSeen.includes(x.lead.id));const first=candidates[0],older=queueTiers.find((k,i)=>!indexedComplete[k]&&(!first||i<first.tier));if(older){if(!await loadMoreCallingQueue(older))return;continue;}for(const c of candidates){try{const d=await getDocFromServer(doc(db,'leads',c.lead.id));if(uid!==actor||userRole!==role||auth?.currentUser?.uid!==actor||stamp!==indexedStamp||!indexedVerified||crmWorkspaceTab!=='call_now')return;if(!d.exists()||d.metadata?.fromCache||d.metadata?.hasPendingWrites||!['new','contacted','follow_up'].includes(String(d.data().stage))||String(d.data().assignedToUid??'')!==c.lead.assignedToUid||normalizeIndianMobile(String(d.data().mobile??''))!==normalizeIndianMobile(c.lead.mobile)||userRole==='telecaller'&&d.data().assignedToUid!==actor)continue;const fresh=mapLead(d.id,d.data()),rank=callQueueRank(fresh,Date.now());if(!rank)continue;if(queueTiers.some((k,i)=>i<rank.tier&&!indexedComplete[k]))break;openCallLog(fresh,callingSession&&autoDial&&rank.autoEligible);return;}catch{error='Could not verify the next lead. Refresh before calling.';return;}}const more=queueTiers.find(k=>!indexedComplete[k]);if(!more){callLead=null;callTimer=null;success='No other verified eligible customer is currently in your queue.';return;}if(!await loadMoreCallingQueue(more))return;}callLead=null;callTimer=null;success='More calling leads are available. Load more before continuing.';}finally{queueActionBusy=false;}}
  function setQuickFollowUp(days:number) {
    if(callRetryPending||loggingCall)return;
    const d=new Date();
    d.setHours(12,0,0,0);
    d.setDate(d.getDate()+days);
    nextCallDate=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }

  async function copyLeadMobile(mobile: string) {
    const value = normalizeIndianMobile(mobile);
    if (value.length !== 10) { error = 'This customer mobile number is not a valid 10-digit number.'; return; }
    try {
      await navigator.clipboard.writeText(value);
      copiedMobile = value;
      success = 'Mobile number copied.';
    } catch {
      error = 'Clipboard access was blocked by the browser. Select and copy the number manually.';
    }
  }

  async function saveCallLog(andNext=false) {
    if(!functions||!uid||!callLead||!authorized||loggingCall)return;
    const lead=callLead,operator=uid,prior=pendingLeadCalls.get(lead.id);
    if(prior&&prior.uid!==operator){pendingLeadCalls.delete(lead.id);persistPendingCall();callRetryPending=false;return;}
    const missedCallOutcomes:CallOutcome[]=['no_answer','busy','switched_off'];
    if(!missedCallOutcomes.includes(callOutcome)&&callNotes.trim().length<2){error='Add a short note about the conversation before saving.';return;}
    const leadIsOpen=!['converted','lost'].includes(lead.stage);
    if(!prior&&leadIsOpen&&!nextCallDate){error='Set the next follow-up date before saving. Every open lead must have a next action.';return;}
    if(!prior&&nextCallDate&&nextCallDate<today()){error='The next follow-up date cannot be in the past. Choose today or a future date.';return;}
    if(prior&&(prior.payload.outcome!==callOutcome||prior.payload.notes!==callNotes.trim()||prior.payload.nextFollowUpDate!==nextCallDate||(prior.payload.nextFollowUpTime??'')!==nextCallTime)){error='Retry the earlier call unchanged before recording another.';return;}
    if(!prior&&callTimer&&callTimer.phase!=='ended'){error='End the manual timer before saving.';return;}
    const measured=callTimer?elapsedManualSeconds(callTimer):0,duration=durationEdit??measured;
    if(!prior&&callTimer&&(!Number.isSafeInteger(duration)||duration<0||duration>86400)){error='Enter a valid duration in seconds.';return;}
    const timing:TimedCallPayload|undefined=callTimer&&callTimer.endedAtMs!==null?{phoneDialed:callTimer.phoneDialed,startedAtMs:callTimer.startedAtMs,endedAtMs:callTimer.endedAtMs,measuredDurationSeconds:measured,durationSeconds:duration,durationSource:duration!==measured?'manual_override':'manual_timer',connectedReported:['no_answer','busy','switched_off'].includes(callOutcome)?false:callOutcome==='callback'?connectedReported:true}:undefined;
    const payload:LeadCallPayload=prior?.payload??{leadId:lead.id,requestId:crypto.randomUUID(),expectedStage:lead.stage,expectedFollowUpDate:lead.followUpDate||'',nextFollowUpDate:nextCallDate,outcome:callOutcome,notes:callNotes.trim(),expectedAssignedToUid:lead.assignedToUid,expectedFollowUpAtMs:lead.nextFollowUpAtMs??null,expectedFollowUpPrecision:lead.followUpPrecision??null,nextFollowUpTime:nextCallTime,timing:timing??null};
    pendingLeadCalls.set(lead.id,{uid:operator,payload});persistPendingCall();callRetryPending=true;loggingCall=true;error='';callSaveNotice='';
    try{
      invalidateCallingQueueCache();
      const result=await httpsCallable<LeadCallPayload,{id:string;saved:boolean;replayed:boolean}>(functions,'recordCrmLeadCall')(payload);
      if(!result.data.saved||!result.data.id)throw new Error('Call activity not confirmed.');
      if(uid!==operator||auth?.currentUser?.uid!==operator)return;pendingLeadCalls.delete(lead.id);persistPendingCall();callRetryPending=false;
      statusRefresh++;success='Call activity saved and verified for '+lead.name+'.';lastSavedCallHandoff={uid:operator,leadId:lead.id,name:lead.name,activityId:result.data.id};
      await load();if(uid!==operator)return;
      const refreshedLead=leads.find(item=>item.id===lead.id);
      if(refreshedLead&&selectedLead?.id===lead.id){selectedLead=refreshedLead;await loadLeadTimeline(refreshedLead);}
      callTimer=null;callMiniHistory=[];sessionSeen=[...new Set([...sessionSeen,lead.id])];
      if(andNext){if(crmWorkspaceTab==='call_now'||callingSession){await openFreshNext();if(callLead)callSaveNotice='Saved '+lead.name+'. Next customer: '+callLead.name+'.';}else{const next=workbenchLeads.find(candidate=>candidate.id!==lead.id&&!['converted','lost'].includes(candidate.stage));if(next){openCallLog(next);callSaveNotice='Saved '+lead.name+'. Next customer: '+next.name+'.';}else callLead=null;}}
      else{callLead=null;}
    }catch(e){
      if(uid!==operator||auth?.currentUser?.uid!==operator)return;
      const code=String((e as {code?:string})?.code??'');
      if((!prior&&definitiveRecordError(e))||/failed-precondition/.test(code)){pendingLeadCalls.delete(lead.id);persistPendingCall();callRetryPending=false;}
      error='Unable to save call activity: '+(e instanceof Error?e.message:'Unknown error');
      if(callRetryPending)error+=' Retry unchanged to prevent duplicate records.';
    }finally{if(uid===operator&&auth?.currentUser?.uid===operator)loggingCall=false;}
  }

  async function openPostCallTemplate(){const h=lastSavedCallHandoff;if(!h||!db||!functions||!authorized||h.uid!==uid||auth?.currentUser?.uid!==uid||!['owner','super_admin','manager','telecaller'].includes(userRole)||callDraftDirty()||callRetryPending||loggingCall||queueActionBusy)return;
    const generation=linkedCrmGeneration,role=userRole;queueActionBusy=true;
    try{const d=await getDocFromServer(doc(db,'leads',h.leadId)),current=d.data();
      if(!d.exists()||!current||d.metadata?.fromCache||d.metadata?.hasPendingWrites||!authorized||uid!==h.uid||auth?.currentUser?.uid!==h.uid||role!==userRole||generation!==linkedCrmGeneration||current.lastCallActivityId!==h.activityId||role==='telecaller'&&current.assignedToUid!==h.uid)throw Error('Current saved call changed.');
      // The Inbox's exact server resolver now handles older or missing chats.
      // Do not trust a previous conversation pointer or send any message here.
      if(!findWhatsAppLeadChat(uid,h.leadId,normalizeIndianMobile(String(current.mobile??'')),String(current.assignedToUid??'')))throw Error('Current lead number unavailable');
      lastSavedCallHandoff=null;
    }catch{error='Could not verify the saved CRM contact. Refresh before opening WhatsApp; no message sent.';}finally{queueActionBusy=false;}
  }
  async function openAlertLead(id:string){if(!db)return;const actor=uid;try{const d=await getDocFromServer(doc(db,'leads',id));if(!d.exists()||uid!==actor||auth?.currentUser?.uid!==actor||userRole==='telecaller'&&d.data().assignedToUid!==actor)return;openLeadDetail(mapLead(d.id,d.data()));}catch{error='Reminder lead no longer available.';}}
  const whatsappTemplates = [
    {label:'Product enquiry', text:'Hello {name}, thank you for your interest in Wellwith Sea Buckthorn. I’m happy to help with product details and pricing. What would you like to know?'},
    {label:'Follow-up', text:'Hello {name}, following up on our earlier conversation about Wellwith Sea Buckthorn. Would you like any more information or assistance with your order?'},
    {label:'Order assistance', text:'Hello {name}, we can help you place your Wellwith order. Please let me know if you would like assistance.'}
  ];
  function applyWhatsAppTemplate(template:string) {
    if (!whatsappLead) return;
    whatsappMessage=template.replaceAll('{name}',whatsappLead.name.split(' ')[0] || 'there');
  }
  async function openWhatsApp(lead:Lead) {
    whatsappLead=lead; whatsappMessage=''; whatsappLogs=[]; whatsappLoading=true; error='';
    const pending=pendingRecord('communication',lead.id);communicationRetryType=pending?.payload.eventType??null;if(pending)whatsappMessage=pending.payload.text;
    try {
      const snap=await getDocs(query(collection(db!,'leads',lead.id,'communications'),orderBy('createdAt','desc'),limit(50)));
      whatsappLogs=snap.docs.map(d=>({id:d.id,eventType:String(d.data().eventType??''),message:String(d.data().message??''),createdByName:String(d.data().createdByName??''),createdBy:String(d.data().createdBy??''),createdAt:d.data().createdAt}));
    } catch(e) { error=firebaseErrorMessage(e,'Unable to load WhatsApp communication history.'); }
    finally { whatsappLoading=false; }
  }
  async function recordWhatsAppEvent(eventType:'prepared'|'sent_manual'|'customer_replied') {
    if(!functions||!whatsappLead||!uid||whatsappSaving)return;
    const leadId=whatsappLead.id,operator=uid,text=whatsappMessage.trim(),key=leadRecordKey('communication',leadId);
    if(text.length<2||text.length>2000){error='Enter a WhatsApp record of 2–2,000 characters.';return;}
    const prior=pendingRecord('communication',leadId);
    if(prior&&(prior.payload.eventType!==eventType||prior.payload.text!==text)){error='Retry the previous unchanged record before recording a different outcome.';return;}
    const payload=prior?.payload??{kind:'communication' as const,leadId,requestId:crypto.randomUUID(),text,eventType};
    pendingLeadRecords.set(key,{uid:operator,payload});communicationRetryType=eventType;whatsappSaving=true;error='';
    try {
      invalidateCallingQueueCache();
      const result=await httpsCallable<LeadRecordPayload,{id:string;createdByName:string}>(functions,'appendCrmLeadRecord')(payload);
      if(!result.data.id)throw new Error('Communication record not confirmed.');
      pendingLeadRecords.delete(key);if(uid!==operator||whatsappLead?.id!==leadId)return;
      communicationRetryType=null;
      if(!whatsappLogs.some(item=>item.id===result.data.id))whatsappLogs=[{id:result.data.id,eventType,message:text,createdBy:operator,createdByName:result.data.createdByName,createdAt:new Date()},...whatsappLogs].slice(0,50);
      success=eventType==='prepared'?'WhatsApp message prepared. Delivery is not confirmed.':eventType==='sent_manual'?'Manual send recorded. This is not an API delivery receipt.':'Customer reply recorded manually.';
    }catch(e){if(!prior&&definitiveRecordError(e)){pendingLeadRecords.delete(key);communicationRetryType=null;}error=firebaseErrorMessage(e,'Unable to save WhatsApp communication record.');}
    finally{whatsappSaving=false;}
  }
  function launchWhatsAppChat() {
    if (!whatsappLead || !whatsappMessage.trim()) return;
    const mobile=normalizeIndianMobile(whatsappLead.mobile);
    if (mobile.length!==10) { error='WhatsApp requires a valid 10-digit customer mobile number.'; return; }
    window.open(`https://wa.me/91${mobile}?text=${encodeURIComponent(whatsappMessage.trim())}`,'_blank','noopener,noreferrer');
  }

  function mapHistoryActivity(d: QueryDocumentSnapshot<DocumentData>) {
    return {id:d.id,outcome:String(d.data().outcome??''),notes:String(d.data().notes??''),createdByName:String(d.data().createdByName??''),createdBy:String(d.data().createdBy??''),createdAt:d.data().createdAt,nextFollowUpDate:String(d.data().nextFollowUpDate??''),completedFollowUpDate:String(d.data().completedFollowUpDate??'')};
  }

  async function openCallHistory(lead: Lead) {
    if (!db) return;
    historyLead=lead; historyLoading=true; historyHasMore=false; historyCursor=null; error='';
    activityHistory={...activityHistory,[lead.id]:[]};
    try {
      const snap=await getDocs(query(collection(db!,'leads',lead.id,'activities'),orderBy('createdAt','desc'),limit(HISTORY_PAGE_SIZE)));
      activityHistory={...activityHistory,[lead.id]:snap.docs.map(mapHistoryActivity)};
      historyCursor=snap.docs.length ? snap.docs[snap.docs.length-1] : null;
      historyHasMore=snap.docs.length===HISTORY_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load call history.'; }
    finally { historyLoading=false; }
  }

  async function loadMoreCallHistory() {
    if (!db || !historyLead || !historyCursor || historyLoading || !historyHasMore) return;
    const leadId=historyLead.id; historyLoading=true; error='';
    try {
      const snap=await getDocs(query(collection(db,'leads',leadId,'activities'),orderBy('createdAt','desc'),startAfter(historyCursor),limit(HISTORY_PAGE_SIZE)));
      activityHistory={...activityHistory,[leadId]:[...(activityHistory[leadId]??[]),...snap.docs.map(mapHistoryActivity)]};
      historyCursor=snap.docs.length ? snap.docs[snap.docs.length-1] : historyCursor;
      historyHasMore=snap.docs.length===HISTORY_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load more call history.'; }
    finally { historyLoading=false; }
  }

  async function openAssignmentHistory(lead: Lead) {
    if (!db || !isManagerView) return;
    assignmentHistoryLead=lead; assignmentHistory=[]; assignmentHistoryLoading=true; assignmentHistoryHasMore=false; assignmentHistoryCursor=null; error='';
    try {
      const snap=await getDocs(query(collection(db,'leads',lead.id,'assignmentHistory'),orderBy('changedAt','desc'),limit(ASSIGNMENT_HISTORY_PAGE_SIZE)));
      assignmentHistory=snap.docs.map(d=>({id:d.id,previousAssignedTo:String(d.data().previousAssignedTo??''),previousAssignedToUid:String(d.data().previousAssignedToUid??''),newAssignedTo:String(d.data().newAssignedTo??''),newAssignedToUid:String(d.data().newAssignedToUid??''),reason:String(d.data().reason??''),changedBy:String(d.data().changedBy??''),changedByName:String(d.data().changedByName??''),changedAt:d.data().changedAt}));
      assignmentHistoryCursor=snap.docs.length?snap.docs[snap.docs.length-1]:null;
      assignmentHistoryHasMore=snap.docs.length===ASSIGNMENT_HISTORY_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load assignment history.'; }
    finally { assignmentHistoryLoading=false; }
  }

  async function loadMoreAssignmentHistory() {
    if (!db || !assignmentHistoryLead || !assignmentHistoryCursor || assignmentHistoryLoading || !assignmentHistoryHasMore) return;
    assignmentHistoryLoading=true; error='';
    try {
      const snap=await getDocs(query(collection(db,'leads',assignmentHistoryLead.id,'assignmentHistory'),orderBy('changedAt','desc'),startAfter(assignmentHistoryCursor),limit(ASSIGNMENT_HISTORY_PAGE_SIZE)));
      assignmentHistory=[...assignmentHistory,...snap.docs.map(d=>({id:d.id,previousAssignedTo:String(d.data().previousAssignedTo??''),previousAssignedToUid:String(d.data().previousAssignedToUid??''),newAssignedTo:String(d.data().newAssignedTo??''),newAssignedToUid:String(d.data().newAssignedToUid??''),reason:String(d.data().reason??''),changedBy:String(d.data().changedBy??''),changedByName:String(d.data().changedByName??''),changedAt:d.data().changedAt}))];
      assignmentHistoryCursor=snap.docs.length?snap.docs[snap.docs.length-1]:assignmentHistoryCursor;
      assignmentHistoryHasMore=snap.docs.length===ASSIGNMENT_HISTORY_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load more assignment history.'; }
    finally { assignmentHistoryLoading=false; }
  }

  async function openInternalNotes(lead: Lead) {
    if (!db) return;
    notesLead=lead; internalNotes=[]; internalNoteText=''; notesLoading=true; notesHasMore=false; notesCursor=null; error='';
    const pending=pendingRecord('note',lead.id);noteRetryPending=Boolean(pending);if(pending)internalNoteText=pending.payload.text;
    try {
      const snap=await getDocs(query(collection(db,'leads',lead.id,'internalNotes'),orderBy('createdAt','desc'),limit(NOTES_PAGE_SIZE)));
      internalNotes=snap.docs.map(d=>({id:d.id,text:String(d.data().text??''),createdBy:String(d.data().createdBy??''),createdByName:String(d.data().createdByName??''),createdAt:d.data().createdAt}));
      notesCursor=snap.docs.length ? snap.docs[snap.docs.length-1] : null;
      notesHasMore=snap.docs.length===NOTES_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load internal notes.'; }
    finally { notesLoading=false; }
  }

  async function loadMoreInternalNotes() {
    if (!db || !notesLead || !notesCursor || notesLoading || !notesHasMore) return;
    const leadId=notesLead.id; notesLoading=true; error='';
    try {
      const snap=await getDocs(query(collection(db,'leads',leadId,'internalNotes'),orderBy('createdAt','desc'),startAfter(notesCursor),limit(NOTES_PAGE_SIZE)));
      internalNotes=[...internalNotes,...snap.docs.map(d=>({id:d.id,text:String(d.data().text??''),createdBy:String(d.data().createdBy??''),createdByName:String(d.data().createdByName??''),createdAt:d.data().createdAt}))];
      notesCursor=snap.docs.length ? snap.docs[snap.docs.length-1] : notesCursor;
      notesHasMore=snap.docs.length===NOTES_PAGE_SIZE;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load more internal notes.'; }
    finally { notesLoading=false; }
  }

  function openDuplicateDecision(group: DuplicateGroup) {
    if (!isManagerView) return;
    duplicateDecisionGroup = group;
    duplicateDecision = 'needs_review';
    duplicateDecisionReason = '';
    error = '';
  }

  type DuplicateReviewPayload={requestId:string;key:string;matchType:'mobile'|'email'|'name_pin';signal:string;decision:'separate'|'same_customer'|'needs_review';reason:string;leads:{id:string;leadNo:string;name:string}[]};
  let pendingDuplicateReview=$state<{uid:string;payload:DuplicateReviewPayload}|null>(null);
  async function saveDuplicateDecision(){
    if(savingDuplicateDecision)return;
    if(pendingDuplicateReview){await submitDuplicateReview();return;}
    const group=duplicateDecisionGroup;
    if(!functions||!uid||!isManagerView||!group)return;
    const reason=duplicateDecisionReason.trim();
    if(reason.length<5||reason.length>1000||group.leads.length<2||group.leads.length>20){error='Review 2–20 leads and enter a reason of 5–1,000 characters.';return;}
    pendingDuplicateReview={uid,payload:{requestId:crypto.randomUUID(),key:group.key,matchType:group.matchType,signal:group.signal,decision:duplicateDecision,reason,leads:group.leads.map(l=>({id:l.id,leadNo:l.leadNo,name:l.name}))}};
    await submitDuplicateReview();
  }
  async function submitDuplicateReview(){
    if(savingDuplicateDecision||!pendingDuplicateReview)return;
    if(!functions||!uid||uid!==pendingDuplicateReview.uid||!isManagerView){error='Sign in with the account that started this review.';return;}
    savingDuplicateDecision=true;error='';
    try{
      invalidateCallingQueueCache();
      const submit=httpsCallable<DuplicateReviewPayload,{saved:boolean;count:number}>(functions,'recordCrmDuplicateReview');
      const r=(await submit($state.snapshot(pendingDuplicateReview.payload))).data;
      if(!r?.saved)throw new Error('Duplicate review confirmation unavailable.');
      pendingDuplicateReview=null;duplicateDecisionGroup=null;duplicateDecisionReason='';
      success=`Duplicate review decision recorded on all ${r.count} lead records.`;
      if(duplicateReviewAuditLoaded)await loadDuplicateReviewAudit();
    }catch(e){
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists','functions/permission-denied','functions/unauthenticated'].includes(code??'')){pendingDuplicateReview=null;error=e instanceof Error?e.message:'Review not recorded. Refresh the leads.';}
      else error='Review outcome not confirmed. Retry the same decision without leaving this dialog.';
    }finally{savingDuplicateDecision=false;}
  }
  async function saveInternalNote() {
    if(!functions||!notesLead||!uid||savingInternalNote)return;
    const leadId=notesLead.id,operator=uid,text=internalNoteText.trim(),key=leadRecordKey('note',leadId);
    if(text.length<2){error='Enter an internal note of at least 2 characters.';return;}
    if(text.length>1500){error='Internal notes are limited to 1,500 characters.';return;}
    const prior=pendingRecord('note',leadId);
    if(prior&&prior.payload.text!==text){error='Retry the previous unchanged note before adding a different note.';return;}
    const payload=prior?.payload??{kind:'note' as const,leadId,requestId:crypto.randomUUID(),text};
    pendingLeadRecords.set(key,{uid:operator,payload});noteRetryPending=true;savingInternalNote=true;error='';
    try {
      invalidateCallingQueueCache();
      const result=await httpsCallable<LeadRecordPayload,{id:string;createdByName:string}>(functions,'appendCrmLeadRecord')(payload);
      if(!result.data.id)throw new Error('Note save not confirmed.');
      pendingLeadRecords.delete(key);if(uid!==operator||notesLead?.id!==leadId)return;
      if(!internalNotes.some(item=>item.id===result.data.id))internalNotes=[{id:result.data.id,text,createdBy:operator,createdByName:result.data.createdByName,createdAt:new Date()},...internalNotes];
      noteRetryPending=false;internalNoteText='';success='Internal note added.';
    }catch(e){if(!prior&&definitiveRecordError(e)){pendingLeadRecords.delete(key);noteRetryPending=false;}error=e instanceof Error?e.message:'Unable to save internal note.';}
    finally{savingInternalNote=false;}
  }

  function formatTimestamp(value: unknown): string {
    const seconds=timestampValue(value); if (!seconds) return 'Time unavailable';
    return new Date(seconds*1000).toLocaleString('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  }
  const isManagerView = $derived(['super_admin','owner','manager','marketing'].includes(userRole));
  const managerUnassignedLeads = $derived(openLeads.filter(l => !l.assignedToUid));
  const managerUpcoming7Days = $derived(openLeads.filter(l => l.followUpDate > today() && l.followUpDate <= (() => { const d=new Date(`${today()}T12:00:00`); d.setDate(d.getDate()+7); return calendarDateKey(d); })()));
  // Accountability is derived from the existing lead owner and follow-up fields;
  // it deliberately does not infer completion from a call attempt or add new writes.
  const followUpAccountability = $derived((() => {
    const groups = new Map<string, { uid:string; name:string; open:number; overdue:number; dueToday:number; unscheduled:number; upcoming:number }>();
    for (const lead of openLeads) {
      const uid = lead.assignedToUid || '__unassigned__';
      const row = groups.get(uid) || { uid, name:lead.assignedTo || 'Unassigned', open:0, overdue:0, dueToday:0, unscheduled:0, upcoming:0 };
      row.open += 1;
      if (!lead.followUpDate) row.unscheduled += 1;
      else if (lead.followUpDate < today()) row.overdue += 1;
      else if (lead.followUpDate === today()) row.dueToday += 1;
      else row.upcoming += 1;
      groups.set(uid,row);
    }
    return [...groups.values()].sort((a,b) => b.overdue-a.overdue || b.dueToday-a.dueToday || b.unscheduled-a.unscheduled || a.name.localeCompare(b.name));
  })());
  // Lead ageing is a transparent operational view, not a configurable SLA.
  // Age is measured from last contact, falling back to creation time.
  const managerLeadAgeing = $derived((() => {
    const rows = openLeads.map(lead => ({ lead, days: leadAgeDays(lead) }))
      .filter(row => row.days >= 7)
      .sort((a,b) => b.days-a.days || (a.lead.priority==='high'?-1:0) - (b.lead.priority==='high'?-1:0));
    return {
      rows: rows.slice(0,50),
      sevenToThirteen: rows.filter(row=>row.days>=7 && row.days<14).length,
      fourteenToTwentyNine: rows.filter(row=>row.days>=14 && row.days<30).length,
      thirtyPlus: rows.filter(row=>row.days>=30).length,
      total: rows.length
    };
  })());
  const managerNewToday = $derived(leads.filter(l => timestampDateKey(l.createdAt) === today()).length);
  const managerConvertedToday = $derived(leads.filter(l => l.stage === 'converted' && timestampDateKey(l.convertedAt) === today()).length);
  const managerReviewLeads = $derived([...overdueLeads, ...escalationLeads.filter(l => !overdueLeads.some(o => o.id === l.id))].slice(0,8));
  const reportCalls = $derived(dailyCalls.filter(c => timestampDateKey(c.createdAt) === dailyReportDate).sort((a,b) => timestampValue(b.createdAt)-timestampValue(a.createdAt)));
  const reportCallCount = $derived(reportCalls.length);
  const reportUniqueLeads = $derived(new Set(reportCalls.map(c=>c.leadId)).size);
  const reportPositiveCalls = $derived(reportCalls.filter(c=>['answered','interested','callback'].includes(c.outcome)).length);
  const reportCompletedFollowUps = $derived(reportCalls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate <= dailyReportDate).length);
  const reportSales = $derived(dailySales.filter(s=>timestampDateKey(s.createdAt)===dailyReportDate));
  const reportRevenue = $derived(reportSales.reduce((sum,s)=>sum+s.total,0));
  const reportDispatched = $derived(reportSales.filter(s=>s.dispatched).length);
  const followUpEffectivenessRows = $derived((() => {
    const staffIds=[...new Set(reportCalls.map(c=>c.createdBy || 'unknown'))];
    return staffIds.map(staffUid => {
      const calls=reportCalls.filter(c=>(c.createdBy || 'unknown')===staffUid);
      const uniqueLeadIds=[...new Set(calls.map(c=>c.leadId))];
      const leadsWithCompletedFollowUp=[...new Set(calls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate<=dailyReportDate).map(c=>c.leadId))];
      const convertedAfterFollowUp=leadsWithCompletedFollowUp.filter(id=>leads.find(l=>l.id===id)?.stage==='converted').length;
      return {staffUid,name:calls[0]?.createdByName || calls[0]?.assignedTo || 'Unknown staff',calls:calls.length,uniqueLeads:uniqueLeadIds.length,followUpsSet:calls.filter(c=>Boolean(c.nextFollowUpDate)).length,followUpsCompleted:calls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate<=dailyReportDate).length,positive:calls.filter(c=>['answered','interested','callback'].includes(c.outcome)).length,convertedAfterFollowUp};
    }).sort((a,b)=>b.followUpsCompleted-a.followUpsCompleted || b.calls-a.calls);
  })());
  const followUpCompletionTotal = $derived(reportCalls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate<=dailyReportDate).length);
  const followUpSetTotal = $derived(reportCalls.filter(c=>Boolean(c.nextFollowUpDate)).length);
  const followUpConvertedLeadCount = $derived(new Set(reportCalls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate<=dailyReportDate && leads.find(l=>l.id===c.leadId)?.stage==='converted').map(c=>c.leadId)).size);
  function exportFollowUpEffectivenessCsv() {
    const rows=[['Activity date',dailyReportDate],[],['Telecaller','Calls','Unique leads called','Follow-ups scheduled','Follow-ups completed','Positive outcomes','Leads currently converted after completed follow-up'],...followUpEffectivenessRows.map(r=>[r.name,r.calls,r.uniqueLeads,r.followUpsSet,r.followUpsCompleted,r.positive,r.convertedAfterFollowUp])];
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-follow-up-effectiveness-${dailyReportDate}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  // Daily targets are transparent baseline operating targets, not historical averages.
  // Calls are credited to the staff member who logged the activity; online orders are
  // credited to the lead's assigned telecaller. Conversion count is omitted because
  // the current lead schema does not retain a reliable convertedAt timestamp.
  const DAILY_TARGETS = DEFAULT_DAILY_TARGETS;
  const dailyTargetRows = $derived((isManagerView ? [...new Set([...leads.map(l=>l.assignedToUid), ...dailySales.map(s=>s.assignedToUid)].filter(Boolean))] : [uid]).map(staffUid => {
    const staffLeads=leads.filter(l=>l.assignedToUid===staffUid);
    const staffCalls=reportCalls.filter(c=>c.createdBy===staffUid);
    const staffSales=reportSales.filter(s=>s.assignedToUid===staffUid);
    const calls=staffCalls.length;
    const positive=staffCalls.filter(c=>['answered','interested','callback'].includes(c.outcome)).length;
    const followUps=staffCalls.filter(c=>c.completedFollowUpDate && c.completedFollowUpDate<=dailyReportDate).length;
    const orders=staffSales.length;
    const targets=dailyTargets[staffUid] ?? DEFAULT_DAILY_TARGETS;
    const achievement=Math.round(([calls/targets.calls,positive/targets.positive,followUps/targets.followUps,orders/targets.onlineOrders].reduce((a,v)=>a+Math.min(v,1),0)/4)*100);
    return {staffUid,name:staffLeads[0]?.assignedTo || staffCalls[0]?.createdByName || 'Telecaller',calls,positive,followUps,orders,achievement,targets};
  }).sort((a,b)=>b.achievement-a.achievement));
  function editDailyTarget(staffUid: string) {
    if (!isManagerView) return;
    targetEditUid=staffUid; targetDraft={...(dailyTargets[staffUid] ?? DEFAULT_DAILY_TARGETS)}; error='';
  }

  async function saveDailyTarget() {
    if (!functions || !isManagerView || !targetEditUid || savingDailyTarget) return;
    const values=[targetDraft.calls,targetDraft.positive,targetDraft.followUps,targetDraft.onlineOrders];
    if (values.some(v=>!Number.isInteger(v) || v<1 || v>10000)) { error='Each target must be a whole number between 1 and 10,000.'; return; }
    savingDailyTarget=true; error='';
    try {
      const staffUid=targetEditUid, targets={...targetDraft};
      invalidateCallingQueueCache();
      const result=await httpsCallable<typeof targets & {staffUid:string},{saved:boolean}>(functions,'saveCrmDailyTarget')({staffUid,...targets});
      if (!result.data.saved) throw new Error('Unable to confirm saved daily targets.');
      dailyTargets={...dailyTargets,[staffUid]:targets};
      targetEditUid=''; success='Daily targets saved.';
    } catch(e) { error=e instanceof Error?e.message:'Unable to save daily targets.'; }
    finally { savingDailyTarget=false; }
  }

  function exportDailyReportCsv() {
    const rows:(string|number)[][]=[['Activity date','Lead','Lead number','Mobile','Telecaller','Outcome','Notes','Follow-up completed','Next follow-up'],...reportCalls.map(c=>[dailyReportDate,c.leadName,c.leadNo,c.mobile,c.assignedTo,c.outcome,c.notes,c.completedFollowUpDate?'Yes':'No',c.nextFollowUpDate])];
    rows.push([],['Attributed online sales', 'Invoice','Lead','Telecaller','Amount','Dispatched']);
    for (const sale of reportSales) rows.push([dailyReportDate,sale.invoiceNo,sale.leadName,sale.assignedTo,sale.total,sale.dispatched?'Yes':'No']);
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-daily-activity-${dailyReportDate}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  const totalCalls = $derived(leads.reduce((sum,l)=>sum+Number(l.callCount||0),0));
  const positiveLeads = $derived(leads.filter(l=>['answered','interested','callback'].includes(String(l.lastCallOutcome||''))).length);
  const convertedLeads = $derived(leads.filter(l=>l.stage==='converted').length);
  const actualOrders = $derived(leads.reduce((sum,l)=>sum+(billedByLead[l.id]?.orders ?? 0),0));
  const actualRevenue = $derived(leads.reduce((sum,l)=>sum+(billedByLead[l.id]?.revenue ?? 0),0));
  const dispatchedOrders = $derived(leads.reduce((sum,l)=>sum+(billedByLead[l.id]?.dispatched ?? 0),0));
  const conversationRate = $derived(leads.length ? Math.round(positiveLeads/leads.length*100) : 0);
  const leadConversionRate = $derived(leads.length ? Math.round(convertedLeads/leads.length*100) : 0);
  const combinedScore = $derived(Math.round((Math.min(totalCalls/Math.max(leads.length*3,1),1)*20) + (conversationRate/100*20) + (leadConversionRate/100*25) + (Math.min(actualRevenue/Math.max(leads.length*1000,1),1)*25) + (leads.length ? dispatchedOrders/Math.max(actualOrders,1)*10 : 0)));
  const telecallerPerformance = $derived([...new Set(leads.map(l=>l.assignedToUid || 'unassigned'))].map(staffUid => {
    const staffLeads=leads.filter(l=>(l.assignedToUid || 'unassigned')===staffUid);
    const calls=staffLeads.reduce((sum,l)=>sum+Number(l.callCount||0),0);
    const positive=staffLeads.filter(l=>['answered','interested','callback'].includes(String(l.lastCallOutcome||''))).length;
    const converted=staffLeads.filter(l=>l.stage==='converted').length;
    const staffSales=dailySales.filter(s=>s.assignedToUid===staffUid);
    const orders=staffSales.length;
    const revenue=staffSales.reduce((sum,s)=>sum+s.total,0);
    const dispatched=staffSales.filter(s=>s.dispatched).length;
    const activity=Math.min(calls/Math.max(staffLeads.length*3,1),1)*20;
    const conversation=(staffLeads.length?positive/staffLeads.length:0)*20;
    const conversion=(staffLeads.length?converted/staffLeads.length:0)*25;
    const sales=Math.min(revenue/Math.max(staffLeads.length*1000,1),1)*25;
    const dispatch=orders?dispatched/orders*10:0;
    const score=Math.round(activity+conversation+conversion+sales+dispatch);
    return {staffUid, name:staffLeads[0]?.assignedTo || (staffUid==='unassigned'?'Unassigned':'Staff'), leads:staffLeads.length, calls, positive, converted, orders, revenue, dispatched, score};
  }).sort((a,b)=>b.score-a.score));


  // Source analytics use a lead-creation cohort. Sales and dispatch values are
  // lifetime-to-date for leads in that cohort, not transactions limited to dates.
  const teamAssignedTotal = $derived(openLeads.length - managerUnassignedLeads.length);
  const teamAverageLoad = $derived(telecallerPerformance.length
    ? Math.round(teamAssignedTotal / telecallerPerformance.length) : 0);
  const teamHighestLoad = $derived(telecallerPerformance.length
    ? Math.max(...telecallerPerformance.map(staff => staff.leads)) : 0);
  const teamLowestLoad = $derived(telecallerPerformance.length
    ? Math.min(...telecallerPerformance.map(staff => staff.leads)) : 0);
  const analyticsDateValid = $derived(Boolean(analyticsStart && analyticsEnd && analyticsStart <= analyticsEnd));
  const analyticsLeads = $derived(analyticsDateValid ? leads.filter(l => { const created=timestampDateKey(l.createdAt); return created && created >= analyticsStart && created <= analyticsEnd; }) : []);
  const sourcePerformance = $derived(sources.map(source => {
    const sourceLeads = analyticsLeads.filter(l => l.source === source);
    const contacted = sourceLeads.filter(l => Number(l.callCount || 0) > 0 || l.stage !== 'new').length;
    const converted = sourceLeads.filter(l => l.stage === 'converted').length;
    const orders = sourceLeads.reduce((sum,l) => sum + (billedByLead[l.id]?.orders ?? 0), 0);
    const revenue = sourceLeads.reduce((sum,l) => sum + (billedByLead[l.id]?.revenue ?? 0), 0);
    const dispatched = sourceLeads.reduce((sum,l) => sum + (billedByLead[l.id]?.dispatched ?? 0), 0);
    return { source, leads:sourceLeads.length, contacted, converted, conversionRate:sourceLeads.length ? Math.round(converted/sourceLeads.length*100) : 0, orders, revenue, dispatched };
  }).filter(row => row.leads > 0).sort((a,b) => b.revenue-a.revenue || b.converted-a.converted || b.leads-a.leads));
  const sourceTotals = $derived(sourcePerformance.reduce((a,row) => ({ leads:a.leads+row.leads, contacted:a.contacted+row.contacted, converted:a.converted+row.converted, orders:a.orders+row.orders, revenue:a.revenue+row.revenue, dispatched:a.dispatched+row.dispatched }), {leads:0,contacted:0,converted:0,orders:0,revenue:0,dispatched:0}));
  const overallFunnel = $derived([
    { label:'Leads captured', value:sourceTotals.leads },
    { label:'Contacted', value:sourceTotals.contacted },
    { label:'Converted', value:sourceTotals.converted },
    { label:'Online orders', value:sourceTotals.orders },
    { label:'Dispatched', value:sourceTotals.dispatched }
  ]);
  const qualityStageRows = $derived((['new','contacted','follow_up','converted','lost'] as Stage[]).map(stage => ({stage,label:stageName(stage),count:analyticsLeads.filter(l=>l.stage===stage).length})).filter(r=>r.count>0));
  const lostReasonRows = $derived((() => { const grouped=new Map<string,number>(); for (const lead of analyticsLeads.filter(l=>l.stage==='lost')) { const reason=(lead.lostReason||'not_recorded').trim().replaceAll('_',' '); grouped.set(reason,(grouped.get(reason)||0)+1); } return [...grouped.entries()].map(([reason,count])=>({reason,count,share:analyticsLeads.filter(l=>l.stage==='lost').length?Math.round(count/analyticsLeads.filter(l=>l.stage==='lost').length*100):0})).sort((a,b)=>b.count-a.count); })());
  const lostLeadCount = $derived(analyticsLeads.filter(l=>l.stage==='lost').length);
  const openLeadCount = $derived(analyticsLeads.filter(l=>!['converted','lost'].includes(l.stage)).length);
  const qualityConversionRate = $derived(analyticsLeads.length?Math.round(analyticsLeads.filter(l=>l.stage==='converted').length/analyticsLeads.length*100):0);
  function exportLeadQualityCsv() {
    const rows=[['Metric','Value'],['Cohort start',analyticsStart],['Cohort end',analyticsEnd],['Total leads',analyticsLeads.length],['Converted',analyticsLeads.filter(l=>l.stage==='converted').length],['Lost',lostLeadCount],['Open',openLeadCount],['Conversion rate',`${qualityConversionRate}%`],[],['Lost reason','Count','Share of lost leads'],...lostReasonRows.map(r=>[r.reason,r.count,`${r.share}%`]),[],['Pipeline stage','Count'],...qualityStageRows.map(r=>[r.label,r.count])];
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n'); const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-lead-quality-${analyticsStart}-to-${analyticsEnd}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  function setAnalyticsPeriod(days: number) {
    const end=today(); const d=new Date(`${end}T12:00:00`); d.setDate(d.getDate()-(days-1));
    analyticsStart=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); analyticsEnd=end;
  }
  function exportSourceAnalyticsCsv() {
    if (!analyticsDateValid || !sourcePerformance.length) return;
    const headers=['Lead source','Leads captured','Contacted','Converted','Conversion rate','Online orders (lifetime)','Attributed revenue (lifetime)','Dispatched (lifetime)'];
    const rows=sourcePerformance.map(r=>[r.source,r.leads,r.contacted,r.converted,`${r.conversionRate}%`,r.orders,r.revenue,r.dispatched]);
    rows.push(['TOTAL',sourceTotals.leads,sourceTotals.contacted,sourceTotals.converted,`${sourceTotals.leads?Math.round(sourceTotals.converted/sourceTotals.leads*100):0}%`,sourceTotals.orders,sourceTotals.revenue,sourceTotals.dispatched]);
    const csv=[headers,...rows].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-source-analytics-${analyticsStart}-to-${analyticsEnd}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  function firebaseErrorMessage(e: unknown, fallback: string): string {
    const err = e as { code?: unknown; message?: unknown };
    const code = typeof err?.code === 'string' ? err.code : '';
    const message = typeof err?.message === 'string' ? err.message : '';
    return [code, message || fallback].filter(Boolean).join(': ');
  }

  async function reassignLead(l: Lead) {
    if (!isManagerView || !db) return;
    if(pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||pendingSingleAssignment||singleAssignmentBlocked||pendingBulkAssignment||bulkAssignmentBlocked||savingBulkAssignment){error='Resolve the saved transfer before starting another.';return;}
    error = ''; success = ''; loadingAssignableStaff = true;
    assignableStaff = [];
    try {
      // Spark-compatible: read only active telecaller profiles through a
      // role-constrained Firestore query. Rules separately restrict this list
      // operation to authorised CRM managers and telecaller documents.
      const staffSnap = await getDocs(query(
        collection(db, 'users'),
        where('role', '==', 'telecaller'),
        where('status', '==', 'active'),
        limit(250)
      ));
      assignableStaff = staffSnap.docs.map(d => ({
        uid: d.id,
        name: String(d.data().displayName || d.data().name || d.data().email || 'Telecaller'),
        email: String(d.data().email || '')
      })).sort((a, b) => a.name.localeCompare(b.name));
      selectedStaffUid = l.assignedToUid || '';
      reassignmentReason = '';
      reassignLeadTarget = l;
      if (!assignableStaff.length) error = 'No active telecaller accounts were found. Check that staff profiles have role “telecaller” and status “active”.';
    } catch (e) {
      error = firebaseErrorMessage(e, 'Unable to load telecaller list.');
    } finally { loadingAssignableStaff = false; }
  }

  async function confirmReassignment() {
    if(pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||savingReassignment||singleAssignmentBlocked||pendingBulkAssignment||bulkAssignmentBlocked||savingBulkAssignment)return;
    if(pendingSingleAssignment){await submitSingleAssignment();return;}
    if(!functions||!uid||auth?.currentUser?.uid!==uid||!isManagerView||!reassignLeadTarget||!selectedStaffUid||reassignmentReason.trim().length<3)return;
    const staff=assignableStaff.find(s=>s.uid===selectedStaffUid);
    if(!staff||staff.uid===reassignLeadTarget.assignedToUid){error='Select a different active telecaller.';return;}
    const lead=reassignLeadTarget;
    const marker:PendingSingleAssignment={uid,payload:{requestId:crypto.randomUUID(),mode:'single',assigneeUid:staff.uid,reason:reassignmentReason.trim(),targets:[{id:lead.id,previousUid:lead.assignedToUid||'',previousName:lead.assignedTo||''}]}};
    try{sessionStorage.setItem(singleAssignmentKey(uid),JSON.stringify(marker));pendingSingleAssignment=marker;}catch{error='Cannot safely save the transfer request in this tab. No transfer was sent.';return;}
    await submitSingleAssignment();
  }
  async function submitSingleAssignment(){
    const marker=pendingSingleAssignment;
    if(!marker||pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||savingReassignment||singleAssignmentBlocked||!functions||!uid||auth?.currentUser?.uid!==uid||uid!==marker.uid||!isManagerView)return;
    const payload=$state.snapshot(marker.payload);
    savingReassignment=true;error='';success='';
    try{
      invalidateCallingQueueCache();
      const result=await httpsCallable<SingleAssignmentRequest,{count:number;replayed:boolean}>(functions,'reassignSingleCrmLead')(payload);
      if(result.data.count!==1)throw new Error('Transfer not confirmed.');
      if(auth?.currentUser?.uid!==marker.uid)return;
      clearSingleAssignment(marker.uid);reassignLeadTarget=null;success='Lead reassigned. Transfer history recorded.';await load();
    }catch(e){
      if(auth?.currentUser?.uid!==marker.uid)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found'].includes(code??'')){
        try{clearSingleAssignment(marker.uid);reassignLeadTarget=null;await load();}catch{singleAssignmentBlocked=true;}
        error=firebaseErrorMessage(e,'Transfer was not applied. Refresh and review.');
      }else error='Transfer outcome not confirmed. Retry the same saved request.';
    }finally{savingReassignment=false;}
  }

  function toggleLeadSelection(leadId: string, checked: boolean) {
    selectedLeadIds = checked
      ? [...new Set([...selectedLeadIds, leadId])]
      : selectedLeadIds.filter(id => id !== leadId);
  }

  function toggleVisibleLeadSelection(checked: boolean) {
    const visibleIds = workbenchLeads.map(l => l.id);
    selectedLeadIds = checked
      ? [...new Set([...selectedLeadIds, ...visibleIds])]
      : selectedLeadIds.filter(id => !visibleIds.includes(id));
  }

  // Existing snapshot workload and target order, with per-item callable receipts.
  // A fresh assigned/closed/missing lead is skipped; a definite error stops
  // at the same prefix as before. No all-or-none batch, no new queue scan.
  async function autoDistributeUnassignedLeads() {
    if(!db||!functions||!uid||auth?.currentUser?.uid!==uid||!isManagerView||autoDistributing||autoAssignmentBlocked||pendingSingleAssignment||singleAssignmentBlocked||pendingBulkAssignment||bulkAssignmentBlocked||savingBulkAssignment||savingReassignment)return;
    if(pendingAutoAssignment){await resumeAutoAssignment();return;}
    const owner=uid;
    const targets=[...managerUnassignedLeads].sort((a,b)=>(a.priority==='high'?0:a.priority==='normal'?1:2)-(b.priority==='high'?0:b.priority==='normal'?1:2)||String(a.createdAt??'').localeCompare(String(b.createdAt??'')));
    if(!targets.length){success='There are no unassigned open leads to distribute.';return;}
    if(targets.length>200){error='There are more than 200 unassigned leads. Distribute the queue in smaller batches by assigning some leads manually first.';return;}
    autoDistributing=true;error='';success='';
    try{
      const staffSnap=await getDocs(query(collection(db,'users'),where('role','==','telecaller'),where('status','==','active'),limit(250)));
      if(auth?.currentUser?.uid!==owner||uid!==owner)return;
      const staff=staffSnap.docs.map(d=>({uid:d.id,name:String(d.data().displayName||d.data().name||d.data().email||'Telecaller'),load:leads.filter(l=>l.assignedToUid===d.id&&!['converted','lost'].includes(l.stage)).length})).sort((a,b)=>a.name.localeCompare(b.name));
      if(!staff.length)throw new Error('No active telecallers found. Check staff role and active status.');
      const task:PendingAutoAssignment={uid:owner,targets:targets.map(l=>({id:l.id,leadNo:l.leadNo,requestId:crypto.randomUUID()})),staff,next:0,completed:0,skipped:0,inFlightUid:''};
      saveAutoMarker(task);
    }catch(e){if(auth?.currentUser?.uid===owner)error=firebaseErrorMessage(e,'Unable to prepare automatic distribution. No assignments were sent.');return;}
    finally{autoDistributing=false;}
    await resumeAutoAssignment();
  }
  async function resumeAutoAssignment(){
    const saved=pendingAutoAssignment;
    if(!saved||autoAssignmentBlocked||autoDistributing||pendingSingleAssignment||singleAssignmentBlocked||pendingBulkAssignment||bulkAssignmentBlocked||savingBulkAssignment||savingReassignment||!functions||!uid||auth?.currentUser?.uid!==uid||saved.uid!==uid||!isManagerView)return;
    const task=$state.snapshot(saved);
    invalidateCallingQueueCache();
      const callable=httpsCallable<{leadId:string;assigneeUid:string;requestId:string},{assigned:boolean;replayed:boolean}>(functions,'assignUnassignedCrmLead');
    autoDistributing=true;error='';success='';
    try{
      while(task.next<task.targets.length){
        if(auth?.currentUser?.uid!==task.uid)return;
        const target=task.targets[task.next];
        if(!task.inFlightUid){
          task.inFlightUid=[...task.staff].sort((a,b)=>a.load-b.load||a.name.localeCompare(b.name))[0].uid;
          try{saveAutoMarker(task);}catch{error='Cannot safely save distribution progress. No next assignment was sent.';return;}
        }
        try{
          const result=await callable({leadId:target.id,assigneeUid:task.inFlightUid,requestId:target.requestId});
          if(typeof result.data?.assigned!=='boolean')throw new Error('Assignment not confirmed.');
          if(auth?.currentUser?.uid!==task.uid)return;
          const advanced:PendingAutoAssignment={...task,staff:task.staff.map(x=>({...x,load:x.uid===task.inFlightUid&&result.data.assigned?x.load+1:x.load})),next:task.next+1,completed:task.completed+(result.data.assigned?1:0),skipped:task.skipped+(result.data.assigned?0:1),inFlightUid:''};
          try{saveAutoMarker(advanced);}catch{error='Assignment outcome confirmed but progress was not saved. Retry the same saved request.';return;}
          Object.assign(task,advanced);
        }catch(e){
          if(auth?.currentUser?.uid!==task.uid)return;
          const code=String((e as {code?:string})?.code??'');
          await load();if(auth?.currentUser?.uid!==task.uid)return;
          if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code)){
            try{clearAutoMarker(task.uid);}catch{autoAssignmentBlocked=true;}
            error='Distribution stopped at '+target.leadNo+'. '+task.completed+' assigned, '+task.skipped+' skipped. '+firebaseErrorMessage(e,'Review the remaining queue.');
          }else{error='Distribution outcome not confirmed at '+target.leadNo+'. '+task.completed+' assigned, '+task.skipped+' skipped. Retry the saved request.';}
          return;
        }
      }
      if(auth?.currentUser?.uid!==task.uid)return;
      try{clearAutoMarker(task.uid);}catch{autoAssignmentBlocked=true;error='Distribution confirmed but saved marker could not be cleared. Review the assignment history.';return;}
      showAutoAssignPreview=false;
      await load();if(auth?.currentUser?.uid!==task.uid)return;
      success=task.completed+' unassigned lead'+(task.completed===1?'':'s')+' distributed across '+task.staff.length+' active telecaller'+(task.staff.length===1?'':'s')+(task.skipped?'; '+task.skipped+' already assigned or closed leads were skipped':'')+'.';
    }finally{autoDistributing=false;}
  }

  async function openBulkAssignment() {
    if(pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||pendingSingleAssignment||singleAssignmentBlocked||pendingBulkAssignment||bulkAssignmentBlocked||savingReassignment){error='Resolve the saved transfer before starting another.';return;}
    if (!isManagerView || !db || !selectedLeadIds.length) return;
    error = ''; success = ''; loadingAssignableStaff = true; assignableStaff = [];
    try {
      const staffSnap = await getDocs(query(collection(db, 'users'), where('role', '==', 'telecaller'), where('status', '==', 'active'), limit(250)));
      assignableStaff = staffSnap.docs.map(d => ({ uid:d.id, name:String(d.data().displayName || d.data().name || d.data().email || 'Telecaller'), email:String(d.data().email || '') })).sort((a,b)=>a.name.localeCompare(b.name));
      bulkAssignUid = ''; bulkAssignReason = ''; bulkAssignOpen = true;
      if (!assignableStaff.length) error = 'No active telecaller accounts were found. Check staff role and status.';
    } catch (e) { error = firebaseErrorMessage(e, 'Unable to load telecaller list.'); }
    finally { loadingAssignableStaff = false; }
  }

  async function confirmBulkAssignment(){
    if(pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||savingBulkAssignment||bulkAssignmentBlocked||pendingSingleAssignment||singleAssignmentBlocked||savingReassignment)return;
    if(pendingBulkAssignment){await resumeBulkAssignment();return;}
    if(!functions||!uid||auth?.currentUser?.uid!==uid||!isManagerView||!bulkAssignUid||bulkAssignReason.trim().length<3||!selectedLeadIds.length)return;
    if(selectedLeadIds.length>200){error='Select no more than 200 leads per operation.';return;}
    const staff=assignableStaff.find(s=>s.uid===bulkAssignUid);
    if(!staff){error='Choose an active telecaller.';return;}
    const targets=leads.filter(l=>selectedLeadIds.includes(l.id)&&l.assignedToUid!==staff.uid);
    if(!targets.length){error='All selected leads are already assigned to this telecaller.';return;}
    const reason='Bulk transfer: '+bulkAssignReason.trim();
    if(reason.length>500){error='Transfer reason must fit within 500 characters including the bulk prefix.';return;}
    const marker:PendingBulkAssignment={uid,assigneeUid:staff.uid,reason,next:0,targets:targets.map(l=>({leadNo:l.leadNo,id:l.id,previousUid:l.assignedToUid||'',previousName:l.assignedTo||'',requestId:crypto.randomUUID()}))};
    try{saveBulkMarker(marker);}catch{error='Cannot safely save this transfer request in the tab. No transfers were sent.';return;}
    await resumeBulkAssignment();
  }
  async function resumeBulkAssignment(){
    const saved=pendingBulkAssignment;
    if(!saved||pendingAutoAssignment||autoAssignmentBlocked||autoDistributing||bulkAssignmentBlocked||savingBulkAssignment||savingReassignment||pendingSingleAssignment||singleAssignmentBlocked||!functions||!uid||auth?.currentUser?.uid!==uid||uid!==saved.uid||!isManagerView)return;
    const task=$state.snapshot(saved);
    invalidateCallingQueueCache();
      const caller=httpsCallable<SingleAssignmentRequest,{count:number;replayed:boolean}>(functions,'reassignSingleCrmLead');
    savingBulkAssignment=true;error='';success='';
    try{
      while(task.next<task.targets.length){
        if(auth?.currentUser?.uid!==task.uid)return;
        const target=task.targets[task.next];
        try{
          const res=await caller({mode:'single',requestId:target.requestId,assigneeUid:task.assigneeUid,reason:task.reason,targets:[{id:target.id,previousUid:target.previousUid,previousName:target.previousName}]});
          if(res.data.count!==1)throw new Error('Transfer not confirmed.');
        }catch(e){
          if(auth?.currentUser?.uid!==task.uid)return;
          selectedLeadIds=task.targets.slice(task.next).map(t=>t.id);
          await load();
          if(auth?.currentUser?.uid!==task.uid)return;
          const code=(e as {code?:string})?.code;
          if(['functions/invalid-argument','functions/failed-precondition','functions/not-found'].includes(code??'')){
            try{clearBulkMarker(task.uid);}catch{bulkAssignmentBlocked=true;}
            error='Stopped at '+target.leadNo+'. '+task.next+' transfer(s) succeeded; remaining selections were not changed. '+firebaseErrorMessage(e,'Review the current lead details.');
          }else{
            error='Transfer outcome not confirmed at '+target.leadNo+'. '+task.next+' transfer(s) confirmed. Retry the saved request to continue.';
          }
          return;
        }
        if(auth?.currentUser?.uid!==task.uid)return;
        const advanced={...task,next:task.next+1};
        try{saveBulkMarker(advanced);}catch{error='Transfer confirmed but progress could not be saved. Retry the same saved request.';return;}
        task.next=advanced.next;
        selectedLeadIds=task.targets.slice(task.next).map(t=>t.id);
      }
      clearBulkMarker(task.uid);bulkAssignOpen=false;
      await load();if(auth?.currentUser?.uid===task.uid)success=task.next+' lead(s) assigned. Individual transfer history recorded.';
    }catch(e){if(auth?.currentUser?.uid===task.uid)error='Bulk transfer paused. Retry the same saved request.';}
    finally{savingBulkAssignment=false;}
  }

  function openBulkCorrection() {
    if (!isCorrectionManager || !selectedLeadIds.length) return;
    if (selectedLeadIds.length > 200) { error = 'Select no more than 200 leads per correction operation.'; return; }
    error = ''; success = ''; bulkCorrectionResult = '';
    bulkCorrectionReason = '';
    bulkCorrectionSourceEnabled = false;
    bulkCorrectionPriorityEnabled = false;
    bulkCorrectionFollowUpEnabled = false;
    bulkCorrectionStageEnabled = false;
    bulkCorrectionSource = 'WhatsApp';
    bulkCorrectionPriority = 'normal';
    bulkCorrectionFollowUpDate = '';
    bulkCorrectionStage = 'new';
    bulkCorrectionPreviewed = false;
    bulkCorrectionOpen = true;
  }

  function closeBulkCorrectionReview(){
    if(savingBulkCorrection||correctionRetryLocked)return;
    bulkCorrectionOpen=false;
    if(formCorrectionReview){
      const review=formCorrectionReview;formCorrectionReview=null;
      selectedLeadIds=[...review.previousSelection];correctionPlan=null;bulkCorrectionPreviewed=false;
      if(uid===review.uid&&auth?.currentUser?.uid===review.uid&&editingId===review.leadId)formOpen=true;
    }
  }
  function previewBulkCorrection() {
    if (!isCorrectionManager || !bulkCorrectionTargets.length) return;
    if (!bulkCorrectionFields.length) { error = 'Select at least one field to correct.'; return; }
    if (bulkCorrectionReason.trim().length < 3) { error = 'Enter a correction reason (at least 3 characters).'; return; }
    if (bulkCorrectionTargets.length > 200) { error = 'A maximum of 200 leads can be corrected per operation.'; return; }
    if (bulkCorrectionStageEnabled && bulkCorrectionTargets.some(lead => lead.stage === 'converted' && bulkCorrectionStage !== 'converted')) { error = 'Converted leads cannot be reopened through bulk correction. New enquiries must arrive through WhatsApp.'; return; }
    if (bulkCorrectionStageEnabled && bulkCorrectionStage === 'converted' && bulkCorrectionTargets.some(lead => lead.stage !== 'converted')) { error = 'A lead can only become Converted after a successful POS invoice.'; return; }
    const reason=bulkCorrectionReason.trim();
    correctionPlan={uid,tasks:bulkCorrectionTargets.map(lead=>{
      const changes:CorrectionPayload['changes']={};
      if(bulkCorrectionSourceEnabled&&lead.source!==bulkCorrectionSource)changes.source=bulkCorrectionSource;
      if(bulkCorrectionPriorityEnabled&&lead.priority!==bulkCorrectionPriority)changes.priority=bulkCorrectionPriority;
      if(bulkCorrectionFollowUpEnabled&&lead.followUpDate!==bulkCorrectionFollowUpDate)changes.followUpDate=bulkCorrectionFollowUpDate;
      if(bulkCorrectionStageEnabled&&lead.stage!==bulkCorrectionStage)changes.stage=bulkCorrectionStage;
      const keys=Object.keys(changes) as CorrectionField[];
      return {id:lead.id,leadNo:lead.leadNo,payload:keys.length?{requestId:crypto.randomUUID(),reason,changes,targets:[{id:lead.id,leadNo:lead.leadNo,stage:lead.stage,before:Object.fromEntries(keys.map(f=>[f,lead[f]]))}]}:null};
    }),next:0,changed:0,ambiguous:false};
    bulkCorrectionPreviewed = true;
    error = '';
  }

  function correctionValue(lead: Lead, field: string): string {
    if (field === 'source') return bulkCorrectionSource;
    if (field === 'priority') return bulkCorrectionPriority;
    if (field === 'followUpDate') return bulkCorrectionFollowUpDate || '(clear date)';
    if (field === 'stage') return stageName(bulkCorrectionStage);
    return '';
  }

  async function confirmBulkCorrection() {
    if(!functions||!uid||!isCorrectionManager||!bulkCorrectionPreviewed||savingBulkCorrection||!correctionPlan)return;
    if(correctionPlan.uid!==uid){error='Sign in with the account that reviewed these corrections.';return;}
    const plan=correctionPlan;
    savingBulkCorrection=true;error='';success='';
    invalidateCallingQueueCache();
      const submit=httpsCallable<CorrectionPayload,{processed:number;changed:number;replayed:boolean}>(functions,'correctCrmLeadRecords');
    try{
      while(plan.next<plan.tasks.length){
        const task=plan.tasks[plan.next];
        if(task.payload){
          const result=(await submit($state.snapshot(task.payload))).data;
          if(formCorrectionReview&&(auth?.currentUser?.uid!==plan.uid||uid!==plan.uid)){plan.ambiguous=true;return;}
          if(result?.processed!==1||!Number.isInteger(result.changed)||result.changed<0||result.changed>1)throw new Error('Correction confirmation unavailable.');
          plan.changed+=result.changed;
        }
        plan.next+=1;
        plan.ambiguous=false;
      }
      const done=plan.tasks.map(t=>t.id),count=plan.next,changed=plan.changed;
      selectedLeadIds=selectedLeadIds.filter(id=>!done.includes(id));
      const formReview=formCorrectionReview;
      correctionPlan=null;bulkCorrectionOpen=false;bulkCorrectionPreviewed=false;
      if(formReview){formCorrectionReview=null;selectedLeadIds=[...formReview.previousSelection];if(uid===formReview.uid&&auth?.currentUser?.uid===formReview.uid&&editingId===formReview.leadId)closeForm();}
      await load();
      if(formReview&&uid===formReview.uid&&auth?.currentUser?.uid===formReview.uid&&selectedLead?.id===formReview.leadId){const fresh=leads.find(l=>l.id===formReview.leadId);if(fresh){selectedLead=fresh;await loadLeadTimeline(fresh);}else selectedLead=null;}
      bulkCorrectionResult=`${count} leads processed; ${changed} changed with individual audit records.`;
      success=bulkCorrectionResult;
    }catch(e){
      const code=String((e as {code?:string})?.code??'');
      const definitive=['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists','functions/permission-denied','functions/unauthenticated'].includes(code);
      const failNo=plan.tasks[plan.next]?.leadNo??'selected lead';
      if(definitive){
        selectedLeadIds=selectedLeadIds.filter(id=>!plan.tasks.slice(0,plan.next).some(t=>t.id===id));
        const completed=plan.next;
        correctionPlan=null;bulkCorrectionPreviewed=false;
        if(formCorrectionReview){const review=formCorrectionReview;formCorrectionReview=null;bulkCorrectionOpen=false;selectedLeadIds=[...review.previousSelection];if(uid===review.uid&&auth?.currentUser?.uid===review.uid&&editingId===review.leadId)formOpen=true;}
        await load();
        error=`Stopped at ${failNo}. ${completed} lead(s) processed; remaining leads were not changed. ${firebaseErrorMessage(e,'Review the record again.')}`;
      }else{
        plan.ambiguous=true;
        error=`Stopped at ${failNo}; ${plan.next} lead(s) confirmed. The current save outcome is unknown. Retry this exact reviewed request; earlier confirmed leads will not be repeated.`;
      }
    }finally{savingBulkCorrection=false;}
  }

  async function loadCorrectionAudit() {
    if (!db || !isCorrectionManager || correctionAuditLoading) return;
    correctionAuditLoading = true; correctionAuditError = '';
    try {
      // History is stored under each lead. Load at most the first 200 leads and
      // 50 events per lead to keep this opt-in manager report bounded on Spark.
      const targets = leads.slice(0,200);
      const groups = await Promise.all(targets.map(async lead => {
        const snap = await getDocs(query(collection(db!, 'leads', lead.id, 'dataCorrectionHistory'), orderBy('changedAt','desc'), limit(50)));
        return snap.docs.map(d => {
          const x = d.data();
          return { id:d.id, leadId:lead.id, leadNo:String(x.leadNo ?? lead.leadNo), leadName:lead.name, reason:String(x.reason ?? ''), changedFields:Array.isArray(x.changedFields)?x.changedFields.map(String):[], before:(x.before && typeof x.before==='object'?x.before:{}), after:(x.after && typeof x.after==='object'?x.after:{}), changedBy:String(x.changedBy ?? ''), changedByName:String(x.changedByName ?? 'Unknown'), changedAt:x.changedAt } as DataCorrectionAudit;
        });
      }));
      correctionAuditRows = groups.flat().sort((a,b)=>timestampValue(b.changedAt)-timestampValue(a.changedAt));
      correctionAuditLoaded = true;
    } catch (e) {
      correctionAuditError = firebaseErrorMessage(e, 'Could not load correction audit history. Check manager permissions and Firestore connectivity.');
    } finally { correctionAuditLoading = false; }
  }

  function correctionAuditLabel(field:string) {
    return field === 'followUpDate' ? 'Follow-up date' : field === 'source' ? 'Lead source' : field === 'priority' ? 'Priority' : field === 'stage' ? 'Lead stage' : field;
  }
  function exportCorrectionAuditCsv() {
    const rows = [['Date/time','Lead No','Lead name','Field','Previous value','New value','Reason','Changed by','User ID'], ...filteredCorrectionAudit.flatMap(row => row.changedFields.map(field => [formatTimestamp(row.changedAt),row.leadNo,row.leadName,correctionAuditLabel(field),row.before[field] ?? '',row.after[field] ?? '',row.reason,row.changedByName,row.changedBy]))];
    const csv = rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-correction-audit-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  function createImmediateBill(l: Lead) {
    if (l.stage === 'converted') { error=`${l.leadNo} is already converted${l.latestInvoiceNo ? ` (${l.latestInvoiceNo})` : ''}. Duplicate billing is blocked.`; return; }
    if (l.stage === 'lost') { error='A Lost lead cannot be billed. New enquiries must arrive through WhatsApp.'; return; }
    invalidateCallingQueueCache();
      window.dispatchEvent(new CustomEvent('wellwith:crm-immediate-bill', { detail: {
      leadId: l.id, leadNo: l.leadNo, assignedToUid: l.assignedToUid, assignedToName: l.assignedTo, campaignId:l.campaignId ?? '', campaignCode:l.campaignCode ?? '', campaignName:l.campaignName ?? '', customerId: l.customerId, name: l.name, mobile: l.mobile, alternateMobile:l.alternateMobile,
      email: l.email, customerType: l.customerType, source: l.source, interest: l.interest,
      address:l.address, city:l.city, state:l.state, pincode:l.pincode, postOffice:l.postOffice
    } }));
  }

  async function exportCsv() {
    if(exportingLeads||!authorized||!uid)return;
    const actor=uid,role=userRole;exportingLeads=true;error='';
    try{
    await loadCustomerOptions();
    if(uid!==actor||auth?.currentUser?.uid!==actor||userRole!==role||!authorized)return;
    const headers=['Lead No','Name','Mobile','Email','Customer Type','Interest','Source','Stage','Priority','Assigned To','Follow-up Date','Estimated Value','Linked Customer','Lost Reason','Notes'];
    const rows=filtered.map(l=>[l.leadNo,l.name,l.mobile,l.email,l.customerType,l.interest,l.source,stageName(l.stage),l.priority,l.assignedTo,l.followUpDate,l.estimatedValue,customers.find(c=>c.id===l.customerId)?.name ?? '',l.lostReason ?? '',l.notes]);
    const csv=[headers,...rows].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})); const a=document.createElement('a'); a.href=url; a.download=`wellwith-crm-leads-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
    }catch(e){if(uid===actor&&auth?.currentUser?.uid===actor)error=e instanceof Error?e.message:'Could not verify linked customers for export.';}
    finally{if(uid===actor&&auth?.currentUser?.uid===actor){exportingLeads=false;if(!formOpen)resetCustomerOptions();}}
  }
  import './CrmLeads.css';
</script>
<svelte:head><title>{selectedLead ? `${selectedLead.name} · CRM` : 'CRM & Leads · WELLWITH OS'}</title></svelte:head>
<div class="crm-leads-module">
{#if !selectedLead}
  <div class="page-heading crm-page-heading crm-compact-heading" class:crm-callnow-heading={crmWorkspaceTab === 'call_now'}>
    <div class="crm-heading-content">
      <p class="eyebrow">SALES & CUSTOMER RELATIONSHIPS</p>
      {#if crmWorkspaceTab === 'call_now'}
        <h1>Call Now</h1><p class="muted">Overdue · due today · new leads</p>
      {:else if crmWorkspaceTab === 'leads'}
        <h1>All Leads</h1><p class="muted">Incoming WhatsApp enquiries only. Manage follow-ups and conversions.</p>
      {:else if crmWorkspaceTab === 'followups'}
        <h1>Follow-ups</h1><p class="muted">Prioritise callbacks and keep every customer conversation moving.</p>
      {:else if crmWorkspaceTab === 'post_sale'}
        <h1>Post-Sale Follow-ups</h1><p class="muted">Invoice-linked customer care after delivered Online orders and Exhibition purchases.</p>
      {:else if crmWorkspaceTab === 'telecaller'}
        <h1>My Workbench</h1><p class="muted">Your calling queue, callbacks and daily execution.</p>
      {:else if crmWorkspaceTab === 'team'}
        <h1>Team & Assignment</h1><p class="muted">Balance workload and resolve unassigned enquiries.</p>
      {:else if crmWorkspaceTab === 'manager'}
        <h1>Manager Control Centre</h1><p class="muted">Monitor pipeline health, team execution and exceptions.</p>
      {:else}
        <h1>Reports & Data Quality</h1><p class="muted">Review performance, attribution and CRM data integrity.</p>
      {/if}
    </div>
    {#if crmWorkspaceTab === 'leads'}
      <div class="crm-heading-controls">
        {#if userRole!=='cashier'}
          <details class="crm-heading-tools">
            <summary>Tools <span aria-hidden="true">⌄</span></summary>
            <div class="crm-heading-tool-list">
              <button type="button" class="secondary" onclick={exportCsv} disabled={!filtered.length||exportingLeads}>{exportingLeads?'Preparing CSV…':'Export CSV'}</button>
            </div>
          </details>
        {/if}
      </div>
    {/if}
  </div>
  {#if authorized && !loading}
    <CrmWorkspaceNav
      activeTab={crmWorkspaceTab}
      dueCount={smartCallingQueue.length}
      allCount={allLeadsLoaded?leads.length:indexedTotal}
      countIsRaw={!allLeadsLoaded}
      convertedCount={allLeadsLoaded?conversionCount:indexedConverted}
      unassignedCount={managerUnassignedLeads.length}
      showTelecaller={!isManagerView&&userRole!=='cashier'}
      showManagement={isManagerView}
      onSelect={(tab) => void chooseCrmTab(tab)}
    />
  {/if}
  {#if authorized && !loading && crmWorkspaceTab === 'post_sale'}
    {#if isManagerView}<button class="secondary" onclick={()=>{stageFilter='converted';workbenchFilter='all';managerQuickFilter='all';crmWorkspaceTab='leads';}}>View leads with recorded converted status ({conversionCount})</button>{/if}
    {#if ['owner','super_admin','manager','marketing','telecaller'].includes(userRole)}<CrmReorderFollowUps {uid} role={userRole}/>{/if}
    <PostSaleTasks />
  {/if}
{/if}
{#if selectedLead}
  <section class="crm-lead-detail-page" aria-label="Lead details">
    <div class="crm-detail-topbar"><button class="secondary" onclick={closeLeadDetail}>← Back to leads</button><span class="muted">{selectedLead.leadNo}</span></div>
    <div class="crm-detail-hero">
      <div class="crm-detail-identity"><p class="eyebrow">LEAD DETAILS · {selectedLead.leadNo}</p><h2>{selectedLead.name}</h2><p class="crm-detail-phone">{selectedLead.mobile}{#if selectedLead.email} · {selectedLead.email}{/if}</p><div class="crm-detail-identity-meta"><span>{selectedLead.customerType.toUpperCase()}</span><span>{selectedLead.source}</span><span class:priority-high={selectedLead.priority==='high'}>{selectedLead.priority.toUpperCase()} PRIORITY</span><span>Owner: {selectedLead.assignedTo || 'Unassigned'}</span></div></div>
      <div class="crm-detail-hero-status"><span class={`stage ${selectedLead.stage}`}>{stageName(selectedLead.stage)}</span><strong>{money(selectedLead.estimatedValue)}</strong><small>Lead value</small></div>
    </div>
    <div class="crm-detail-primary-actions"><a class="primary" href={`tel:${normalizeIndianMobile(selectedLead.mobile)}`}>☎ Call customer</a><button class="secondary" onclick={()=>openCallLog(selectedLead!)}>Log call / outcome</button><button class="secondary" onclick={()=>openWhatsApp(selectedLead!)}>WhatsApp</button></div>
    <div class="crm-detail-layout">
      <div class="crm-detail-main-column">
        <div class="crm-detail-grid">
          <article class="panel crm-detail-section"><h3>Lead information</h3><dl><div><dt>Lead number</dt><dd>{selectedLead.leadNo}</dd></div><div><dt>Interest</dt><dd>{selectedLead.interest || 'Not recorded'}</dd></div><div><dt>Source</dt><dd>{selectedLead.source}</dd></div><div><dt>Customer type</dt><dd>{selectedLead.customerType.toUpperCase()}</dd></div><div><dt>Priority</dt><dd>{selectedLead.priority.toUpperCase()}</dd></div><div><dt>Lead value</dt><dd>{money(selectedLead.estimatedValue)}</dd></div>{#if selectedLead.latestInvoiceNo}<div><dt>Latest POS invoice</dt><dd>{selectedLead.latestInvoiceNo}</dd></div>{/if}<div><dt>Assigned telecaller</dt><dd>{selectedLead.assignedTo || 'Unassigned'}</dd></div><div><dt>Call attempts</dt><dd>{selectedLead.callCount || 0}{selectedLead.lastCallOutcome ? ` · ${selectedLead.lastCallOutcome.replaceAll('_',' ')}` : ''}</dd></div><div><dt>Created</dt><dd>{formatTimestamp(selectedLead.createdAt)}</dd></div><div><dt>Last contact</dt><dd>{formatTimestamp(selectedLead.lastContactAt)}</dd></div></dl></article>
          <article class="panel crm-detail-section"><h3>Address & contact</h3><p>{selectedLead.address || 'Address not recorded'}</p><p>{[selectedLead.city,selectedLead.state,selectedLead.pincode].filter(Boolean).join(', ') || 'Location not recorded'}</p>{#if selectedLead.postOffice}<p>Post office: {selectedLead.postOffice}</p>{/if}{#if selectedLead.alternateMobile}<p>Alternate: {selectedLead.alternateMobile}</p>{/if}</article>
          <article class="panel crm-detail-section crm-detail-context"><h3>Customer context</h3><p>{selectedLead.notes || 'No customer notes recorded.'}</p>{#if selectedLead.lostReason}<p>Lost reason: {selectedLead.lostReason.replaceAll('_',' ')}</p>{/if}</article>
        </div>
        <section class="panel crm-detail-tools"><div class="crm-detail-tools-head"><div><p class="eyebrow">WORKSPACE ACTIONS</p><h3>Lead actions</h3></div><div class="row-actions"><button class="secondary" onclick={()=>openEdit(selectedLead!)}>Edit lead</button>{#if userRole === 'super_admin'}<button class="secondary crm-delete-lead-button" onclick={()=>requestLeadDeletion(selectedLead!)}>Delete lead</button>{/if}</div></div><div class="crm-detail-tool-grid"><button class="secondary" onclick={()=>openCallHistory(selectedLead!)}>Call history</button><button class="secondary" onclick={()=>openInternalNotes(selectedLead!)}>Internal notes</button>{#if isManagerView}<button class="secondary" onclick={()=>openAssignmentHistory(selectedLead!)}>Assignment history</button><button class="secondary" onclick={()=>reassignLead(selectedLead!)}>Reassign telecaller</button>{/if}{#if selectedLead.stage !== 'converted' && selectedLead.stage !== 'lost'}<button class="secondary" onclick={()=>createImmediateBill(selectedLead!)}>Create POS / online bill</button>{:else if selectedLead.stage === 'converted'}<span class="muted">Converted · {selectedLead.latestInvoiceNo || 'POS invoice linked'}</span>{/if}<button class="secondary" onclick={()=>copyLeadMobile(selectedLead!.mobile)}>Copy mobile number</button></div></section>
        <section class="panel crm-detail-timeline"><div class="crm-detail-timeline-head"><div><p class="eyebrow">RECENT HISTORY</p><h3>Activity timeline</h3></div><button class="text-button" onclick={()=>loadLeadTimeline(selectedLead!)} disabled={leadTimelineLoading}>↻ Refresh</button></div>
          {#if leadTimelineLoading}<p class="muted">Loading recorded activity…</p>{:else if leadTimelineError}<p class="message error">{leadTimelineError}</p>{:else if !leadTimeline.length}<p class="muted">No recorded calls, notes or assignment changes are available for this lead yet.</p>{:else}<ol class="crm-timeline-list">{#each leadTimeline as item (item.id + item.kind)}<li class={`crm-timeline-item ${item.kind}`}><span class="crm-timeline-marker"></span><div><div class="crm-timeline-row"><strong>{item.title}</strong><time>{formatTimestamp(item.createdAt)}</time></div>{#if item.detail}<p>{item.detail}</p>{/if}<small>{item.actor ? `By ${item.actor}` : 'Recorded activity'}</small></div></li>{/each}</ol>{/if}
        </section>
      </div>
      <aside class="panel crm-detail-followup-panel"><p class="eyebrow">PIPELINE CONTROL</p><h3>Follow-up & status</h3><div class="crm-detail-followup"><strong>{selectedLead.followUpDate || 'No follow-up scheduled'}</strong><span class:overdue={selectedLead.followUpDate && selectedLead.followUpDate < today() && !['converted','lost'].includes(selectedLead.stage)}>{selectedLead.followUpDate && selectedLead.followUpDate < today() && !['converted','lost'].includes(selectedLead.stage) ? 'Overdue' : selectedLead.followUpDate===today() ? 'Due today' : 'Next follow-up'}</span></div><label class="crm-detail-stage">Lead stage<select value={selectedLead.stage} disabled={updatingLeadStage || selectedLead.stage === 'converted' || !!pendingExhibitionFollowUp[selectedLead.id]} aria-label="Update lead stage" onchange={(e)=>{const lead=selectedLead!;const next=e.currentTarget.value as Stage;e.currentTarget.value=lead.stage;void quickStage(lead,next);}}><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="converted">Converted · complete POS invoice</option><option value="lost">Lost</option></select>{#if updatingLeadStage}<small class="crm-stage-saving" role="status">Saving stage…</small>{/if}</label>{#if pendingExhibitionFollowUp[selectedLead.id]}<button class="secondary" onclick={()=>saveExhibitionFollowUp(selectedLead!)} disabled={updatingLeadStage}>Retry pending follow-up</button>{/if}<button class="primary crm-followup-cta" onclick={()=>openCallLog(selectedLead!)}>Schedule / update follow-up</button><div class="crm-followup-divider"></div><div class="crm-followup-fact"><span>Current stage</span><strong>{stageName(selectedLead.stage)}</strong></div><div class="crm-followup-fact"><span>Assigned to</span><strong>{selectedLead.assignedTo || 'Unassigned'}</strong></div><div class="crm-followup-fact"><span>Last call outcome</span><strong>{selectedLead.lastCallOutcome ? selectedLead.lastCallOutcome.replaceAll('_',' ') : 'Not recorded'}</strong></div><div class="crm-followup-fact"><span>Call attempts</span><strong>{selectedLead.callCount || 0}</strong></div></aside>
    </div>
  </section>
{/if}

{#if error}<div class="message error">{error}</div>{/if}{#if success}<div class="message success">{success}</div>{/if}{#if lastSavedCallHandoff&&!callLead&&['owner','super_admin','manager','telecaller'].includes(userRole)}<button class="secondary" onclick={()=>void openPostCallTemplate()}>Open WhatsApp · choose approved template for {lastSavedCallHandoff.name}</button>{/if}
{#if pendingAutoAssignment && isManagerView}<div class="message">Automatic distribution is awaiting confirmation ({pendingAutoAssignment.completed} assigned, {pendingAutoAssignment.skipped} skipped). <button class="secondary compact" onclick={resumeAutoAssignment} disabled={autoDistributing}>Retry saved distribution</button></div>{:else if autoAssignmentBlocked}<div class="message error">A saved distribution could not be read. Review assignment history before retrying.</div>{/if}
{#if pendingBulkAssignment && isManagerView}<div class="message">A bulk transfer is awaiting confirmation ({pendingBulkAssignment.next} of {pendingBulkAssignment.targets.length} confirmed). <button class="secondary compact" onclick={resumeBulkAssignment} disabled={savingBulkAssignment}>Retry saved bulk transfer</button></div>{:else if bulkAssignmentBlocked}<div class="message error">A saved bulk transfer could not be read. Review assignment history before retrying.</div>{/if}
{#if pendingSingleAssignment && isManagerView}<div class="message">A lead transfer is awaiting confirmation. <button class="secondary compact" onclick={submitSingleAssignment} disabled={savingReassignment}>Retry saved transfer</button></div>{:else if singleAssignmentBlocked}<div class="message error">A saved transfer could not be read. Review the lead history before retrying.</div>{/if}
{#if loading}<div class="panel empty">Loading CRM records…</div>{:else if !authorized}<div class="panel empty">CRM access is unavailable. Check your active profile and Firestore permissions.</div>{:else}
  {#if crmWorkspaceTab==='call_now'}
  {#if ['owner','super_admin','telecaller'].includes(userRole)}<div class="crm-callnow-reminder"><CrmStaffAlerts {uid} role={userRole} onOpen={id=>void openAlertLead(id)}/></div>{/if}
  <section class="smart-call-workspace" aria-label="Call Now queue">
   <div class="smart-queue-status">
     {#if !indexedVerified&&indexedCachedAt}<small role="status">{'Updated '+new Date(indexedCachedAt).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'})+' IST · verify to call'}</small>{:else if !indexedVerified}<p role="status" class="muted">{indexedLoading?'Verifying calling queue…':'Queue not verified. Refresh before calling.'}</p>
     {:else if indexedCompatibility}<small>Temporary compatibility queue: up to 200 verified visible records (partial count).</small>
     {:else if queueTiers.some(k=>!indexedComplete[k])}<small>Loaded {indexedRows.length} verified leads · partial counts.</small><button class="secondary" disabled={indexedLoading} onclick={()=>void loadMoreCallingQueue()}>Load more calling leads</button>
     {:else}<small title="CRM record totals may include old post-sale records until All Leads is opened.">✓ Verified current calling queue</small>{/if}
   </div>
   <div class="smart-stat-pills" aria-label={!indexedVerified&&indexedCachedAt?'Cached calling queue counts; verify before calling':'Calling queue counts'}>
     <span><small>Overdue</small><b>{smartCallingQueue.filter(x=>x.tier===0).length}</b></span>
     <span><small>Due today</small><b>{smartCallingQueue.filter(x=>x.tier===1).length}</b></span>
     <span><small>New</small><b>{smartCallingQueue.filter(x=>x.tier===2).length}</b></span>
     <span title={(!indexedVerified&&indexedCachedAt)||indexedCompatibility?'Loaded CRM records, partial or cached count':'CRM records may include legacy post-sale entries'}><small>{(!indexedVerified&&indexedCachedAt)||indexedCompatibility?'Loaded CRM':'CRM records'}</small><b>{allLeadsLoaded?leads.length:indexedTotal}</b></span>
   </div>
   <div class="smart-call-controls"><input aria-label="Search calling queue" placeholder="Search name or number" title="Search name, mobile, lead number or interest" bind:value={callQueueSearch} oninput={()=>callQueuePage=1}/><button class="secondary" aria-label="Refresh calling queue" title="Refresh calling queue" onclick={()=>{statusRefresh++;void load();}} disabled={loading}>↻ Refresh</button></div>
   <div class="smart-session" class:smart-session-active={callingSession}>
     <label><input type="checkbox" bind:checked={autoDial} disabled={!!callLead||callingSession||!!queueActionBusy||indexedLoading}/> <span>Auto-dial <small>next eligible lead</small></span></label>
     {#if callingSession}<span class="smart-session-progress">Session {Math.min(sessionSeen.length,sessionSize)} / {sessionSize}</span><button class="secondary" disabled={!!callLead||!!queueActionBusy||indexedLoading} onclick={()=>void openFreshNext()}>Next lead</button><button class="secondary" onclick={stopCallingSession}>Pause / exit session</button>
     {:else}<button class="primary" aria-label="Start calling session" disabled={(!indexedVerified&&!indexedCachedAt)||!smartCallingQueue.length||!!callLead||!!queueActionBusy||indexedLoading} onclick={startCallingSession}>Start calling <span aria-hidden="true">→</span></button>{/if}
   </div>
   <div class="smart-call-rows">
     <div class="smart-call-row smart-call-header" aria-hidden="true"><span>Lead / contact</span><span>Last outcome</span><span>Priority / next call</span><span>Action</span></div>
     {#each smartCallingQueue.slice((currentCallQueuePage-1)*25,currentCallQueuePage*25) as entry(entry.lead.id)}{@const l=entry.lead}
       <article class="smart-call-row">
         <div class="smart-row-contact"><button class="text-button smart-lead-link" aria-label={l.name} disabled={(!indexedVerified&&!indexedCachedAt)||!!queueActionBusy||indexedLoading} onclick={()=>void openQueueLead(l)}><strong>{l.name}</strong><small>{l.mobile}</small></button>{#if statusAllowed&&l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')}<CrmStatusPill status={verifiedStatuses[l.id]??null} checking={statusChecking}/>{/if}</div>
         <div class="smart-row-context"><strong>{l.lastCallOutcome?.replaceAll('_',' ')||'No result recorded'}</strong><small>{l.interest||'Interest not recorded'} · {l.source}</small></div>
         <div class="smart-row-priority"><span class:smart-overdue={entry.tier===0} class:smart-due={entry.tier===1} class:smart-new={entry.tier===2} class="smart-badge">{entry.label}</span><small>{l.priority} priority</small></div>
         <div class="smart-row-actions"><button class="primary" aria-label="Call Now" title="Call Now" disabled={!!callLead||(!indexedVerified&&!indexedCachedAt)||!!queueActionBusy||indexedLoading} onclick={()=>void openFreshCall(l)}>Call</button><button class="secondary" aria-label={'Find WhatsApp chat for '+l.name} disabled={(!indexedVerified&&!indexedCachedAt)||!!queueActionBusy||indexedLoading} onclick={()=>void openQueueWhatsApp(l)}>WA</button></div>
       </article>
     {:else}<p class="muted smart-empty-queue">No eligible leads in this queue.</p>{/each}
   </div>
   <RecordPager page={currentCallQueuePage} pageSize={25} total={smartCallingQueue.length} onPage={(next)=>callQueuePage=next} label="calling leads"/>
   <small class="muted">Calls are staff-operated mobile calls; browser timing is a manual estimate, not verified telephony.</small>
  </section>
  {/if}
  <div class:crm-view-hidden={crmWorkspaceTab!=='leads'}>
  {#if isManagerView}
  <section class="crm-leads-overview" aria-label="Lead pipeline overview">
    <article class="crm-lead-metric"><span>Total leads</span><strong>{leads.length}</strong><small>All recorded enquiries</small></article>
    <article class="crm-lead-metric"><span>Open pipeline</span><strong>{leads.filter(l=>!['converted','lost'].includes(l.stage)).length}</strong><small>Still being worked</small></article>
    <article class="crm-lead-metric is-alert"><span>Overdue follow-ups</span><strong>{overdueLeads.length}</strong><small>Require attention</small></article>
    <article class="crm-lead-metric is-positive"><span>Converted</span><strong>{leads.filter(l=>l.stage==='converted').length}</strong><small>Successful conversions</small></article>
  </section>
  <section class="panel crm-queue-controls" aria-label="Lead search and filters">
    <div class="crm-queue-primary"><input aria-label="Search leads" bind:value={search} placeholder="Search name, mobile, lead number, email or interest…"/>
    <select aria-label="Filter stage" bind:value={stageFilter}><option value="all">All stages</option><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="converted">Converted</option><option value="lost">Lost</option></select>
    <select aria-label="Filter last call result" title="Counts match search, stage, source and age filters before date queue selection" bind:value={lastOutcomeFilter}>{#each queueOutcomeOptions as result}<option value={result.value}>{result.label} ({queueOutcomeCounts[result.value] ?? 0})</option>{/each}</select><button class="secondary crm-queue-refresh" onclick={()=>void load()} disabled={loading} aria-label="Refresh leads">↻</button></div>
    <details class="crm-queue-advanced" open={sourceFilter!=='all'||ageFilter!=='all'||leadSort!=='priority'}><summary>More filters {sourceFilter!=='all'||ageFilter!=='all'||leadSort!=='priority'?'· Active':''}</summary><div class="crm-queue-extra"><select aria-label="Filter source" bind:value={sourceFilter}><option value="all">All sources</option>{#each sources as s}<option value={s}>{s}</option>{/each}</select><select aria-label="Filter lead age" bind:value={ageFilter}><option value="all">All lead ages</option><option value="0-2">0–2 days</option><option value="3-7">3–7 days</option><option value="8-14">8–14 days</option><option value="15+">15+ days</option></select><select aria-label="Sort leads" bind:value={leadSort}><option value="priority">Priority & urgency</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Customer name A–Z</option><option value="value">Highest estimated value</option><option value="followup">Next follow-up date</option></select></div></details>
  </section>
  {#if managerQuickFilter !== 'all'}<div class="panel crm-quick-filter-notice"><span>Manager view: <strong>{managerQuickFilter === 'open_pipeline' ? 'Open pipeline leads' : managerQuickFilter === 'new_today' ? 'New leads created today' : managerQuickFilter === 'converted_today' ? 'Leads converted today' : 'Unassigned open leads'}</strong></span><button class="text-button" onclick={()=>managerQuickFilter='all'}>Clear dashboard filter ×</button></div>{/if}
  <div class="crm-lead-filter-summary"><span><strong>{workbenchLeads.length}</strong> of {leads.length} leads shown</span><div><button type="button" class:active={workbenchFilter==='all'} aria-pressed={workbenchFilter==='all'} onclick={()=>workbenchFilter='all'}>All</button><button type="button" class:active={workbenchFilter==='today'} aria-pressed={workbenchFilter==='today'} onclick={()=>workbenchFilter='today'}>Due today <b>{dueToday.length}</b></button><button type="button" class:active={workbenchFilter==='overdue'} aria-pressed={workbenchFilter==='overdue'} onclick={()=>workbenchFilter='overdue'}>Overdue <b>{overdueLeads.length}</b></button><button type="button" class:active={workbenchFilter==='upcoming'} aria-pressed={workbenchFilter==='upcoming'} onclick={()=>workbenchFilter='upcoming'}>Upcoming <b>{upcomingLeads.length}</b></button><button type="button" class:active={workbenchFilter==='uncontacted'} aria-pressed={workbenchFilter==='uncontacted'} onclick={()=>workbenchFilter='uncontacted'}>New <b>{uncontactedLeads.length}</b></button></div></div>
  {#if isManagerView}
    <section class="panel filters" aria-label="Bulk lead actions">
      <label class="bulk-select-label"><input type="checkbox" checked={allVisibleSelected} onchange={(e)=>toggleVisibleLeadSelection((e.currentTarget as HTMLInputElement).checked)} /> Select all {workbenchLeads.length} filtered leads (all pages)</label>
      <span class="muted">{selectedLeadIds.length} selected across pages</span>
      <button class="secondary" onclick={openBulkAssignment} disabled={!selectedLeadIds.length || loadingAssignableStaff}>Bulk assign selected</button>
      {#if isCorrectionManager}<button class="secondary" onclick={openBulkCorrection} disabled={!selectedLeadIds.length}>Bulk correct data</button>{/if}
      <button class="text-button" onclick={()=>selectedLeadIds=[]} disabled={!selectedLeadIds.length}>Clear selection</button>
    </section>
  {/if}
  <details class="panel mobile-bulk-tools">
    <summary><strong>Bulk actions</strong><span>{selectedLeadIds.length} selected · {workbenchLeads.length} matching across pages</span></summary>
    <div class="mobile-bulk-content">
      <label class="bulk-select-label"><input type="checkbox" checked={allVisibleSelected} onchange={(e)=>toggleVisibleLeadSelection((e.currentTarget as HTMLInputElement).checked)} /> Select all filtered leads (all pages)</label>
      <button class="secondary" onclick={openBulkAssignment} disabled={!selectedLeadIds.length || loadingAssignableStaff}>Assign selected</button>
      {#if isCorrectionManager}<button class="secondary" onclick={openBulkCorrection} disabled={!selectedLeadIds.length}>Correct selected data</button>{/if}
      <button class="text-button" onclick={()=>selectedLeadIds=[]} disabled={!selectedLeadIds.length}>Clear selection</button>
    </div>
  </details>
  <RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/><section class="mobile-manager-leads" aria-label="Lead cards">
    {#each visibleLeadPage as l (l.id)}
      <article class="mobile-manager-card">
        <div class="mobile-manager-card-top">
          <label class="mobile-lead-select"><input type="checkbox" aria-label={`Select ${l.leadNo}`} checked={selectedLeadIds.includes(l.id)} onchange={(e)=>toggleLeadSelection(l.id,(e.currentTarget as HTMLInputElement).checked)} /></label>
          <div class="mobile-manager-identity"><strong>{l.name}</strong><small>{l.mobile} · {l.leadNo}</small></div>
          {#if statusAllowed&&l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')}<div class="verified-lead-status"><CrmStatusPill status={verifiedStatuses[l.id]??null} checking={statusChecking}/><small title="Pipeline stage">{stageName(l.stage)}</small></div>{:else}<span class={`stage ${l.stage}`}>{stageName(l.stage)}</span>{/if}
        </div>
        <div class="mobile-manager-meta">
          <span>{l.interest || 'General enquiry'}</span><span>{l.source}</span>
          <span>{l.assignedTo || 'Unassigned'}</span>
          <span class:overdue={l.followUpDate && l.followUpDate < today() && !['converted','lost'].includes(l.stage)}>{l.followUpDate ? `Follow-up ${l.followUpDate}` : 'No follow-up set'}</span>
        </div>
        {#if l.callCount}<p class="mobile-manager-calls">{l.callCount} call attempt{l.callCount===1?'':'s'} · {l.lastCallOutcome?.replaceAll('_',' ') || 'No outcome'}</p>{/if}
        <div class="mobile-manager-actions"><button class="secondary crm-open-lead" onclick={()=>openLeadDetail(l)}>Open lead details →</button></div>
      </article>
    {:else}
      <div class="panel empty">No leads match these filters.</div>
    {/each}
  </section>
  <section class="panel table-panel"><div class="table-wrap"><table class:manager-table={isManagerView}><thead><tr>{#if isManagerView}<th>Select</th>{/if}<th>Lead</th><th>Contact</th><th>Interest / Source</th><th>{statusAllowed?'Lead status':'Stage'}</th><th>Follow-up</th><th>Days idle</th><th class="num">Est. value</th><th>Assigned to</th><th></th></tr></thead><tbody>
    {#each visibleLeadPage as l (l.id)}<tr>{#if isManagerView}<td><input type="checkbox" aria-label={`Select ${l.leadNo}`} checked={selectedLeadIds.includes(l.id)} onchange={(e)=>toggleLeadSelection(l.id,(e.currentTarget as HTMLInputElement).checked)} /></td>{/if}<td><button class="text-button" onclick={()=>openLeadDetail(l)}><strong>{l.leadNo}</strong></button><small>{l.customerType.toUpperCase()} · {l.priority.toUpperCase()} PRIORITY</small></td><td><strong>{l.name}</strong><small>{l.mobile}{l.email?` · ${l.email}`:''}</small>{#if l.callCount}<small class="call-meta">{l.callCount} call attempt{l.callCount===1?'':'s'}{l.lastCallOutcome?` · ${l.lastCallOutcome.replace('_',' ')}`:''}</small>{/if}</td><td>{l.interest || '—'}<small>{l.source}</small></td><td>{#if statusAllowed&&l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')}<div class="verified-lead-status"><CrmStatusPill status={verifiedStatuses[l.id]??null} checking={statusChecking}/><small title="Pipeline stage">{stageName(l.stage)}</small></div>{:else}<span class={`stage ${l.stage}`}>{stageName(l.stage)}</span>{/if}</td><td>{l.followUpDate || '—'}{#if l.followUpDate && l.followUpDate < today() && !['converted','lost'].includes(l.stage)}<small class="overdue">Overdue</small>{:else if l.followUpDate===today()}<small class="today">Due today</small>{/if}</td><td><strong>{leadAgeDays(l)} days</strong><small>{leadAgeDays(l)>=15?'Needs attention':leadAgeDays(l)>=7?'No recent contact':'Recently active'}</small></td><td class="num">{money(l.estimatedValue)}</td><td>{l.assignedTo || '—'}{#if l.stage==='lost' && l.lostReason}<small>Lost: {l.lostReason.replaceAll('_',' ')}</small>{/if}</td><td><div class="row-actions"><button class="secondary" onclick={()=>openLeadDetail(l)}>Open lead →</button></div></td></tr>
    {:else}<tr><td colspan={isManagerView?10:9} class="empty-cell">{workbenchFilter!=='all'?'No leads in this workbench view.':'No leads match these filters. Add your first enquiry to start the pipeline.'}</td></tr>{/each}
  </tbody></table></div></section><RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/>
  {:else}
    <section class="telecaller-home">
      <div class="telecaller-welcome">
        <div>
          <p class="eyebrow">YOUR CALLING WORKSPACE</p>
          <h2>Good day, {userName.split(' ')[0] || 'there'}</h2>
          <p class="muted">Work through your priority callbacks, record outcomes and keep your follow-ups on track.</p>
        </div>
        <span class="workbench-date">{new Date().toLocaleDateString('en-IN',{weekday:'short',day:'2-digit',month:'short'})}</span>
      </div>
      <div class="telecaller-kpis">
        <button class:active={workbenchFilter==='all'} aria-pressed={workbenchFilter==='all'} onclick={()=>workbenchFilter='all'}>
          <span>My open leads</span><strong>{openLeads.length}</strong>
        </button>
        <button class:active={workbenchFilter==='today'} aria-pressed={workbenchFilter==='today'} onclick={()=>workbenchFilter='today'}>
          <span>Due today</span><strong>{dueToday.length}</strong>
        </button>
        <button class:active={workbenchFilter==='overdue'} aria-pressed={workbenchFilter==='overdue'} onclick={()=>workbenchFilter='overdue'}>
          <span>Overdue</span><strong>{overdueLeads.length}</strong>
        </button>
        <div><span>Calls today</span><strong>{crmPerformanceLoaded?dailyCalls.filter(c=>timestampDateKey(c.createdAt)===today() && c.createdBy===uid).length:'—'}</strong></div>
      </div>
      <div class="telecaller-queue-head">
        <div><h3>Next customers to contact</h3><p class="muted">Overdue leads and callbacks are prioritised automatically.</p></div>
        <span>{workbenchLeads.length} shown</span>
      </div>
      <section class="panel crm-queue-controls" aria-label="My lead search and filters">
        <div class="crm-queue-primary"><input aria-label="Search my leads" bind:value={search} placeholder="Find a customer by name, mobile or lead number…"/>
        <select aria-label="Filter my lead stage" bind:value={stageFilter}>
          <option value="all">All stages</option><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="converted">Converted</option><option value="lost">Lost</option>
        </select>
<select aria-label="Filter last call result" title="Counts match search, stage, source and age filters before date queue selection" bind:value={lastOutcomeFilter}>{#each queueOutcomeOptions as result}<option value={result.value}>{result.label} ({queueOutcomeCounts[result.value] ?? 0})</option>{/each}</select></div><details class="crm-queue-advanced" open={sourceFilter!=='all'||ageFilter!=='all'}><summary>More filters {sourceFilter!=='all'||ageFilter!=='all'?'· Active':''}</summary><div class="crm-queue-extra">        <select aria-label="Filter my lead source" bind:value={sourceFilter}>
          <option value="all">All sources</option>{#each sources as s}<option value={s}>{s}</option>{/each}
        </select>
        <select aria-label="Filter my lead age" bind:value={ageFilter}>
          <option value="all">All lead ages</option><option value="0-2">0–2 days</option><option value="3-7">3–7 days</option><option value="8-14">8–14 days</option><option value="15+">15+ days</option>
        </select>
      </div></details></section>
      <RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/><div class="telecaller-lead-list">
        {#each visibleLeadPage as l (l.id)}
          <article class="panel telecaller-lead-card">
            <div class="telecaller-lead-main">
              <div class="telecaller-lead-title">
                <div><strong>{l.name}</strong><small>{l.leadNo} · {l.mobile}</small></div>
                {#if statusAllowed&&l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')}<div class="verified-lead-status"><CrmStatusPill status={verifiedStatuses[l.id]??null} checking={statusChecking}/><small title="Pipeline stage">{stageName(l.stage)}</small></div>{:else}<span class={`stage ${l.stage}`}>{stageName(l.stage)}</span>{/if}
              </div>
              <div class="telecaller-lead-meta">
                <span>{l.interest || 'Product interest not recorded'}</span>
                <span>{l.source}</span>
                <span class:overdue={l.followUpDate && l.followUpDate < today() && !['converted','lost'].includes(l.stage)}>
                  {l.followUpDate ? (l.followUpDate < today() && !['converted','lost'].includes(l.stage) ? `Overdue · ${l.followUpDate}` : `Follow-up · ${l.followUpDate}`) : 'No follow-up scheduled'}
                </span>
              </div>
              {#if l.lastCallOutcome}<small class="muted">Last outcome: {l.lastCallOutcome.replaceAll('_',' ')} · {l.callCount || 0} call attempts</small>{/if}
              {#if l.notes}<small class="telecaller-customer-context"><strong>Customer context:</strong> {l.notes}</small>{/if}
            </div>
            <div class="telecaller-lead-actions"><a class="secondary" href={`tel:${normalizeIndianMobile(l.mobile)}`}>☎ Call</a><button class="primary" onclick={()=>openCallLog(l)}>Log outcome</button><button class="secondary" onclick={()=>openWhatsApp(l)}>WhatsApp</button><button class="text-button crm-open-lead" onclick={()=>openLeadDetail(l)}>Details →</button></div>
          </article>
        {:else}
          <div class="panel empty telecaller-empty">
            <strong>{workbenchFilter==='all' ? 'Your queue is clear' : 'No customers in this queue'}</strong>
            <span>{workbenchFilter==='all' ? 'New assigned enquiries will appear here.' : 'Try another queue or adjust your search filters.'}</span>
            <button class="text-button" onclick={()=>{workbenchFilter='all';search='';stageFilter='all';sourceFilter='all';ageFilter='all';lastOutcomeFilter='all';}}>Show all my leads</button>
          </div>
        {/each}
      </div><RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/>
    </section>
  {/if}
  </div>
  {#if crmWorkspaceTab==='followups'}
  <section class="followup-calendar panel crm-followups-workspace">
    <div class="followup-overview"><div><p class="eyebrow">FOLLOW-UP COMMAND CENTRE</p><h2>Stay ahead of every callback</h2><p>Review scheduled conversations, prioritise overdue leads and open customer records directly from your agenda.</p></div><div class="followup-stat"><span>Due today</span><strong>{dueToday.length}</strong></div><div class="followup-stat overdue-stat"><span>Overdue</span><strong>{overdueLeads.length}</strong></div><div class="followup-stat"><span>Next 7 days</span><strong>{managerUpcoming7Days.length}</strong></div></div>
    <div class="calendar-heading"><div><p class="eyebrow">FOLLOW-UP PLANNER</p><h2>Follow-up calendar</h2><p class="muted">Select a date to review scheduled callbacks. Only open leads visible to your CRM account are shown.</p></div><div class="calendar-nav"><button class="secondary" onclick={()=>shiftCalendarMonth(-1)} aria-label="Previous month">‹</button><strong>{monthLabel(calendarMonth)}</strong><button class="secondary" onclick={()=>shiftCalendarMonth(1)} aria-label="Next month">›</button><button class="text-button" onclick={()=>{calendarMonth=today().slice(0,7);calendarSelectedDate=today();}}>Today</button></div></div>
    <div class="calendar-layout"><div class="calendar-grid"><div class="calendar-weekday">Sun</div><div class="calendar-weekday">Mon</div><div class="calendar-weekday">Tue</div><div class="calendar-weekday">Wed</div><div class="calendar-weekday">Thu</div><div class="calendar-weekday">Fri</div><div class="calendar-weekday">Sat</div>
      {#each calendarCells as cell (cell.key)}<button class="calendar-day" class:outside={!cell.inMonth} class:selected={calendarSelectedDate===cell.key} onclick={()=>calendarSelectedDate=cell.key}><span>{cell.day}</span>{#if cell.count}<small>{cell.count} due</small>{/if}</button>{/each}
    </div><aside class="calendar-agenda"><div class="agenda-head"><strong>{new Date(`${calendarSelectedDate}T12:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'short',year:'numeric'})}</strong><span>{selectedDateLeads.length} open follow-up{selectedDateLeads.length===1?'':'s'}</span></div>
      {#if selectedDateLeads.length}<div class="agenda-list">{#each selectedDateLeads as l (l.id)}<article class="agenda-item"><div><button class="agenda-lead-open" onclick={()=>openLeadDetail(l)}>{l.name}</button><small>{l.leadNo} · {l.mobile}</small><small>{l.assignedTo || 'Unassigned'} · {l.priority} priority</small></div><button class="text-button" onclick={()=>openCallLog(l)}>Log call</button><button class="text-button" onclick={()=>openWhatsApp(l)}>WhatsApp</button></article>{/each}</div>{:else}<div class="empty agenda-empty">No open follow-ups scheduled for this date.</div>{/if}
    </aside></div>
  </section>
    <section class="panel followup-queue-panel" aria-label="Follow-up work queue">
      <div class="crm-panel-heading"><div><h3>Action queue</h3><p class="muted">Every open lead needing attention, including enquiries without a scheduled callback.</p></div><span class="tab-count">{followUpQueue.length}</span></div>
      <div class="followup-queue-filters" role="group" aria-label="Filter follow-up queue">
        <button class:active={followUpQueueFilter==='all'} onclick={()=>followUpQueueFilter='all'}>All open <b>{openLeads.length}</b></button>
        <button class:active={followUpQueueFilter==='overdue'} onclick={()=>followUpQueueFilter='overdue'}>Overdue <b>{overdueLeads.length}</b></button>
        <button class:active={followUpQueueFilter==='today'} onclick={()=>followUpQueueFilter='today'}>Due today <b>{dueToday.length}</b></button>
        <button class:active={followUpQueueFilter==='upcoming'} onclick={()=>followUpQueueFilter='upcoming'}>Upcoming <b>{upcomingLeads.length}</b></button>
        <button class:active={followUpQueueFilter==='unscheduled'} onclick={()=>followUpQueueFilter='unscheduled'}>No date <b>{unscheduledFollowUps.length}</b></button>
      </div>
      {#if followUpQueue.length}
        <div class="followup-queue-list">{#each followUpQueue.slice(0,100) as l (l.id)}
          <article class="followup-queue-item"><div class="followup-queue-main"><button class="agenda-lead-open" onclick={()=>openLeadDetail(l)}>{l.name}</button><small>{l.leadNo} · {l.mobile} · {l.assignedTo || 'Unassigned'}</small><small>{l.interest || 'Product interest not recorded'} · {l.priority} priority · {l.callCount || 0} call attempts</small></div><div class="followup-queue-date"><strong class:overdue={Boolean(l.followUpDate && l.followUpDate < today())}>{l.followUpDate || 'Not scheduled'}</strong><small>{l.followUpDate && l.followUpDate < today() ? `${daysOverdue(l)} day(s) overdue` : l.followUpDate === today() ? 'Due today' : l.followUpDate ? 'Upcoming' : 'Needs scheduling'}</small></div><div class="followup-queue-actions"><button class="text-button" onclick={()=>openCallLog(l)}>Log call</button><button class="text-button" onclick={()=>openWhatsApp(l)}>WhatsApp</button></div></article>
        {/each}</div>{#if followUpQueue.length>100}<p class="muted">Showing the first 100 of {followUpQueue.length} matching leads. Use the lead search to narrow the list.</p>{/if}
      {:else}<div class="empty agenda-empty">No leads match this follow-up filter.</div>{/if}
    </section>
    {#if isManagerView}
      <section class="panel followup-accountability-panel" aria-label="Follow-up accountability by owner">
        <div class="crm-panel-heading"><div><h3>Follow-up accountability</h3><p class="muted">Open workload by current lead owner. Counts are based on the lead's scheduled follow-up date, not call attempts.</p></div><span class="tab-count">{followUpAccountability.length} owners</span></div>
        {#if followUpAccountability.length}
          <div class="followup-accountability-table-wrap"><table class="followup-accountability-table"><thead><tr><th>Owner</th><th>Open</th><th>Overdue</th><th>Due today</th><th>No date</th><th>Upcoming</th></tr></thead><tbody>
            {#each followUpAccountability as row (row.uid)}<tr><td><strong>{row.name}</strong></td><td>{row.open}</td><td><strong class:overdue={row.overdue>0}>{row.overdue}</strong></td><td>{row.dueToday}</td><td>{row.unscheduled}</td><td>{row.upcoming}</td></tr>{/each}
          </tbody></table></div>
        {:else}<div class="empty">No open leads are currently visible for accountability review.</div>{/if}
      </section>
      <section class="panel followup-accountability-panel" aria-label="Lead ageing and contact attention">
        <div class="crm-panel-heading"><div><h3>Lead ageing &amp; contact attention</h3><p class="muted">Open leads with no contact in 7 or more days. Age is measured from last contact, or lead creation when no contact is recorded.</p></div><span class="tab-count">{managerLeadAgeing.total} leads</span></div>
        <div class="crm-workspace-kpis">
          <div><small>7–13 days</small><strong>{managerLeadAgeing.sevenToThirteen}</strong></div>
          <div><small>14–29 days</small><strong>{managerLeadAgeing.fourteenToTwentyNine}</strong></div>
          <div><small>30+ days</small><strong>{managerLeadAgeing.thirtyPlus}</strong></div>
        </div>
        {#if managerLeadAgeing.rows.length}
          <div class="followup-accountability-table-wrap"><table class="followup-accountability-table"><thead><tr><th>Lead</th><th>Owner</th><th>Priority</th><th>Days since contact</th><th>Follow-up</th><th>Action</th></tr></thead><tbody>
            {#each managerLeadAgeing.rows as row (row.lead.id)}<tr><td><strong>{row.lead.name}</strong><small>{row.lead.leadNo} · {row.lead.mobile}</small></td><td>{row.lead.assignedTo || 'Unassigned'}</td><td>{row.lead.priority}</td><td><strong>{row.days}</strong></td><td>{row.lead.followUpDate || 'Not scheduled'}</td><td><button class="text-button" onclick={()=>openLeadDetail(row.lead)}>Open lead</button><button class="text-button" onclick={()=>openCallLog(row.lead)}>Log call</button></td></tr>{/each}
          </tbody></table></div>
          {#if managerLeadAgeing.total>50}<p class="muted">Showing 50 of {managerLeadAgeing.total} ageing leads. Use lead search to find others.</p>{/if}
        {:else}<div class="empty">No open leads have gone 7 or more days without a recorded contact.</div>{/if}
      </section>
    {/if}
  {/if}

  {#if crmWorkspaceTab==='telecaller' && !isManagerView}
    <section class="crm-section-workspace">
      <div class="crm-section-heading"><div><p class="eyebrow">TELECALLER WORKSPACE</p><h2>My calling desk</h2><p class="muted">Work through priority callbacks and keep every customer interaction recorded.</p></div><span class="workbench-date">{new Date().toLocaleDateString('en-IN',{weekday:'short',day:'2-digit',month:'short'})}</span></div>
      <section class="panel">
        <button class="secondary" aria-pressed={callbacksOnly} onclick={()=>{ callbacksOnly=!callbacksOnly; callbackSearch=''; }}>
          {callbacksOnly ? 'Show regular queue' : 'WhatsApp callbacks'} · {whatsappCallbacks.length}
        </button>
        {#if callbacksOnly}
          <p class="muted">My WhatsApp leads due today, overdue or new without a date. Find chat verifies the exact lead and opens WhatsApp without sending a message. Regular queue filters are retained separately.</p>
          <input type="search" aria-label="Search WhatsApp callbacks" bind:value={callbackSearch} placeholder="Name, mobile or lead number"/>
        {/if}
      </section>
      {#if !callbacksOnly}
      <div class="crm-workspace-kpis"><button onclick={()=>workbenchFilter='all'}><small>My open leads</small><strong>{openLeads.length}</strong></button><button onclick={()=>workbenchFilter='today'}><small>Due today</small><strong>{dueToday.length}</strong></button><button onclick={()=>workbenchFilter='overdue'}><small>Overdue</small><strong>{overdueLeads.length}</strong></button><button onclick={()=>workbenchFilter='upcoming'}><small>Upcoming</small><strong>{upcomingLeads.length}</strong></button></div>
      <section class="panel crm-queue-controls" aria-label="Calling queue filters"><div class="crm-queue-primary"><input aria-label="Search my leads" bind:value={search} placeholder="Find customer by name, mobile or lead number…"/><select aria-label="Filter my calling queue" bind:value={workbenchFilter}><option value="all">All open leads</option><option value="today">Due today</option><option value="overdue">Overdue</option><option value="upcoming">Upcoming</option><option value="uncontacted">Not contacted</option></select><select aria-label="Filter last call result" title="Counts match search, stage, source and age filters before date queue selection" bind:value={lastOutcomeFilter}>{#each queueOutcomeOptions as result}<option value={result.value}>{result.label} ({queueOutcomeCounts[result.value] ?? 0})</option>{/each}</select></div><details class="crm-queue-advanced" open={stageFilter!=='all'||sourceFilter!=='all'||ageFilter!=='all'||leadSort!=='priority'}><summary>More filters {stageFilter!=='all'||sourceFilter!=='all'||ageFilter!=='all'||leadSort!=='priority'?'· Active':''}</summary><div class="crm-queue-extra"><select aria-label="Filter stage" bind:value={stageFilter}><option value="all">All stages</option><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="converted">Converted</option><option value="lost">Lost</option></select><select aria-label="Filter source" bind:value={sourceFilter}><option value="all">All sources</option>{#each sources as s}<option value={s}>{s}</option>{/each}</select><select aria-label="Filter lead age" bind:value={ageFilter}><option value="all">All lead ages</option><option value="0-2">0–2 days</option><option value="3-7">3–7 days</option><option value="8-14">8–14 days</option><option value="15+">15+ days</option></select><select aria-label="Sort leads" bind:value={leadSort}><option value="priority">Priority & urgency</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Customer name A–Z</option><option value="value">Highest estimated value</option><option value="followup">Next follow-up date</option></select></div></details></section>
      {/if}
      <RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/><div class="crm-workspace-lead-list">{#each visibleLeadPage as l (l.id)}<article class="panel crm-workspace-lead"><div><strong>{l.name}</strong><small>{l.leadNo} · {l.mobile}</small><span>{l.interest || 'Interest not recorded'} · {l.source}</span>{#if callbacksOnly && l.latestInvoiceNo}<small>Last linked invoice · {l.latestInvoiceNo}</small>{/if}</div>{#if statusAllowed&&l.source==='WhatsApp'&&!l.leadNo.startsWith('PS-')}<div class="verified-lead-status"><CrmStatusPill status={verifiedStatuses[l.id]??null} checking={statusChecking}/><small title="Pipeline stage">{stageName(l.stage)}</small></div>{:else}<span class={`stage ${l.stage}`}>{stageName(l.stage)}</span>{/if}<div class="crm-workspace-lead-actions"><small>{l.followUpDate ? `Follow-up ${l.followUpDate}` : 'No follow-up scheduled'}</small><a class="secondary" href={`tel:${normalizeIndianMobile(l.mobile)}`}>☎ Call</a><button class="primary" onclick={()=>openCallLog(l)}>Log outcome</button><button class="secondary" onclick={()=>openWhatsApp(l)}>WhatsApp</button>{#if callbacksOnly && canAccessModule(userRole,'whatsappInbox') && inboxNumber(l.mobile)}
          <button class="secondary" onclick={()=>void openVerifiedLeadChat(l)} disabled={queueActionBusy}>Find chat</button>
        {/if}<button class="text-button" onclick={()=>openLeadDetail(l)}>Details →</button></div></article>{:else}<div class="panel empty">No leads in this calling queue.</div>{/each}</div><RecordPager page={currentLeadPage} pageSize={leadPageSize} total={workbenchLeads.length} onPage={(next)=>leadPage=next} label="leads"/>
    </section>
  {/if}

  {#if crmWorkspaceTab==='team' && isManagerView}
    <section class="crm-section-workspace">
      <div class="crm-section-heading"><div><p class="eyebrow">TEAM OPERATIONS</p><h2>Team & assignment</h2><p class="muted">Review capacity, resolve unassigned enquiries and transfer ownership with an audit reason.</p></div><button class="primary" onclick={()=>showAutoAssignPreview=!showAutoAssignPreview} disabled={!managerUnassignedLeads.length || autoDistributing || !!pendingAutoAssignment || autoAssignmentBlocked || !!pendingSingleAssignment || !!pendingBulkAssignment || singleAssignmentBlocked || bulkAssignmentBlocked}>{showAutoAssignPreview?'Close preview':'Preview auto-assignment'}</button></div>
      <div class="crm-workspace-kpis"><div><small>Unassigned open leads</small><strong>{managerUnassignedLeads.length}</strong></div><div><small>Active telecallers</small><strong>{telecallerPerformance.length}</strong></div><div><small>Assigned open leads</small><strong>{teamAssignedTotal}</strong></div><div><small>Average workload</small><strong>{teamAverageLoad}</strong></div></div>
      <section class="panel crm-team-panel team-capacity-strip"><div><span>Lowest current load</span><strong>{telecallerPerformance.length ? teamLowestLoad : '—'}</strong></div><div><span>Highest current load</span><strong>{telecallerPerformance.length ? teamHighestLoad : '—'}</strong></div><div><span>Distribution method</span><strong>Least open leads first</strong></div></section>
      {#if showAutoAssignPreview}
        <section class="panel crm-assignment-preview" aria-live="polite">
          <div><p class="eyebrow">ASSIGNMENT PREVIEW</p><h3>Distribute {managerUnassignedLeads.length} unassigned leads?</h3><p class="muted">The system will read active telecaller profiles, then assign each still-unassigned open lead to the currently lowest workload. High-priority leads are processed first. Every successful assignment receives an assignment-history record.</p></div>
          <div class="crm-assignment-preview-stats"><span><strong>{telecallerPerformance.length}</strong> telecallers with visible workload activity</span><span><strong>{managerUnassignedLeads.length}</strong> leads eligible for distribution</span></div>
          <div class="crm-assignment-preview-actions"><button class="secondary" onclick={()=>showAutoAssignPreview=false} disabled={autoDistributing}>Cancel</button><button class="primary" onclick={autoDistributeUnassignedLeads} disabled={autoDistributing || !!pendingAutoAssignment || autoAssignmentBlocked}>{autoDistributing?'Assigning…':'Confirm distribution'}</button></div>
        </section>
      {/if}
      <section class="panel crm-team-panel"><div class="crm-panel-heading"><div><h3>Default lead assignment</h3><p class="muted">Route every newly created WhatsApp enquiry to one selected active telecaller. Existing leads are not changed.</p></div></div><div class="form-grid"><label>Default telecaller<select bind:value={defaultLeadAssignmentUid}><option value="">Disabled — use normal creator assignment</option>{#each assignableStaff as staff (staff.uid)}<option value={staff.uid}>{staff.name}{staff.email ? ` · ${staff.email}` : ''}</option>{/each}</select></label><div class="form-actions"><span class="muted">{defaultLeadAssignmentEnabled ? `Currently routing new leads to ${defaultLeadAssignmentName || 'selected telecaller'}.` : 'Automatic assignment is currently disabled.'}</span><button class="primary" onclick={saveDefaultLeadAssignment} disabled={savingDefaultLeadAssignment||!['super_admin','owner','manager'].includes(userRole)}>{savingDefaultLeadAssignment ? 'Saving…' : 'Save default assignment'}</button></div></div></section>
      <section class="panel crm-team-panel"><div class="crm-panel-heading"><div><h3>Telecaller workload</h3><p class="muted">Current workload from the CRM records visible to your manager account.</p></div></div>{#if telecallerPerformance.length}<div class="crm-team-list">{#each telecallerPerformance as staff (staff.staffUid)}<article><div><strong>{staff.name}</strong><small>{staff.leads} open / assigned leads · {staff.calls} calls</small></div><b>{staff.score}/100</b></article>{/each}</div>{:else}<div class="empty">No telecaller workload is available.</div>{/if}</section>
      <section class="panel crm-team-panel"><div class="crm-panel-heading"><div><h3>Neglected lead recovery</h3><p class="muted">Open leads with no contact for at least 7 days. Review the lead before transferring ownership; every transfer requires a reason and is written to assignment history.</p></div><span class="tab-count">{managerLeadAgeing.total}</span></div>
        {#if managerLeadAgeing.rows.length}
          <div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Lead</th><th>Current owner</th><th>Priority</th><th>Idle days</th><th>Follow-up</th><th>Recovery action</th></tr></thead><tbody>
            {#each managerLeadAgeing.rows as row (row.lead.id)}<tr><td><strong>{row.lead.name}</strong><small>{row.lead.leadNo} · {row.lead.mobile}</small></td><td>{row.lead.assignedTo || 'Unassigned'}</td><td>{row.lead.priority}</td><td><strong>{row.days}</strong></td><td>{row.lead.followUpDate || 'Not scheduled'}</td><td><div class="row-actions"><button class="text-button" onclick={()=>openLeadDetail(row.lead)}>Review</button><button class="text-button" onclick={()=>reassignLead(row.lead)}>{row.lead.assignedToUid?'Transfer':'Assign'}</button></div></td></tr>{/each}
          </tbody></table></div>
          {#if managerLeadAgeing.total>50}<p class="muted">Showing the 50 oldest leads of {managerLeadAgeing.total}. Use lead search for the remaining records.</p>{/if}
        {:else}<div class="empty">No open leads have been idle for 7 or more days.</div>{/if}
      </section>
      <section class="panel crm-team-panel"><div class="crm-panel-heading"><div><h3>Unassigned enquiries</h3><p class="muted">Review each lead before assigning or opening its record.</p></div><span class="tab-count">{managerUnassignedLeads.length}</span></div>{#if managerUnassignedLeads.length}<div class="crm-workspace-lead-list">{#each managerUnassignedLeads as l (l.id)}<article class="crm-team-unassigned"><div><strong>{l.name}</strong><small>{l.leadNo} · {l.mobile} · {l.source}</small></div><span class={`stage ${l.stage}`}>{stageName(l.stage)}</span><div><button class="secondary" onclick={()=>openLeadDetail(l)}>Open</button><button class="primary" onclick={()=>reassignLead(l)}>Assign</button></div></article>{/each}</div>{:else}<div class="empty">All visible open leads currently have an owner.</div>{/if}</section>
    </section>
  {/if}

  {#if crmWorkspaceTab==='manager' && isManagerView}
    {#if userRole==='super_admin'}<CrmLeadCleanupPanel {uid} role={userRole} onComplete={load}/>{/if}
    {#if ['owner','super_admin'].includes(userRole)}<CrmAutomationPanel {uid} role={userRole}/>{/if}
    <section class="crm-section-workspace">
      <div class="crm-section-heading"><div><p class="eyebrow">MANAGEMENT OVERVIEW</p><h2>Manager Control Centre</h2><p class="muted">A focused operational view of pipeline health, follow-up risk and team execution.</p></div><span class="workbench-date">{new Date().toLocaleDateString('en-IN',{weekday:'long',day:'2-digit',month:'long'})}</span></div>
      <div class="crm-workspace-kpis"><button onclick={()=>{crmWorkspaceTab='leads';workbenchFilter='all';managerQuickFilter='open_pipeline';}}><small>Open pipeline</small><strong>{openLeads.length}</strong><span>Active leads · open list</span></button><button onclick={()=>{crmWorkspaceTab='followups';workbenchFilter='overdue';}}><small>Overdue follow-ups</small><strong>{overdueLeads.length}</strong><span>Open overdue queue</span></button><button onclick={()=>{crmWorkspaceTab='followups';workbenchFilter='today';}}><small>Due today</small><strong>{dueToday.length}</strong><span>Open today's callbacks</span></button><button onclick={()=>crmWorkspaceTab='followups'}><small>Next 7 days</small><strong>{managerUpcoming7Days.length}</strong><span>Upcoming callbacks</span></button><button onclick={()=>{crmWorkspaceTab='team';managerQuickFilter='all';}}><small>Unassigned</small><strong>{managerUnassignedLeads.length}</strong><span>Open team assignment</span></button><button onclick={()=>{crmWorkspaceTab='leads';workbenchFilter='all';managerQuickFilter='new_today';}}><small>New today</small><strong>{managerNewToday}</strong><span>View captured enquiries</span></button><button onclick={()=>{crmWorkspaceTab='leads';workbenchFilter='all';managerQuickFilter='converted_today';}}><small>Converted today</small><strong>{managerConvertedToday}</strong><span>View conversions</span></button><button onclick={()=>{crmWorkspaceTab='leads';workbenchFilter='all';managerQuickFilter='open_pipeline';}}><small>Pipeline value</small><strong>{money(pipelineValue)}</strong><span>View open opportunities</span></button></div>
      <div class="crm-manager-grid"><section class="panel crm-team-panel"><h3>Team workload</h3>{#if telecallerPerformance.length}<div class="crm-team-list">{#each telecallerPerformance as staff (staff.staffUid)}<article><div><strong>{staff.name}</strong><small>{staff.leads} assigned open leads · {staff.calls} calls</small></div><b>{staff.score}/100</b></article>{/each}</div>{:else}<div class="empty">No team activity available.</div>{/if}</section><section class="panel crm-team-panel"><h3>Needs attention</h3>{#if managerReviewLeads.length}<div class="crm-team-list">{#each managerReviewLeads as l (l.id)}<article><div><strong>{l.name}</strong><small>{l.leadNo} · {l.assignedTo || 'Unassigned'}</small><small>{daysOverdue(l)>0?`${daysOverdue(l)} days overdue`:`${leadAgeDays(l)} days since contact`}</small></div><button class="secondary" onclick={()=>openLeadDetail(l)}>Review</button></article>{/each}</div>{:else}<div class="empty">No overdue or escalated leads need review.</div>{/if}</section></div>
      <section class="panel crm-team-panel"><div class="crm-panel-heading"><div><h3>Escalation queue</h3><p class="muted">Overdue by 3+ days or no contact for 7+ days.</p></div><span class="tab-count">{escalationLeads.length}</span></div>{#if escalationLeads.length}<div class="crm-team-list">{#each escalationLeads.slice(0,12) as l (l.id)}<article><div><strong>{l.name}</strong><small>{l.leadNo} · {l.assignedTo || 'Unassigned'} · {l.priority} priority</small></div><div><button class="text-button" onclick={()=>openCallLog(l)}>Log call</button><button class="text-button" onclick={()=>openLeadDetail(l)}>Review</button></div></article>{/each}</div>{:else}<div class="empty">No leads currently meet escalation criteria.</div>{/if}</section>
    </section>
  {/if}

  {#if !isManagerView && crmWorkspaceTab==='leads'}
    <section class="panel telecaller-activity-summary">
      <div class="telecaller-queue-head">
        <div><p class="eyebrow">MY DAILY ACTIVITY</p><h3>Today's progress</h3><p class="muted">Your calls and follow-up activity for the selected report date.</p></div>
        <label class="telecaller-report-date">Date <input type="date" bind:value={dailyReportDate}/></label>
      </div>
      <div class="telecaller-activity-grid">
        <div><span>Calls logged</span><strong>{reportCallCount}</strong></div>
        <div><span>Unique customers</span><strong>{crmPerformanceLoaded?reportUniqueLeads:'—'}</strong></div>
        <div><span>Positive conversations</span><strong>{crmPerformanceLoaded?reportPositiveCalls:'—'}</strong></div>
        <div><span>Follow-ups completed</span><strong>{followUpCompletionTotal}</strong></div>
      </div>
    </section>
  {/if}
  {#if isManagerView && crmWorkspaceTab==='reports'}
  <div class="crm-section-heading crm-reports-heading"><div><p class="eyebrow">INSIGHTS & GOVERNANCE</p><h2>Reports & Data Quality</h2><p class="muted">Performance reporting and data governance are separated into focused workspaces.</p></div></div>
  <div class="crm-report-switch" role="tablist" aria-label="Reports workspace">
    <button type="button" role="tab" aria-selected={reportWorkspaceTab==='verified'} class:active={reportWorkspaceTab==='verified'} onclick={()=>reportWorkspaceTab='verified'}><strong>Verified dashboard</strong><small>Status, conversion, hourly calls and source ROI</small></button>
    <button type="button" role="tab" aria-selected={reportWorkspaceTab==='performance'} class:active={reportWorkspaceTab==='performance'} onclick={()=>reportWorkspaceTab='performance'}><strong>Legacy performance reports</strong><small>Existing staff targets and historical reporting</small></button>
    <button type="button" role="tab" aria-selected={reportWorkspaceTab==='data_quality'} class:active={reportWorkspaceTab==='data_quality'} onclick={()=>reportWorkspaceTab='data_quality'}><strong>Data quality & governance</strong><small>Recovery, duplicates, corrections and integrity</small></button>
  </div>
  <div class="crm-reports-content">
  {#if reportWorkspaceTab === 'verified'}<CrmVerifiedReports {uid} role={userRole} staff={assignableStaff} onOpenLead={id=>void openAlertLead(id)}/>{/if}
  {#if reportWorkspaceTab === 'performance'}
  <p class="muted">Legacy report definitions are retained for existing staff targets. Use Verified dashboard for the new WhatsApp-only conversion, source and hourly figures.</p>
  {#if isManagerView}
  <section class="performance-panel panel"><div><p class="eyebrow">COMBINED TELECALLER KPI</p><h2>{isManagerView?'CRM team performance':'Your calling performance'}</h2><p class="muted">Combined score: calling activity (20%), positive conversations (20%), lead conversion (25%), actual attributed online revenue (25%) and dispatch completion (10%).</p><div class="performance-load-actions"><button class="secondary" onclick={()=>loadCrmPerformanceData(true)} disabled={dailyReportLoading}>{dailyReportLoading?'Loading performance data…':crmPerformanceLoaded?'Refresh performance & daily reports':'Load performance & daily reports'}</button>{#if crmPerformanceError}<span class="message error">{crmPerformanceError}</span>{:else if !crmPerformanceLoaded}<span class="kpi-note">Detailed call, sales and dispatch records load on demand to reduce initial Firestore reads.</span>{:else}<span class="kpi-note">Performance data is loaded for this session.</span>{/if}</div></div><div class="performance-grid"><div class="performance-score"><strong>{crmPerformanceLoaded?combinedScore:'—'}</strong><span>/100 score</span></div><div><small>Total call attempts</small><strong>{crmPerformanceLoaded?totalCalls:'—'}</strong></div><div><small>Positive last-call outcome</small><strong>{crmPerformanceLoaded?`${conversationRate}%`:'—'}</strong></div><div><small>Lead conversion rate</small><strong>{crmPerformanceLoaded?`${leadConversionRate}%`:'—'}</strong></div><div><small>Attributed online revenue</small><strong>{crmPerformanceLoaded?money(actualRevenue):'—'}</strong></div><div><small>Online orders / dispatched</small><strong>{crmPerformanceLoaded?`${actualOrders} / ${dispatchedOrders}`:'—'}</strong></div></div><p class="kpi-note">Scoring targets: 3 calls per lead for full activity points; positive latest call outcome per lead; converted leads divided by assigned leads; revenue target ₹1,000 per assigned lead (capped at full points); dispatched online orders divided by attributed online orders. Revenue and dispatch figures use completed online sales linked by sourceLeadId.</p>
    {#if isManagerView}<div class="performance-table-wrap"><h3>Telecaller leaderboard</h3><table class="performance-table"><thead><tr><th>Telecaller</th><th>Score</th><th>Leads</th><th>Calls</th><th>Positive outcomes</th><th>Converted</th><th>Online orders</th><th>Revenue</th><th>Dispatched</th></tr></thead><tbody>{#each telecallerPerformance as staff (staff.staffUid)}<tr><td>{staff.name}</td><td><strong>{crmPerformanceLoaded?`${staff.score}/100`:'—'}</strong></td><td>{staff.leads}</td><td>{crmPerformanceLoaded?staff.calls:'—'}</td><td>{crmPerformanceLoaded?staff.positive:'—'}</td><td>{staff.converted}</td><td>{crmPerformanceLoaded?staff.orders:'—'}</td><td>{crmPerformanceLoaded?money(staff.revenue):'—'}</td><td>{crmPerformanceLoaded?staff.dispatched:'—'}</td></tr>{/each}</tbody></table></div>{/if}
  </section>
  <section class="daily-report panel">
    <div class="source-analytics-head"><div><p class="eyebrow">DAILY TARGET TRACKER</p><h2>{isManagerView?'Telecaller target achievement':'Your daily target achievement'}</h2><p class="muted">Managers can configure individual daily targets. New or unconfigured staff use the default baseline.</p></div><span class="source-scope">{dailyReportDate}</span></div>
    {#if !crmPerformanceLoaded}<p class="kpi-note">Load performance and daily reports above to calculate achieved activity. Targets remain available without loading activity history.</p>{/if}
    {#if dailyTargetRows.length}
      <div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Telecaller</th><th>Calls</th><th>Positive</th><th>Follow-ups</th><th>Online orders</th><th>Achievement</th>{#if isManagerView}<th>Settings</th>{/if}</tr></thead><tbody>{#each dailyTargetRows as row (row.staffUid)}<tr><td><strong>{row.name}</strong></td><td>{crmPerformanceLoaded?`${row.calls} / ${row.targets.calls}`:'—'}</td><td>{crmPerformanceLoaded?`${row.positive} / ${row.targets.positive}`:'—'}</td><td>{crmPerformanceLoaded?`${row.followUps} / ${row.targets.followUps}`:'—'}</td><td>{crmPerformanceLoaded?`${row.orders} / ${row.targets.onlineOrders}`:'—'}</td><td><strong>{crmPerformanceLoaded?`${row.achievement}%`:'—'}</strong></td>{#if isManagerView}<td><button class="text-button" onclick={()=>editDailyTarget(row.staffUid)}>Edit targets</button></td>{/if}</tr>{/each}</tbody></table></div>
    {:else}<div class="empty">No assigned telecallers are available for this report.</div>{/if}
    <p class="kpi-note">Achievement is the average of four target-completion percentages, each capped at 100%. Calls and positive conversations are credited to the staff UID that logged the call. Follow-ups count when the activity has a completedFollowUpDate on or before the selected date. Online orders are credited to the lead's current assigned telecaller. Unconfigured staff use defaults of 40 calls, 10 positive conversations, 5 completed follow-ups and 2 online orders. Activity data remains limited to the latest 500 records per lead.</p>
  </section>
  <section class="daily-report panel">
    <div class="source-analytics-head"><div><p class="eyebrow">TELECALLER DAILY ACTIVITY</p><h2>{isManagerView?'Team daily activity report':'Your daily activity report'}</h2><p class="muted">Call records, completed callbacks and online sales attributed to CRM leads.</p></div><label>Report date <input type="date" bind:value={dailyReportDate} max={today()}/></label></div>
    {#if !crmPerformanceLoaded}<p class="kpi-note">Load performance and daily reports using the button above. Until then, these figures are intentionally not queried and should not be interpreted as zero activity.</p>{/if}
    <div class="performance-grid daily-report-stats"><div><small>Calls logged</small><strong>{crmPerformanceLoaded?reportCallCount:'—'}</strong></div><div><small>Unique leads called</small><strong>{crmPerformanceLoaded?reportUniqueLeads:'—'}</strong></div><div><small>Positive conversations</small><strong>{crmPerformanceLoaded?reportPositiveCalls:'—'}</strong></div><div><small>Follow-ups completed</small><strong>{crmPerformanceLoaded?reportCompletedFollowUps:'—'}</strong></div><div><small>Attributed online revenue</small><strong>{crmPerformanceLoaded?money(reportRevenue):'—'}</strong></div><div><small>Orders dispatched</small><strong>{crmPerformanceLoaded?reportDispatched:'—'}</strong></div></div>
    <div class="source-table-wrap"><div class="daily-report-title"><h3>Individual call records</h3><button class="secondary" onclick={exportDailyReportCsv}>Export daily report</button></div>{#if !crmPerformanceLoaded}<div class="empty">Load performance and daily reports above to view call records.</div>{:else if reportCalls.length}<table class="performance-table source-table"><thead><tr><th>Time</th><th>Lead</th><th>Mobile</th><th>Telecaller</th><th>Outcome</th><th>Call notes</th><th>Follow-up status</th></tr></thead><tbody>{#each reportCalls as call (call.id)}<tr><td>{formatTimestamp(call.createdAt)}</td><td><strong>{call.leadName}</strong><small>{call.leadNo}</small></td><td>{call.mobile}</td><td>{call.createdByName || call.assignedTo || '—'}</td><td>{call.outcome.replaceAll('_',' ')}</td><td>{call.notes}</td><td>{call.completedFollowUpDate ? `Completed due ${call.completedFollowUpDate}` : (['no_answer','busy','switched_off'].includes(call.outcome) ? 'Attempt only' : 'No due follow-up completed')}{call.nextFollowUpDate ? ` · Next ${call.nextFollowUpDate}` : ''}</td></tr>{/each}</tbody></table>{:else}<div class="empty">No call records for this date.</div>{/if}</div>
    <div class="source-table-wrap"><h3>Attributed online orders</h3>{#if !crmPerformanceLoaded}<div class="empty">Load performance and daily reports above to view attributed online orders.</div>{:else if reportSales.length}<table class="performance-table source-table"><thead><tr><th>Invoice</th><th>Lead</th><th>Telecaller</th><th>Amount</th><th>Dispatch</th></tr></thead><tbody>{#each reportSales as sale (sale.id)}<tr><td>{sale.invoiceNo}</td><td>{sale.leadName}<small>{sale.leadNo}</small></td><td>{sale.assignedTo || '—'}</td><td>{money(sale.total)}</td><td>{sale.dispatched?'Dispatched / delivered':'Not dispatched'}</td></tr>{/each}</tbody></table>{:else}<div class="empty">No completed attributed online orders recorded for this date. Sales require a valid sourceLeadId and a recorded invoice timestamp.</div>{/if}</div>
    <p class="kpi-note">Calls are attributed to the staff member who recorded them. Follow-up completion is counted when a call is logged on or after the lead's scheduled follow-up date. Sales are completed online invoices linked by sourceLeadId and filtered by invoice createdAt (or completedAt where available).</p>
  </section>
  <section class="daily-report panel">
    <div class="source-analytics-head"><div><p class="eyebrow">FOLLOW-UP EFFECTIVENESS</p><h2>{isManagerView?'Team follow-up effectiveness':'Your follow-up effectiveness'}</h2><p class="muted">Follow-up activity recorded on the selected daily report date.</p></div><button class="secondary" onclick={exportFollowUpEffectivenessCsv} disabled={!followUpEffectivenessRows.length}>Export follow-up report</button></div>
    <div class="performance-grid daily-report-stats"><div><small>Follow-ups scheduled</small><strong>{followUpSetTotal}</strong></div><div><small>Follow-ups completed</small><strong>{followUpCompletionTotal}</strong></div><div><small>Positive outcomes</small><strong>{crmPerformanceLoaded?reportPositiveCalls:'—'}</strong></div><div><small>Leads called</small><strong>{crmPerformanceLoaded?reportUniqueLeads:'—'}</strong></div><div><small>Currently converted after completed follow-up</small><strong>{followUpConvertedLeadCount}</strong></div></div>
    {#if !crmPerformanceLoaded}<div class="empty">Load performance and daily reports above to calculate follow-up effectiveness.</div>{:else if followUpEffectivenessRows.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Telecaller</th><th>Calls</th><th>Unique leads</th><th>Follow-ups set</th><th>Follow-ups completed</th><th>Positive outcomes</th><th>Currently converted after completed follow-up</th></tr></thead><tbody>{#each followUpEffectivenessRows as row (row.staffUid)}<tr><td><strong>{row.name}</strong></td><td>{row.calls}</td><td>{row.uniqueLeads}</td><td>{row.followUpsSet}</td><td>{row.followUpsCompleted}</td><td>{row.positive}</td><td>{row.convertedAfterFollowUp}</td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No follow-up activity is recorded for this date.</div>{/if}
    <p class="kpi-note">Calls and follow-up actions are credited to the staff member who logged the activity. “Currently converted after completed follow-up” counts distinct leads that have a completed follow-up record on this date and whose current stage is converted. It is an association, not proof that the follow-up caused the conversion. Data is subject to the existing latest-500-activities-per-lead loading limit.</p>
  </section>
  <section class="source-analytics panel">
    <div class="source-analytics-head"><div><p class="eyebrow">CRM CONVERSION FUNNEL</p><h2>Lead source performance</h2><p class="muted">Leads created in the selected period. Linked online orders and revenue are lifetime-to-date for those leads.</p></div><span class="source-scope">{analyticsDateValid ? `${analyticsStart} → ${analyticsEnd}` : 'Invalid date range'}</span></div><div class="analytics-controls"><div class="analytics-presets"><button class="secondary" onclick={()=>setAnalyticsPeriod(7)}>7 days</button><button class="secondary" onclick={()=>setAnalyticsPeriod(30)}>30 days</button><button class="secondary" onclick={()=>setAnalyticsPeriod(90)}>90 days</button><button class="secondary" onclick={()=>{analyticsStart='2000-01-01';analyticsEnd=today();}}>All time</button></div><label>From <input type="date" bind:value={analyticsStart} max={analyticsEnd}/></label><label>To <input type="date" bind:value={analyticsEnd} min={analyticsStart} max={today()}/></label><button class="secondary" onclick={exportSourceAnalyticsCsv} disabled={!analyticsDateValid || !sourcePerformance.length}>Export source report</button></div>{#if !analyticsDateValid}<div class="message error">Choose a valid analytics date range.</div>{/if}
    <div class="funnel-grid">{#each overallFunnel as step,i}<div class="funnel-step"><small>{step.label}</small><strong>{step.value}</strong>{#if i>0}<span>{sourceTotals.leads ? Math.round(step.value/sourceTotals.leads*100) : 0}% of leads</span>{:else}<span>100% baseline</span>{/if}</div>{/each}</div>
    {#if sourcePerformance.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Lead source</th><th>Leads</th><th>Contacted</th><th>Converted</th><th>Conversion</th><th>Online orders</th><th>Attributed revenue</th><th>Dispatched</th></tr></thead><tbody>{#each sourcePerformance as row (row.source)}<tr><td><strong>{row.source}</strong></td><td>{row.leads}</td><td>{row.contacted}</td><td>{row.converted}</td><td>{row.conversionRate}%</td><td>{row.orders}</td><td>{money(row.revenue)}</td><td>{row.dispatched}</td></tr>{/each}<tr class="source-total"><td>Total</td><td>{sourceTotals.leads}</td><td>{sourceTotals.contacted}</td><td>{sourceTotals.converted}</td><td>{sourceTotals.leads?Math.round(sourceTotals.converted/sourceTotals.leads*100):0}%</td><td>{sourceTotals.orders}</td><td>{money(sourceTotals.revenue)}</td><td>{sourceTotals.dispatched}</td></tr></tbody></table></div>{:else}<div class="empty">No CRM lead-source data is available yet.</div>{/if}
    <p class="kpi-note">Revenue includes completed online sales only when the invoice contains a matching sourceLeadId. Store and B2B sales, unlinked invoices and estimated lead values are excluded. Sales and dispatch totals are lifetime-to-date for the selected lead cohort; they are not restricted to the selected dates.</p>
  </section>
  {#if isManagerView}
    <section class="quality-panel panel">
      <div class="source-analytics-head"><div><p class="eyebrow">CONVERSION QUALITY</p><h2>Lead outcomes & lost reasons</h2><p class="muted">Outcome analysis for the same lead-creation cohort and date range selected above.</p></div><button class="secondary" onclick={exportLeadQualityCsv} disabled={!analyticsDateValid || !analyticsLeads.length}>Export quality report</button></div>
      <div class="manager-kpis quality-kpis"><div><small>Leads in cohort</small><strong>{analyticsLeads.length}</strong><span>Created in selected period</span></div><div><small>Converted</small><strong>{analyticsLeads.filter(l=>l.stage==='converted').length}</strong><span>{qualityConversionRate}% conversion</span></div><div><small>Lost</small><strong>{lostLeadCount}</strong><span>{analyticsLeads.length?Math.round(lostLeadCount/analyticsLeads.length*100):0}% of cohort</span></div><div><small>Still open</small><strong>{openLeadCount}</strong><span>Not yet closed</span></div></div>
      <div class="quality-tables"><div><h3>Lost-lead reasons</h3>{#if lostReasonRows.length}<div class="source-table-wrap"><table class="performance-table"><thead><tr><th>Reason</th><th>Leads</th><th>Share</th></tr></thead><tbody>{#each lostReasonRows as row (row.reason)}<tr><td>{row.reason}</td><td>{row.count}</td><td>{row.share}%</td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No lost leads in this cohort.</div>{/if}</div><div><h3>Pipeline stage distribution</h3>{#if qualityStageRows.length}<div class="source-table-wrap"><table class="performance-table"><thead><tr><th>Stage</th><th>Leads</th><th>Share</th></tr></thead><tbody>{#each qualityStageRows as row (row.stage)}<tr><td>{row.label}</td><td>{row.count}</td><td>{analyticsLeads.length?Math.round(row.count/analyticsLeads.length*100):0}%</td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No leads in this date range.</div>{/if}</div></div>
      <p class="kpi-note">This report uses each lead's current stage and saved lostReason. It is not a historical stage-transition report; a lead later reopened or reassigned will be represented by its current status. “Not recorded” means a lost lead has no saved reason.</p>
    </section>
  {/if}
  {/if}
  {/if}
  {#if reportWorkspaceTab === 'data_quality'}
    <section class="quality-panel panel">
      <div class="source-analytics-head"><div><p class="eyebrow">LEAD RECOVERY QUEUE</p><h2>Re-engagement & recovery</h2><p class="muted">Prioritised list of overdue callbacks, open leads with no recent contact, and leads marked lost in the last 30 days.</p></div><button class="secondary" onclick={exportRecoveryQueueCsv} disabled={!recoveryCandidates.length}>Export recovery queue</button></div>
      <div class="manager-kpis quality-kpis"><div><small>Recovery candidates</small><strong>{recoveryCandidates.length}</strong><span>Maximum 100 shown</span></div><div><small>Overdue callbacks</small><strong>{recoveryCandidates.filter(x=>x.reason==='Overdue callback').length}</strong><span>Open leads only</span></div><div><small>Stale open leads</small><strong>{recoveryCandidates.filter(x=>x.reason==='No contact for 7+ days').length}</strong><span>7+ days since contact</span></div><div><small>Recently lost</small><strong>{recoveryCandidates.filter(x=>x.reason==='Recently lost').length}</strong><span>Lost in last 30 days</span></div></div>
      {#if recoveryCandidates.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Lead</th><th>Mobile</th><th>Recovery trigger</th><th>Stage</th><th>Idle days</th><th>Lost reason</th><th>Owner</th><th>Action</th></tr></thead><tbody>{#each recoveryCandidates as item (item.lead.id)}<tr><td><strong>{item.lead.name}</strong><small>{item.lead.leadNo} · {item.lead.priority.toUpperCase()}</small></td><td>{item.lead.mobile}</td><td>{item.reason}</td><td>{stageName(item.lead.stage)}</td><td>{leadAgeDays(item.lead)}</td><td>{item.lead.lostReason ? item.lead.lostReason.replaceAll('_',' ') : '—'}</td><td>{item.lead.assignedTo || 'Unassigned'}</td><td><div class="row-actions"><button class="text-button" onclick={()=>openEdit(item.lead)}>Review / reopen</button><button class="text-button" onclick={()=>openCallLog(item.lead)}>Log call</button></div></td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No recovery candidates currently meet these criteria.</div>{/if}
      <p class="kpi-note">Recently lost leads are included only when `lostAt` is available and falls within the last 30 days. Leads with missing last-contact timestamps may not qualify as stale. “Review / reopen” opens the lead editor; it does not change the stage automatically. Candidate list is capped at 100 and respects the signed-in user's CRM visibility.</p>
    </section>
    <section class="quality-panel panel correction-audit-panel">
      <div class="source-analytics-head"><div><p class="eyebrow">V5.32 · IMMUTABLE CHANGE HISTORY</p><h2>Lead correction audit centre</h2><p class="muted">Review manager-approved bulk corrections with before/after values, reasons and actor details. Records are read-only.</p></div><div class="actions"><button class="secondary" onclick={loadCorrectionAudit} disabled={correctionAuditLoading}>{correctionAuditLoading?'Loading…':correctionAuditLoaded?'Refresh history':'Load audit history'}</button><button class="secondary" onclick={exportCorrectionAuditCsv} disabled={!filteredCorrectionAudit.length}>Export CSV</button></div></div>
      {#if correctionAuditError}<div class="message error">{correctionAuditError}</div>{/if}
      {#if correctionAuditLoaded}
        <div class="panel filters audit-filters"><label>From<input type="date" bind:value={correctionAuditFrom}/></label><label>To<input type="date" bind:value={correctionAuditTo}/></label><label>Manager<select bind:value={correctionAuditManager}><option value="all">All managers</option>{#each [...new Map(correctionAuditRows.map(r=>[r.changedBy,{uid:r.changedBy,name:r.changedByName}])).values()] as manager}<option value={manager.uid}>{manager.name}</option>{/each}</select></label><label>Changed field<select bind:value={correctionAuditField}><option value="all">All fields</option><option value="source">Lead source</option><option value="priority">Priority</option><option value="followUpDate">Follow-up date</option><option value="stage">Lead stage</option></select></label></div>
        <div class="manager-kpis quality-kpis"><div><small>Audit events</small><strong>{filteredCorrectionAudit.length}</strong><span>Matching records</span></div><div><small>Leads affected</small><strong>{new Set(filteredCorrectionAudit.map(r=>r.leadId)).size}</strong><span>Distinct leads</span></div><div><small>Managers</small><strong>{new Set(filteredCorrectionAudit.map(r=>r.changedBy)).size}</strong><span>Recorded actors</span></div><div><small>Loaded scope</small><strong>{Math.min(leads.length,200)}</strong><span>First 200 visible leads · up to 50 events each</span></div></div>
        {#if filteredCorrectionAudit.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Date/time</th><th>Lead</th><th>Changed field</th><th>Previous</th><th>New</th><th>Reason</th><th>Changed by</th></tr></thead><tbody>{#each filteredCorrectionAudit as row (`${row.leadId}-${row.id}`)}{#each row.changedFields as field}<tr><td>{formatTimestamp(row.changedAt)}</td><td><strong>{row.leadName}</strong><small>{row.leadNo}</small></td><td>{correctionAuditLabel(field)}</td><td>{String(row.before[field] ?? '—')}</td><td>{String(row.after[field] ?? '—')}</td><td>{row.reason}</td><td>{row.changedByName}<small>{row.changedBy}</small></td></tr>{/each}{/each}</tbody></table></div>{:else}<div class="empty">No correction history matches these filters.</div>{/if}
        <p class="kpi-note">This report reads each visible lead's immutable dataCorrectionHistory subcollection. It scans at most 200 leads and retrieves up to 50 history entries per lead per load. It never edits or deletes audit records.</p>
      {:else}<div class="empty">Load audit history to review recorded lead corrections. No records are changed by loading this report.</div>{/if}
    </section>
    <section class="quality-panel panel">
      <div class="source-analytics-head"><div><p class="eyebrow">DUPLICATE LEAD REVIEW</p><h2>Possible duplicate enquiries</h2><p class="muted">Candidate matches by normalized mobile, exact email, or exact name + PIN. Email and name/PIN matches are review signals, not proof of identity.</p></div><div class="actions"><button class="secondary" onclick={loadDuplicateReviewAudit} disabled={duplicateReviewAuditLoading}>{duplicateReviewAuditLoading?'Loading decisions…':duplicateReviewAuditLoaded?'Refresh decision status':'Load decision status'}</button><button class="secondary" onclick={exportDuplicateReviewCsv} disabled={!duplicateGroups.length}>Export duplicate review</button></div></div>
      {#if duplicateReviewAuditError}<div class="message error">{duplicateReviewAuditError}</div>{/if}
      {#if duplicateReviewAuditLoaded}<div class="manager-kpis quality-kpis"><div><small>Candidate groups</small><strong>{duplicateGroups.length}</strong><span>Current visible lead set</span></div><div><small>Groups with recorded decisions</small><strong>{duplicateGroups.filter(g=>duplicateGroupAuditStatus(g).complete).length}</strong><span>All group records have matching note</span></div><div><small>Awaiting / incomplete</small><strong>{duplicateGroups.filter(g=>!duplicateGroupAuditStatus(g).complete).length}</strong><span>Includes groups outside the scan boundary</span></div><div><small>Lead records scanned</small><strong>{duplicateReviewAuditScope}</strong><span>Up to 200 candidate leads · 20 notes each</span></div></div>{:else}<p class="kpi-note">Load decision status to scan existing internal notes for previously recorded duplicate-review decisions. This is an opt-in read and does not change records.</p>{/if}
      <div class="manager-kpis quality-kpis"><div><small>Matching mobile groups</small><strong>{duplicateGroups.length}</strong><span>Maximum 150 groups shown</span></div><div><small>Records in groups</small><strong>{duplicateGroups.reduce((n,g)=>n+g.leads.length,0)}</strong><span>Primary and alternate numbers</span></div><div><small>Converted records</small><strong>{duplicateGroups.reduce((n,g)=>n+g.leads.filter(l=>l.stage==='converted').length,0)}</strong><span>Review before any consolidation</span></div><div><small>Open records</small><strong>{duplicateGroups.reduce((n,g)=>n+g.leads.filter(l=>!['converted','lost'].includes(l.stage)).length,0)}</strong><span>Active pipeline records</span></div></div>
      {#if duplicateGroups.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Match signal</th><th>Lead</th><th>Stage</th><th>Assigned to</th><th>Created</th><th>Actions</th></tr></thead><tbody>{#each duplicateGroups as group (group.key)}{@const audit=duplicateReviewAuditLoaded?duplicateGroupAuditStatus(group):null}{#each group.leads as lead (lead.id)}<tr><td><strong>{group.matchType==='mobile'?'Mobile':group.matchType==='email'?'Email':'Name + PIN'}</strong><small>{group.signal}</small></td><td><strong>{lead.name}</strong><small>{lead.leadNo} · {lead.mobile}{lead.alternateMobile?` / ${lead.alternateMobile}`:''}</small></td><td>{stageName(lead.stage)}</td><td>{lead.assignedTo || 'Unassigned'}</td><td>{formatTimestamp(lead.createdAt)}</td><td><div class="row-actions"><button class="text-button" onclick={()=>openEdit(lead)}>Review lead</button><button class="text-button" onclick={()=>openCallHistory(lead)}>Call history</button><button class="text-button" onclick={()=>openInternalNotes(lead)}>Notes</button></div></td></tr>{/each}<tr class="duplicate-decision-row"><td colspan="6">{#if duplicateReviewAuditLoaded}<strong>{audit?.complete?'Decision recorded':'Awaiting / incomplete'}</strong>{#if audit?.latest}<small>{audit.latest.decision} · {audit.latest.reviewedByName} · {formatTimestamp(audit.latest.reviewedAt)}</small>{:else}<small>No matching review decision found in scanned notes</small>{/if}{:else}<small>Decision status not loaded</small>{/if}<button class="secondary" onclick={()=>openDuplicateDecision(group)}>Record / update group decision · {group.leads.length} records</button></td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No candidate duplicate signals found in the currently visible leads.</div>{/if}
      <p class="kpi-note">This is a review queue, not an automatic merge. It does not delete, combine, reassign or change any lead. The existing duplicate-on-create validation remains active. Email and name/PIN matches are not proof of identity. Results are limited to leads visible to the signed-in role and the first 150 candidate groups. Decision-status scan reads up to 200 candidate leads and 20 recent internal notes per lead; groups with members outside that scan cannot be confirmed complete. A lead can appear in multiple groups.</p>
    </section>
    <section class="source-analytics panel">
      <div class="source-analytics-head"><div><p class="eyebrow">CRM DATA GOVERNANCE</p><h2>Lead data quality audit</h2><p class="muted">Find incomplete or inconsistent records before they affect callbacks, dispatch and reporting. Checks use the leads currently visible to your manager account.</p></div><button class="secondary" onclick={exportDataQualityCsv} disabled={!dataQualityIssues.length}>Export data quality CSV</button></div>
      <div class="manager-kpis quality-kpis"><div><small>Leads with issues</small><strong>{dataQualityLeadCount}</strong><span>Distinct records</span></div><div><small>Total issues</small><strong>{dataQualityIssues.length}</strong><span>Maximum 300 shown</span></div><div><small>High priority</small><strong>{dataQualityHighCount}</strong><span>Contact / follow-up / B2B address</span></div><div><small>Clean records</small><strong>{Math.max(0,leads.length-dataQualityLeadCount)}</strong><span>Passed these checks</span></div></div>
      {#if dataQualityIssues.length}<div class="source-table-wrap"><table class="performance-table source-table"><thead><tr><th>Lead</th><th>Issue</th><th>Severity</th><th>Stage</th><th>Assigned to</th><th>Action</th></tr></thead><tbody>{#each dataQualityIssues as item,i (`${item.lead.id}-${item.issue}-${i}`)}<tr><td><strong>{item.lead.name || 'Unnamed lead'}</strong><small>{item.lead.leadNo} · {item.lead.mobile || 'No mobile'}</small></td><td>{item.issue}</td><td><span class={`stage ${item.severity==='High'?'lost':'follow_up'}`}>{item.severity}</span></td><td>{stageName(item.lead.stage)}</td><td>{item.lead.assignedTo || 'Unassigned'}</td><td><button class="text-button" onclick={()=>openEdit(item.lead)}>Review / fix</button></td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No data-quality issues found in the currently visible leads.</div>{/if}
      <p class="kpi-note">Checks: customer name, 10-digit mobile, source, assignment, follow-up date for open leads, lost reason for lost leads, and B2B address / six-digit PIN code. Email and UTM values are optional and are not treated as errors. The report flags records; it does not edit them automatically.</p>
    </section>
  {/if}
  </div>
  {/if}
{/if}

{#if deleteLeadTarget}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !deletingLead) deleteLeadTarget=null;}}>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="delete-lead-title">
      <div class="modal-head"><div><p class="eyebrow">SUPER ADMIN · DESTRUCTIVE ACTION</p><h2 id="delete-lead-title">Delete {deleteLeadTarget.leadNo}?</h2><p class="form-intro">This permanently removes the lead document from the active CRM. It does not delete the linked customer, invoices or sales.</p></div><button class="icon-button" onclick={()=>deleteLeadTarget=null} aria-label="Close" disabled={deletingLead}>×</button></div>
      <div class="message error">The lead's existing call activities, internal notes, communications and audit-history subcollections are retained in Firestore and will no longer appear in the CRM. They are not automatically deleted.</div>
      <p class="muted">Customer: <strong>{deleteLeadTarget.name}</strong> · Mobile: <strong>{deleteLeadTarget.mobile}</strong></p>
      <div class="modal-foot"><button class="secondary" onclick={()=>deleteLeadTarget=null} disabled={deletingLead}>Cancel</button><button class="secondary crm-delete-lead-button" onclick={confirmLeadDeletion} disabled={deletingLead}>{deletingLead?'Deleting…':'Permanently delete lead'}</button></div>
    </section>
  </div>
{/if}

{#if targetEditUid}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingDailyTarget)targetEditUid='';}}>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="daily-target-title">
      <div class="modal-head"><div><p class="eyebrow">STAFF PERFORMANCE SETTINGS</p><h2 id="daily-target-title">Edit daily targets</h2><p class="form-intro">Set whole-number targets for this telecaller. Changes apply to the selected report date and future reports.</p></div><button class="icon-button" onclick={()=>targetEditUid=''} aria-label="Close" disabled={savingDailyTarget}>×</button></div>
      <div class="form-grid">
        <label>Calls per day<input type="number" min="1" max="10000" step="1" bind:value={targetDraft.calls}/></label>
        <label>Positive conversations<input type="number" min="1" max="10000" step="1" bind:value={targetDraft.positive}/></label>
        <label>Completed follow-ups<input type="number" min="1" max="10000" step="1" bind:value={targetDraft.followUps}/></label>
        <label>Attributed online orders<input type="number" min="1" max="10000" step="1" bind:value={targetDraft.onlineOrders}/></label>
      </div>
      <div class="modal-foot"><span class="muted">Default: 40 / 10 / 5 / 2</span><button class="secondary" onclick={()=>targetEditUid=''} disabled={savingDailyTarget}>Cancel</button><button class="primary" onclick={saveDailyTarget} disabled={savingDailyTarget}>{savingDailyTarget?'Saving…':'Save targets'}</button></div>
    </section>
  </div>
{/if}

{#if bulkCorrectionOpen}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingBulkCorrection && !correctionRetryLocked)closeBulkCorrectionReview();}}>
    <section class="modal bulk-correction-modal" role="dialog" aria-modal="true" aria-labelledby="bulk-correction-title">
      <div class="modal-head"><div><p class="eyebrow">MANAGER-ONLY DATA CORRECTION</p><h2 id="bulk-correction-title">{formCorrectionReview?'Review lead status correction':'Bulk correct '+bulkCorrectionTargets.length+' selected leads'}</h2><p class="form-intro">Choose only the fields that need correction. Nothing is changed until you review the preview and confirm.</p></div><button class="icon-button" onclick={()=>closeBulkCorrectionReview()} aria-label="Close" disabled={savingBulkCorrection||correctionRetryLocked}>×</button></div>
      {#if !bulkCorrectionPreviewed}
        <div class="form-grid">
          <label class="wide"><span><input type="checkbox" bind:checked={bulkCorrectionPriorityEnabled} disabled={!!formCorrectionReview}/> Correct priority</span><select bind:value={bulkCorrectionPriority} disabled={!bulkCorrectionPriorityEnabled||!!formCorrectionReview}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></label>
          <label class="wide"><span><input type="checkbox" bind:checked={bulkCorrectionFollowUpEnabled} disabled={!!formCorrectionReview}/> Correct follow-up date</span><input type="date" bind:value={bulkCorrectionFollowUpDate} disabled={!bulkCorrectionFollowUpEnabled||!!formCorrectionReview}/><small class="muted">Leave the date empty to clear the follow-up date.</small></label>
          <label class="wide"><span><input type="checkbox" bind:checked={bulkCorrectionStageEnabled} disabled={!!formCorrectionReview}/> Correct lead stage</span><select bind:value={bulkCorrectionStage} disabled={!bulkCorrectionStageEnabled||!!formCorrectionReview}><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="lost">Lost</option></select><small class="muted">Converted is recorded automatically after a successful POS invoice.</small></label>
          <label class="wide">Reason for correction <em>Required</em><textarea bind:value={bulkCorrectionReason} rows="3" maxlength="500" placeholder="Explain why these lead records need correction…"></textarea></label>
        </div>
        <p class="kpi-note">Maximum 200 leads. Preview is required. Each changed lead receives its own immutable audit record. A Lost-stage correction requires an existing lost reason.</p>
        <div class="modal-foot"><button class="secondary" onclick={()=>closeBulkCorrectionReview()}>Cancel</button><button class="primary" onclick={previewBulkCorrection} disabled={!bulkCorrectionFields.length || bulkCorrectionReason.trim().length<3}>Preview corrections</button></div>
      {:else}
        <div class="message">Review the proposed changes below. Only selected fields will be updated.</div>
        <div class="source-table-wrap"><table class="performance-table"><thead><tr><th>Lead</th>{#each bulkCorrectionFields as field}<th>{field==='followUpDate'?'Follow-up date':field==='source'?'Source':field==='priority'?'Priority':'Stage'}</th>{/each}</tr></thead><tbody>
          {#each bulkCorrectionTargets as lead (lead.id)}<tr><td><strong>{lead.leadNo}</strong><small>{lead.name}</small></td>{#each bulkCorrectionFields as field}<td>{field==='source'?`${lead.source} → ${correctionValue(lead,field)}`:field==='priority'?`${lead.priority} → ${correctionValue(lead,field)}`:field==='followUpDate'?`${lead.followUpDate||'—'} → ${correctionValue(lead,field)}`:`${stageName(lead.stage)} → ${correctionValue(lead,field)}`}</td>{/each}</tr>{/each}
        </tbody></table></div>
        <p class="kpi-note">Reason: {bulkCorrectionReason}. No automatic or silent corrections will be performed.</p>
        <div class="modal-foot"><button class="secondary" onclick={()=>{bulkCorrectionPreviewed=false;correctionPlan=null;}} disabled={savingBulkCorrection||correctionRetryLocked}>Back to edit</button><button class="secondary" onclick={()=>closeBulkCorrectionReview()} disabled={savingBulkCorrection||correctionRetryLocked}>Cancel</button><button class="primary" onclick={confirmBulkCorrection} disabled={savingBulkCorrection}>{savingBulkCorrection?'Applying…':correctionRetryLocked?'Retry unchanged correction':'Confirm and apply corrections'}</button></div>
      {/if}
    </section>
  </div>
{/if}

{#if duplicateDecisionGroup}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingDuplicateDecision&&!pendingDuplicateReview)duplicateDecisionGroup=null;}}>
    <section class="modal panel" role="dialog" aria-modal="true" aria-labelledby="duplicate-decision-title">
      <div class="modal-head"><div><p class="eyebrow">CRM DATA GOVERNANCE</p><h2 id="duplicate-decision-title">Record duplicate review</h2><p class="form-intro">This records a manager decision in each lead's existing internal notes. It does not merge, delete, relink or alter customer records.</p></div><button class="icon-button" onclick={()=>duplicateDecisionGroup=null} aria-label="Close" disabled={savingDuplicateDecision||!!pendingDuplicateReview}>×</button></div>
      <div class="call-form-grid"><div class="wide"><strong>Match signal · {duplicateDecisionGroup.matchType==='mobile'?'Mobile':duplicateDecisionGroup.matchType==='email'?'Email':'Name + PIN'} · {duplicateDecisionGroup.signal}</strong><div class="history-list">{#each duplicateDecisionGroup.leads as lead (lead.id)}<article class="history-item"><strong>{lead.leadNo} · {lead.name}</strong><p>{lead.mobile}{lead.alternateMobile?` / ${lead.alternateMobile}`:''} · {stageName(lead.stage)} · {lead.assignedTo || 'Unassigned'}</p></article>{/each}</div></div>
        <label class="wide">Review decision<select bind:value={duplicateDecision} disabled={!!pendingDuplicateReview||savingDuplicateDecision}><option value="separate">Separate customers — keep records independent</option><option value="same_customer">Same customer — retain separate lead records</option><option value="needs_review">Possible match — more evidence required</option></select></label>
        <label class="wide">Reason / evidence <em>Required</em><textarea bind:value={duplicateDecisionReason} disabled={!!pendingDuplicateReview||savingDuplicateDecision} rows="4" maxlength="1000" placeholder="Explain what was compared (name, address, order history, consent, etc.) and why this decision was reached…"></textarea></label>
      </div>
      <div class="modal-foot"><span class="muted">Atomic write · {duplicateDecisionGroup.leads.length} existing lead records</span><button class="secondary" onclick={()=>duplicateDecisionGroup=null} disabled={savingDuplicateDecision||!!pendingDuplicateReview}>Cancel</button><button class="primary" onclick={saveDuplicateDecision} disabled={savingDuplicateDecision || (!pendingDuplicateReview&&duplicateDecisionReason.trim().length<5)}>{savingDuplicateDecision?'Recording…':pendingDuplicateReview?'Retry same decision':'Record decision'}</button></div>
    </section>
  </div>
{/if}

{#if bulkAssignOpen}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingBulkAssignment && !pendingBulkAssignment)bulkAssignOpen=false;}}>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="bulk-assign-title">
      <div class="modal-head"><div><p class="eyebrow">BULK LEAD OWNERSHIP</p><h2 id="bulk-assign-title">Assign {selectedLeadIds.length} selected leads</h2><p class="form-intro">Each lead receives its own immutable assignment-history entry. Converted and lost leads are not excluded; review the selection before confirming.</p></div><button class="icon-button" onclick={()=>bulkAssignOpen=false} aria-label="Close" disabled={savingBulkAssignment || !!pendingBulkAssignment}>×</button></div>
      <div class="form-grid"><label class="wide">Assign all selected leads to<select bind:value={bulkAssignUid} disabled={!!pendingBulkAssignment || savingBulkAssignment}><option value="" disabled>Select an active telecaller</option>{#each assignableStaff as staff (staff.uid)}<option value={staff.uid}>{staff.name}{staff.email?` · ${staff.email}`:''}</option>{/each}</select></label><label class="wide">Reason for bulk transfer <em>Required</em><textarea bind:value={bulkAssignReason} disabled={!!pendingBulkAssignment || savingBulkAssignment} rows="3" maxlength="485" placeholder="Explain why these leads are being transferred…"></textarea></label></div>
      <p class="kpi-note">Maximum 200 leads per operation. Leads already owned by the selected telecaller are skipped. No lead or history is deleted.</p>
      <div class="modal-foot"><button class="secondary" onclick={()=>bulkAssignOpen=false} disabled={savingBulkAssignment || !!pendingBulkAssignment}>Cancel</button><button class="primary" onclick={confirmBulkAssignment} disabled={savingBulkAssignment || !bulkAssignUid || bulkAssignReason.trim().length<3 || selectedLeadIds.length>200}>{savingBulkAssignment?'Transferring…':pendingBulkAssignment?'Retry saved transfer':'Confirm bulk assignment'}</button></div>
    </section>
  </div>
{/if}

{#if reassignLeadTarget}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingReassignment && !pendingSingleAssignment)reassignLeadTarget=null;}}>
    <div class="modal panel" role="dialog" aria-modal="true" aria-labelledby="reassign-title">
      <div class="modal-head"><div><p class="eyebrow">LEAD OWNERSHIP</p><h2 id="reassign-title">Reassign · {reassignLeadTarget.leadNo}</h2><p class="form-intro">Choose an active telecaller. Firebase UID is handled automatically.</p></div><button class="icon-button" onclick={()=>reassignLeadTarget=null} aria-label="Close" disabled={savingReassignment || !!pendingSingleAssignment}>×</button></div>
      {#if loadingAssignableStaff}<div class="empty">Loading active telecallers…</div>{:else if !assignableStaff.length}<div class="empty">No active telecallers available.</div>{:else}
        <div class="form-grid"><label class="wide">Assign to<select bind:value={selectedStaffUid} disabled={!!pendingSingleAssignment || savingReassignment}><option value="" disabled>Select a telecaller</option>{#each assignableStaff as staff (staff.uid)}<option value={staff.uid} disabled={staff.uid===reassignLeadTarget.assignedToUid}>{staff.name}{staff.email?` · ${staff.email}`:''}{staff.uid===reassignLeadTarget.assignedToUid?' (Current owner)':''}</option>{/each}</select></label><label class="wide">Reason for reassignment <em>Required</em><textarea bind:value={reassignmentReason} disabled={!!pendingSingleAssignment || savingReassignment} rows="3" maxlength="500" placeholder="Explain why this lead is being transferred…"></textarea></label></div>
      {/if}
      <div class="modal-foot"><span class="muted">Transfer history will be recorded.</span><button class="secondary" onclick={()=>reassignLeadTarget=null} disabled={savingReassignment || !!pendingSingleAssignment}>Cancel</button><button class="primary" onclick={confirmReassignment} disabled={savingReassignment || loadingAssignableStaff || !selectedStaffUid || reassignmentReason.trim().length<3}>{savingReassignment?'Saving…':pendingSingleAssignment?'Retry same transfer':'Confirm reassignment'}</button></div>
    </div>
  </div>
{/if}

{#if assignmentHistoryLead}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget)assignmentHistoryLead=null;}}>
    <div class="modal panel history-modal" role="dialog" aria-modal="true" aria-labelledby="assignment-history-title">
      <div class="modal-head"><div><p class="eyebrow">LEAD OWNERSHIP AUDIT</p><h2 id="assignment-history-title">Assignment History · {assignmentHistoryLead.leadNo}</h2><p class="form-intro">Immutable transfer records, newest first. Each entry includes the previous owner, new owner, reason and staff member who made the change.</p></div><button class="icon-button" onclick={()=>assignmentHistoryLead=null} aria-label="Close">×</button></div>
      {#if assignmentHistoryLoading && !assignmentHistory.length}<div class="empty">Loading assignment history…</div>{:else if !assignmentHistory.length}<div class="empty">No reassignment records for this lead.</div>{:else}<div class="history-list">{#each assignmentHistory as item (item.id)}<article class="history-item"><div class="history-top"><strong>{item.previousAssignedTo || 'Unassigned'} → {item.newAssignedTo || 'Unknown owner'}</strong><time>{formatTimestamp(item.changedAt)}</time></div><p>{item.reason}</p><footer>Changed by {item.changedByName || item.changedBy || 'Unknown staff'}</footer></article>{/each}</div>{/if}
      <div class="modal-foot"><span class="muted">Showing {assignmentHistory.length} transfer records{assignmentHistoryHasMore?' · more available':' · all records loaded'}.</span>{#if assignmentHistoryHasMore}<button class="secondary" onclick={loadMoreAssignmentHistory} disabled={assignmentHistoryLoading}>{assignmentHistoryLoading?'Loading…':'Load more'}</button>{/if}<button class="secondary" onclick={()=>assignmentHistoryLead=null}>Close</button></div>
    </div>
  </div>
{/if}

{#if callLead}
 <div class="modal-backdrop smart-call-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget)closeCallPanel();}}>
 <div class="modal panel call-modal smart-call-panel" role="dialog" aria-modal="true" aria-labelledby="call-log-title">
  <div class="modal-head"><div><p class="eyebrow">CALL PANEL {callingSession?' · '+(sessionSeen.length+1)+' of '+sessionSize:''}</p><h2 id="call-log-title">{callLead.name}</h2><p class="form-intro">{callLead.leadNo} · {callLead.source} · {stageName(callLead.stage)}</p>{#if statusAllowed}<CrmStatusPill status={verifiedStatuses[callLead.id]??null} checking={statusChecking}/><button class="text-button" onclick={()=>statusRefresh++} disabled={statusChecking}>Refresh status</button>{/if}</div><button class="icon-button" onclick={closeCallPanel} disabled={loggingCall||callRetryPending} aria-label="Close">×</button></div>
  <div class="call-customer"><div><strong>{dialNumber(callLead.mobile,callLead.alternateMobile)||'No valid number'}</strong><span>{callLead.interest||'Interest not recorded'}</span></div><button class="primary" disabled={!!callTimer||loggingCall||callRetryPending} onclick={()=>dialCurrent(callLead!)}>Call customer</button></div>
  {#if callTimer}<div class="smart-timer" aria-label="Manual call timer"><div><small>Manual call estimate</small><strong>{durationLabel(elapsedManualSeconds(callTimer,timerTick))}</strong><small>{callTimer.phase}</small></div><div>{#if callTimer.phase==='running'}<button class="secondary" onclick={()=>callTimer=pauseManualTimer(callTimer!)} disabled={loggingCall||callRetryPending}>Pause</button>{:else if callTimer.phase==='paused'}<button class="secondary" onclick={()=>callTimer=resumeManualTimer(callTimer!)} disabled={loggingCall||callRetryPending}>Resume</button>{/if}{#if callTimer.phase!=='ended'}<a class="secondary" href={'tel:'+callTimer.phoneDialed}>Open dialer</a><button class="primary" onclick={()=>{callTimer=endManualTimer(callTimer!);durationEdit=elapsedManualSeconds(callTimer);}} disabled={loggingCall||callRetryPending}>End Call</button>{/if}</div>{#if callTimer.phase==='ended'}<label>Duration override (seconds)<input type="number" min="0" max="86400" step="1" bind:value={durationEdit} disabled={loggingCall||callRetryPending}/></label>{/if}</div>{/if}
  <div class="smart-call-context"><small>Last recorded result: {callLead.lastCallOutcome?.replaceAll('_',' ')||'Not recorded'}</small><button class="text-button" disabled={!!callTimer||loggingCall||callRetryPending} onclick={()=>{const l=callLead!;if(closeCallPanel())void openQueueLead(l,true);}}>Edit lead details</button></div>
  {#if callSaveNotice}<div class="message success" role="status">{callSaveNotice}</div>{/if}{#if lastSavedCallHandoff&&['owner','super_admin','manager','telecaller'].includes(userRole)}<button class="secondary" disabled={callDraftDirty()||loggingCall||callRetryPending||queueActionBusy} onclick={()=>void openPostCallTemplate()}>Choose approved WhatsApp template for {lastSavedCallHandoff.name}</button>{/if}
  {#if error}<div class="message error" role="alert">{error}</div>{/if}
  <div class="call-quick-outcomes" aria-label="Quick call outcomes">{#each [{key:'answered',label:'Answered'},{key:'interested',label:'Interested'},{key:'callback',label:'Call back'},{key:'no_answer',label:'No answer'},{key:'busy',label:'Busy'},{key:'switched_off',label:'Switched off'},{key:'not_interested',label:'Not interested'}] as option}<button type="button" class:active={callOutcome===option.key} class="secondary" disabled={loggingCall||callRetryPending} onclick={()=>callOutcome=option.key as CallOutcome}>{option.label}</button>{/each}</div>
  {#if callOutcome==='callback'}<label class="smart-check"><input type="checkbox" bind:checked={connectedReported} disabled={loggingCall||callRetryPending}/> Customer spoke during this call</label>{/if}
  <div class="call-form-grid"><label>Next follow-up date<input type="date" bind:value={nextCallDate} disabled={loggingCall||callRetryPending} min={today()}/><span class="call-date-shortcuts"><button class="text-button" disabled={loggingCall||callRetryPending} onclick={()=>setQuickFollowUp(1)}>Tomorrow</button><button class="text-button" disabled={loggingCall||callRetryPending} onclick={()=>setQuickFollowUp(3)}>In 3 days</button></span></label><label>Time (IST, optional)<input type="time" bind:value={nextCallTime} disabled={loggingCall||callRetryPending}/></label><label class="wide">Call notes<textarea bind:value={callNotes} disabled={loggingCall||callRetryPending} rows="2" maxlength="1200" placeholder="Short outcome / next action"/></label></div>
  <div class="smart-mini-history"><h3>Recent call history</h3>{#each callMiniHistory as item(item.id)}<div><b>{item.outcome.replaceAll('_',' ')}</b><small>{formatTimestamp(item.createdAt)} · {item.actor||'Staff name not recorded'} · {item.talkDurationSeconds===null?'Duration not recorded':durationLabel(item.talkDurationSeconds)+' talk estimate'}</small><span>{item.notes}</span></div>{:else}<small>No recent call records loaded.</small>{/each}</div>
  <div class="smart-panel-actions"><button class="secondary" disabled={callDraftDirty()||loggingCall||callRetryPending||['converted','lost'].includes(callLead.stage)} onclick={()=>void openSavedLeadOrder(callLead!)}>Create order / bill</button><button class="secondary" onclick={()=>void openVerifiedLeadChat(callLead!)} disabled={callDraftDirty()||callRetryPending||queueActionBusy}>Open WhatsApp chat</button></div>
  <div class="modal-foot"><small>Manual timer only; missed calls contribute zero talk. Future exact follow-up required for open leads.</small><button class="secondary" onclick={()=>saveCallLog(false)} disabled={loggingCall||callTimer!==null&&callTimer.phase!=='ended'}>{callRetryPending?'Retry unchanged':'Save call'}</button><button class="primary" onclick={()=>saveCallLog(true)} disabled={loggingCall||callTimer!==null&&callTimer.phase!=='ended'}>{loggingCall?'Saving…':'Save & Next Lead →'}</button></div>
 </div>
 </div>
{/if}

{#if historyLead}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget)historyLead=null;}}>
    <div class="modal panel history-modal" role="dialog" aria-modal="true" aria-labelledby="history-title">
      <div class="modal-head"><div><p class="eyebrow">CUSTOMER INTERACTION RECORD</p><h2 id="history-title">Call History · {historyLead.name}</h2><p class="form-intro">All recorded calls for this lead, newest first.</p></div><button class="icon-button" onclick={()=>historyLead=null} aria-label="Close">×</button></div>
      {#if historyLoading}<div class="empty">Loading call history…</div>{:else if !(activityHistory[historyLead.id]??[]).length}<div class="empty">No call activities have been recorded for this lead yet.</div>{:else}<div class="history-list">{#each activityHistory[historyLead.id] as item (item.id)}<article class="history-item"><div class="history-top"><strong>{item.outcome.replaceAll('_',' ').toUpperCase()}</strong><time>{formatTimestamp(item.createdAt)}</time></div><p>{item.notes}</p><footer>By {item.createdByName || item.createdBy || 'Unknown staff'}{#if item.completedFollowUpDate} · Completed due follow-up: {item.completedFollowUpDate}{:else} · Follow-up not marked completed{/if}{#if item.nextFollowUpDate} · Next follow-up: {item.nextFollowUpDate}{/if}</footer></article>{/each}</div>{/if}
      <div class="modal-foot"><span class="muted">Showing {activityHistory[historyLead.id]?.length ?? 0} call records{historyHasMore ? ' · more available' : ' · all records loaded'}.</span>{#if historyHasMore}<button class="secondary" onclick={loadMoreCallHistory} disabled={historyLoading}>{historyLoading?'Loading…':'Load more'}</button>{/if}<button class="secondary" onclick={()=>historyLead=null}>Close</button></div>
    </div>
  </div>
{/if}

{#if notesLead}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !savingInternalNote)notesLead=null;}}>
    <div class="modal panel history-modal" role="dialog" aria-modal="true" aria-labelledby="internal-notes-title">
      <div class="modal-head"><div><p class="eyebrow">PRIVATE STAFF COMMUNICATION</p><h2 id="internal-notes-title">Internal Notes · {notesLead.name}</h2><p class="form-intro">Visible only to CRM managers and the telecaller currently assigned to this lead. Notes are permanent and cannot be edited or deleted.</p></div><button class="icon-button" onclick={()=>notesLead=null} aria-label="Close" disabled={savingInternalNote}>×</button></div>
      {#if noteRetryPending}<p class="muted">Previous save unconfirmed. Retry unchanged to prevent duplicate notes.</p>{/if}
      <div class="call-form-grid"><label class="wide">Add a staff note <em>Internal only</em><textarea bind:value={internalNoteText} disabled={savingInternalNote||noteRetryPending} rows="3" maxlength="1500" placeholder="Record an objection, product preference, handover detail or next action…"></textarea></label></div>
      <div class="modal-foot"><span class="muted">{internalNoteText.length}/1500 characters</span><button class="primary" onclick={saveInternalNote} disabled={savingInternalNote || internalNoteText.trim().length<2}>{savingInternalNote?'Saving…':noteRetryPending?'Retry unchanged note':'Add note'}</button></div>
      {#if notesLoading && !internalNotes.length}<div class="empty">Loading internal notes…</div>{:else if !internalNotes.length}<div class="empty">No internal notes for this lead yet.</div>{:else}<div class="history-list">{#each internalNotes as note (note.id)}<article class="history-item"><div class="history-top"><strong>{note.createdByName || note.createdBy || 'Staff member'}</strong><time>{formatTimestamp(note.createdAt)}</time></div><p>{note.text}</p></article>{/each}</div>{/if}
      <div class="modal-foot"><span class="muted">Showing {internalNotes.length} notes{notesHasMore ? ' · more available' : ' · all notes loaded'}.</span>{#if notesHasMore}<button class="secondary" onclick={loadMoreInternalNotes} disabled={notesLoading}>{notesLoading?'Loading…':'Load more'}</button>{/if}<button class="secondary" onclick={()=>notesLead=null}>Close</button></div>
    </div>
  </div>
{/if}

{#if whatsappLead}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !whatsappSaving)whatsappLead=null;}}>
    <div class="modal panel history-modal" role="dialog" aria-modal="true" aria-labelledby="whatsapp-title">
      <div class="modal-head"><div><p class="eyebrow">CUSTOMER COMMUNICATION · WHATSAPP</p><h2 id="whatsapp-title">WhatsApp · {whatsappLead.name}</h2><p class="form-intro">Prepare a message, open WhatsApp, then record the outcome manually. CRM does not verify delivery or read status.</p></div><button class="icon-button" onclick={()=>whatsappLead=null} aria-label="Close">×</button></div>
      {#if communicationRetryType}<p class="muted">Previous record unconfirmed. Retry the same outcome to prevent duplicates.</p>{/if}
      <div class="call-form-grid"><label>Message template<select disabled={whatsappSaving||!!communicationRetryType} onchange={(e)=>{const value=(e.currentTarget as HTMLSelectElement).value; const item=whatsappTemplates.find(t=>t.label===value); if(item)applyWhatsAppTemplate(item.text);}}><option value="">Choose a template…</option>{#each whatsappTemplates as item}<option value={item.label}>{item.label}</option>{/each}</select></label><label>Customer mobile<input value={whatsappLead.mobile} readonly/></label><label class="wide">Message<textarea bind:value={whatsappMessage} disabled={whatsappSaving||!!communicationRetryType} rows="5" maxlength="2000" placeholder="Write your WhatsApp message…"></textarea></label></div>
      <div class="modal-foot"><button class="secondary" onclick={()=>recordWhatsAppEvent('prepared')} disabled={whatsappSaving || whatsappMessage.trim().length<2 || (!!communicationRetryType&&communicationRetryType!=='prepared')}>{communicationRetryType==='prepared'?'Retry previous record':'Log as prepared'}</button><button class="primary" onclick={()=>{launchWhatsAppChat();}} disabled={!whatsappMessage.trim()}>Open WhatsApp</button></div>
      <div class="modal-foot"><span class="muted">After sending, record it manually. These are staff-entered events, not WhatsApp API receipts.</span><button class="secondary" onclick={()=>recordWhatsAppEvent('sent_manual')} disabled={whatsappSaving || whatsappMessage.trim().length<2 || (!!communicationRetryType&&communicationRetryType!=='sent_manual')}>{communicationRetryType==='sent_manual'?'Retry previous record':'Record sent'}</button><button class="secondary" onclick={()=>recordWhatsAppEvent('customer_replied')} disabled={whatsappSaving || whatsappMessage.trim().length<2 || (!!communicationRetryType&&communicationRetryType!=='customer_replied')}>{communicationRetryType==='customer_replied'?'Retry previous record':'Record reply'}</button></div>
      <h3 class="history-section-title">Communication history</h3>
      {#if whatsappLoading}<div class="empty">Loading communication history…</div>{:else if !whatsappLogs.length}<div class="empty">No WhatsApp events recorded for this lead.</div>{:else}<div class="history-list">{#each whatsappLogs as item (item.id)}<article class="history-item"><div class="history-top"><strong>{item.eventType.replaceAll('_',' ').toUpperCase()}</strong><time>{formatTimestamp(item.createdAt)}</time></div><p>{item.message}</p><footer>Recorded by {item.createdByName || item.createdBy || 'Staff member'}</footer></article>{/each}</div>{/if}
      <div class="modal-foot"><button class="secondary" onclick={()=>whatsappLead=null}>Close</button></div>
    </div>
  </div>
{/if}

{#if formOpen}
  <div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget && !saving)closeForm();}}>
    <div class="modal panel" role="dialog" aria-modal="true" aria-labelledby="lead-form-title">
      <div class="modal-head"><div><p class="eyebrow">WELLWITH CRM · CUSTOMER PIPELINE</p><h2 id="lead-form-title">{'Update lead'}</h2><p class="form-intro">Capture the conversation once. These details can be reused for online billing and dispatch.</p></div><button class="icon-button" onclick={closeForm} aria-label="Close" disabled={!!metadataPending || saving}>×</button></div>
      {#if error}<p class="message error" role="alert">{error}</p>{:else if metadataPending}<p class="message" role="status">Previous correction is awaiting confirmation. Retry the exact saved details.</p>{/if}
      <div class="form-sections" inert={!!metadataPending || saving}>
        <section class="form-section"><div class="section-title"><span class="section-icon">01</span><div><h3>Customer details</h3><p>Who are you speaking with?</p></div></div><div class="form-grid">
          <label>Customer / lead name <em>Required</em><input bind:value={form.name} disabled={userRole==='cashier'&&!!editingId} maxlength="100" placeholder="Enter full name" autocomplete="name"/></label>
          <label>Primary mobile <em>Required</em><input bind:value={form.mobile} disabled={userRole==='cashier'&&!!editingId} inputmode="numeric" maxlength="15" placeholder="10-digit mobile number" autocomplete="tel"/></label>
          <label>Alternate mobile <small>Optional</small><input bind:value={form.alternateMobile} disabled={userRole==='cashier'&&!!editingId} inputmode="numeric" maxlength="15" placeholder="Backup contact number"/></label>
          <label>Email address <small>Optional</small><input type="email" bind:value={form.email} maxlength="120" placeholder="name@example.com" autocomplete="email"/></label>
          <label>Customer type<select bind:value={form.customerType} disabled={userRole==='cashier'&&!!editingId}><option value="retail">Retail customer</option><option value="online">Online / D2C</option><option value="b2b">B2B / Retailer</option></select></label>
          <label>Link existing customer<select bind:value={form.customerId} disabled={userRole==='cashier'&&!!editingId||customerOptionsLoading||!!customerOptionsError}><option value="">Not linked yet</option>{#if form.customerId&&!customers.some(c=>c.id===form.customerId)}<option value={form.customerId}>Existing linked customer</option>{/if}{#each customers as c}<option value={c.id}>{c.name} · {c.mobile}</option>{/each}</select>{#if customerOptionsLoading}<small>Loading customer links…</small>{:else if customerOptionsError}<small>{customerOptionsError}</small><button type="button" class="text-button" onclick={requestFormCustomerOptions}>Retry customer links</button>{/if}</label>
        </div></section>
        <section class="form-section"><div class="section-title"><span class="section-icon">02</span><div><h3>Delivery address</h3><p>Complete this before creating an online bill for dispatch.</p></div></div><div class="form-grid">
          <label class="wide">Full delivery address<textarea bind:value={form.address} rows="2" maxlength="500" placeholder="House / flat, street, area and landmark" autocomplete="street-address"></textarea></label>
          <label>City / town<input bind:value={form.city} maxlength="100" placeholder="City or town" autocomplete="address-level2"/></label><label>State<input bind:value={form.state} maxlength="100" placeholder="State" autocomplete="address-level1"/></label>
          <label>PIN code<input value={form.pincode} oninput={handleLeadPinInput} inputmode="numeric" maxlength="6" placeholder="6-digit PIN code" autocomplete="postal-code"/></label>
          <label>Post office<input bind:value={form.postOffice} maxlength="120" placeholder="Enter post office manually"/></label>
        </div></section>
        <section class="form-section"><div class="section-title"><span class="section-icon">03</span><div><h3>Lead qualification</h3><p>Track the enquiry and next action.</p></div></div><div class="form-grid">
          <label>Product / service interest<input bind:value={form.interest} maxlength="120" placeholder="e.g. Sea Buckthorn Pulp"/></label><label>Lead source<input value={form.source} readonly /></label>{#if userRole !== 'telecaller'&&userRole!=='cashier'}<label>Campaign attribution<select bind:value={form.campaignId}><option value=''>Not campaign-attributed</option>{#each campaignOptions as campaign}<option value={campaign.id}>{campaign.campaignCode} · {campaign.name} ({campaign.platform})</option>{/each}</select><small>{form.utmCampaign ? 'Matched from the incoming tracking link where possible. Verify before saving.' : 'Select the campaign that generated this enquiry. Leave blank for organic or unknown origin.'}</small></label>{/if}{#if form.utmSource || form.utmCampaign || form.utmMedium || form.utmContent || form.utmTerm}<div class="wide" style="border:1px solid #dce8dc;border-radius:9px;padding:10px;background:#f6faf5"><strong style="font-size:10px;color:#315d45">UTM tracking captured from link</strong><small style="display:block;margin-top:5px;color:#657469">{[form.utmSource && `Source: ${form.utmSource}`,form.utmMedium && `Medium: ${form.utmMedium}`,form.utmCampaign && `Campaign: ${form.utmCampaign}`,form.utmContent && `Content: ${form.utmContent}`,form.utmTerm && `Term: ${form.utmTerm}`].filter(Boolean).join(' · ')}</small></div>{/if}
          <label>Pipeline stage<select bind:value={form.stage} disabled={userRole==='cashier'||(editingId !== '' && leads.find(l=>l.id===editingId)?.stage === 'converted')}><option value="new">New</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option>{#if editingId !== '' && leads.find(l=>l.id===editingId)?.stage === 'converted'}<option value="converted" disabled>Converted · POS invoice linked</option>{/if}<option value="lost">Lost</option></select>{#if editingId !== '' && leads.find(l=>l.id===editingId)?.stage === 'converted'}<small>Conversion is locked to the completed POS invoice.</small>{/if}</label><label>Priority<select bind:value={form.priority} disabled={userRole==='cashier'&&!!editingId}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></label>
          {#if form.stage === 'lost'}<label>Reason for lost <em>Required</em><select bind:value={form.lostReason}><option value="">Select reason</option><option value="price">Price concern</option><option value="not_interested">Not interested</option><option value="competitor">Purchased competitor product</option><option value="no_response">Unable to reach</option><option value="invalid">Invalid enquiry</option><option value="other">Other</option></select></label>{/if}<label>Follow-up date<input type="date" bind:value={form.followUpDate} min={today()} disabled={userRole==='cashier'&&!!editingId}/></label><label>Estimated order value <span class="input-prefix"><b>₹</b><input type="number" min="0" step="1" bind:value={form.estimatedValue} disabled={userRole==='cashier'&&!!editingId} placeholder="0"/></span></label>
          <label>Assigned telecaller<input bind:value={form.assignedTo} disabled={userRole==='cashier'} maxlength="100" placeholder="Staff member responsible for this lead"/></label>{#if userRole !== 'telecaller'&&userRole!=='cashier'}<label>Assigned staff Firebase UID<input bind:value={form.assignedToUid} maxlength="128" placeholder="Firebase Auth UID"/><small>Internal assignment identifier. New leads default to the signed-in user's UID.</small></label>{/if}<label class="wide">Call notes / customer requirements<textarea bind:value={form.notes} rows="3" maxlength="1500" placeholder="Product questions, preferences, objections, promised callback…"></textarea></label>
        </div></section>
      </div>
      <div class="modal-foot"><span class="muted">Saved securely in Wellwith OS Firestore.</span><button class="secondary" onclick={closeForm} disabled={saving || !!metadataPending}>Cancel</button><button class="primary" onclick={saveLead} disabled={saving}>{saving?'Saving…':metadataPending?'Retry saved correction':'Save changes'}</button></div>
    </div>
  </div>
{/if}
</div>
