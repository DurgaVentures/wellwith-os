<script lang="ts">
  import { currentExhibitionActivationEligible, exhibitionEnableVersion, indiaExhibitionDateKey } from './exhibitionEnableVersion';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, where, setDoc, addDoc, updateDoc, serverTimestamp, orderBy, limit } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import ExhibitionManagerOverview from '../exhibition/ExhibitionManagerOverview.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import {sameExhibitionLocation,exhibitionPosRoles} from '../../../functions/src/exhibition/multiExhibitionPolicy';

  let {embedded=false,view='all'}:{embedded?:boolean;view?:'events'|'visitors'|'all'}=$props();
  let showCreate=$state(false);
  let managerEventId=$state('');
  let managerSection=$state<'overview'|'staff'|'stock'|'billing'|'finance'|'closing'>('overview');
  let allEventSettings=$state(false);
  function selectManagerEvent(id:string){managerEventId=id;managerSection='overview';allEventSettings=false;}
  function selectManagerSection(section:typeof managerSection){managerSection=section;allEventSettings=false;}
  let eventFilter=$state('all');
  type Product = { id: string; name: string; sku: string; unit: string; status: string };
  type ExhibitionEvent = { id: string; eventName: string; venue: string; city: string; state: string; pincode: string; startDate: string; endDate: string; status: string; stockScopeVersion?:number; staffUids?:string[]; isPosConfig?: boolean; stockReconciliation?: Record<string, unknown>; updatedAt?:unknown; createdAt?:unknown; closedAt?:unknown; closedBy?:unknown };
  type SaleLine = { productId?: string; sku?: string; productName?: string; quantity?: number };
  type SaleRecord = { id:string; exhibitionId?:string; exhibitionName?:string; channel?:string; status?:string; saleDate?:string; createdAt?:any; items?:SaleLine[] };
  type PurchaseReceipt = { id:string; exhibitionId?:string; exhibitionName?:string; productId?:string; quantity?:number; receivedDate?:string; createdAt?:any };
  type Capture = { name: string; mobile: string; interestedProducts: string[]; notes: string; whatsappConsent: boolean };
  const blank = (): Capture => ({ name: '', mobile: '', interestedProducts: [], notes: '', whatsappConsent: false });

  let form = $state<Capture>(blank());
  let products = $state<Product[]>([]);
  let exhibitions = $state<ExhibitionEvent[]>([]);
  let selectedEventId = $state('');
  let profileRole = $state('');
  type ExecutionStatus={executionVersion:1;state:'off'|'ready';version:string|null;canActivate:boolean};
  type ExecutionActivation={action:'activateExecution';executionVersion:1;expectedVersion:string|null;requestId:string;confirmed:true};
  let executionState=$state<ExecutionStatus|null>(null),executionBusy=$state(false),executionError=$state('');
  const readinessKey=(uid:string)=>'wellwith-multi-exhibition-release-v1:'+uid;
  async function readExecution(){
    const uid=auth?.currentUser?.uid;if(!uid||!functions||!canManageExhibitions)return;executionBusy=true;executionError='';
    try{const r=(await httpsCallable<{action:'executionStatus'},ExecutionStatus>(functions,'manageExhibitionStaff')({action:'executionStatus'})).data;if(auth?.currentUser?.uid!==uid)return;if(r.executionVersion!==1||!['off','ready'].includes(r.state))throw Error('Multi-exhibition readiness not confirmed.');executionState=r;}
    catch{if(auth?.currentUser?.uid===uid)executionState=null;}finally{executionBusy=false;}
  }
  async function activateExecution(){
    const uid=auth?.currentUser?.uid;if(!uid||!functions||executionState?.state!=='off'||!executionState.canActivate||executionBusy)return;
    executionBusy=true;executionError='';
    try{const raw=sessionStorage.getItem(readinessKey(uid));const p:ExecutionActivation=raw?JSON.parse(raw):{action:'activateExecution',executionVersion:1,expectedVersion:executionState.version,requestId:crypto.randomUUID(),confirmed:true};if(!raw)sessionStorage.setItem(readinessKey(uid),JSON.stringify(p));const r=(await httpsCallable<ExecutionActivation,ExecutionStatus>(functions,'manageExhibitionStaff')(p)).data;if(auth?.currentUser?.uid!==uid)return;if(r.state!=='ready'||r.executionVersion!==1)throw Error('Activation not confirmed.');sessionStorage.removeItem(readinessKey(uid));executionState=r;notice='Multi-exhibition is ready.';}
    catch(e){if(auth?.currentUser?.uid===uid)executionError=e instanceof Error?e.message:'Readiness activation not confirmed. Retry exact request.';}finally{executionBusy=false;}
  }

  let staffEvent=$state<ExhibitionEvent|null>(null),staffOptions=$state<{uid:string;name:string;role:string}[]>([]),staffSelected=$state<string[]>([]),staffLoading=$state(false),staffSaving=$state(false),staffError=$state('');
  type StaffRequest={executionVersion:1;eventId:string;expectedVersion:string;requestId:string;staffUids:string[]};
  let staffRequest=$state<{uid:string;payload:StaffRequest}|null>(null);
  const staffRecoveryKey=(uid:string)=>'wellwith-exhibition-staff-v1:'+uid;
  async function editStaff(event:ExhibitionEvent){
    if(!db||!auth?.currentUser||!canManageExhibitions||executionState?.state!=='ready'||event.isPosConfig||event.status==='closed'||staffSaving)return;
    const uid=auth.currentUser.uid;staffEvent=event;staffError='';staffLoading=true;staffSelected=[...(event.staffUids??[])];
    try{
      // The permitted active staff query matches the existing users rules.
      const roles=[...exhibitionPosRoles].filter(r=>r!=='super_admin');
      const [rows,self]=await Promise.all([getDocs(query(collection(db,'users'),where('status','==','active'),where('role','in',roles))),getDoc(doc(db,'users',uid))]);
      if(auth?.currentUser?.uid!==uid||staffEvent?.id!==event.id)return;
      const candidates=new Map(rows.docs.map(d=>[d.id,{uid:d.id,name:String(d.data().displayName??d.data().name??d.data().email??d.id),role:String(d.data().role)}]));
      if(self.exists()&&self.data().status==='active'&&exhibitionPosRoles.has(self.data().role))candidates.set(uid,{uid,name:String(self.data().displayName??self.data().name??self.data().email??uid),role:String(self.data().role)});
      staffOptions=[...candidates.values()].sort((a,b)=>a.name.localeCompare(b.name));
      if(staffSelected.some(id=>!candidates.has(id)))staffError='An existing staff assignment is no longer active. Remove it before saving.';
      // Restore exactly one lost-response request from this owner's browser.
      const stored=sessionStorage.getItem(staffRecoveryKey(uid));
      if(stored){const saved=JSON.parse(stored);if(saved.uid===uid&&saved.payload?.eventId===event.id&&typeof saved.payload?.requestId==='string'&&Array.isArray(saved.payload.staffUids)){staffRequest=saved;staffSelected=[...saved.payload.staffUids];staffError='Previous assignment outcome was not confirmed. Retry the same request.';}}
    }catch(e){if(auth?.currentUser?.uid===uid)staffError=e instanceof Error?e.message:'Unable to load staff.';}
    finally{staffLoading=false;}
  }
  function setStaff(uid:string,checked:boolean){if(staffSaving||staffRequest)return;staffSelected=checked?[...new Set([...staffSelected,uid])]:staffSelected.filter(id=>id!==uid);}
  async function saveStaff(){
    const uid=auth?.currentUser?.uid;if(!uid||!functions||!staffEvent||!canManageExhibitions||executionState?.state!=='ready'||staffSaving||staffLoading)return;
    try{
      if(!staffRequest){const expectedVersion=exhibitionEnableVersion(staffEvent);if(!expectedVersion||expectedVersion.startsWith('created:'))throw Error('Refresh the event to obtain a current assignment version.');
        const payload={executionVersion:1 as const,eventId:staffEvent.id,expectedVersion,requestId:crypto.randomUUID(),staffUids:[...staffSelected].sort()};staffRequest={uid,payload};sessionStorage.setItem(staffRecoveryKey(uid),JSON.stringify(staffRequest));}
      const request=staffRequest;if(request.uid!==uid)return;
      staffSaving=true;staffError='';
      const result=(await httpsCallable<StaffRequest,{id:string;staffUids:string[];replayed:boolean}>(functions,'manageExhibitionStaff')(request.payload)).data;
      if(auth?.currentUser?.uid!==uid||staffRequest?.payload.requestId!==request.payload.requestId)return;
      if(result.id!==request.payload.eventId||JSON.stringify(result.staffUids)!==JSON.stringify(request.payload.staffUids))throw Error('Staff assignment not confirmed.');
      sessionStorage.removeItem(staffRecoveryKey(uid));staffRequest=null;staffEvent=null;await load();notice='Staff assigned to this exhibition.';
    }catch(e){if(auth?.currentUser?.uid!==uid)return;staffError=e instanceof Error?e.message:'Assignment not confirmed.';
      if(/^(?:functions\/)?(?:invalid-argument|permission-denied|unauthenticated|failed-precondition|already-exists|not-found)$/.test(String((e as {code?:string})?.code??''))){staffRequest=null;sessionStorage.removeItem(staffRecoveryKey(uid));await load();staffEvent=exhibitions.find(e=>e.id===staffEvent?.id)??null;}}
    finally{staffSaving=false;}
  }

  let eventForm = $state({ eventName: '', venue: '', city: '', state: 'Karnataka', pincode: '', startDate: '', endDate: '' });
  let recent = $state<Record<string, unknown>[]>([]);
  let recentError = $state('');
  let loading = $state(true);
  let saving = $state(false);
  let eventSaving = $state(false);
  type EventDetails={eventName:string;venue:string;city:string;state:string;pincode:string;startDate:string;endDate:string};
  type EventRequest={action:'create'|'import';event:EventDetails;requestId:string;executionVersion?:1};
  let pendingEvent=$state<{uid:string;request:EventRequest}|null>(null);
  type EnableRequest={eventId:string;expectedStatus:string;expectedVersion:string;requestId:string};
  let pendingEnable=$state<{uid:string;operation:'enableUpcomingExhibition'|'activateCurrentExhibition';request:EnableRequest}|null>(null);
  let eventLocked=$derived(Boolean(pendingEvent||pendingEnable));
  function upcomingEnableEligible(event:ExhibitionEvent){
    return eventDisplayStatus(event)==='Upcoming'&&['closed','draft','planned','upcoming'].includes(event.status)&&!!exhibitionEnableVersion(event)&&event.stockReconciliation===undefined&&event.closedAt===undefined&&event.closedBy===undefined;
  }
  async function retryEnable(){
    const saved=pendingEnable;
    if(!saved||saved.uid!==auth?.currentUser?.uid||!functions||!canManageExhibitions||eventSaving)return;
    eventSaving=true;error='';notice='';
    try{
      const result=await httpsCallable<EnableRequest,{id:string;replayed:boolean}>(functions,saved.operation)(saved.request);
      if(result.data?.id!==saved.request.eventId)throw new Error('Exhibition activation not confirmed.');
      if(auth?.currentUser?.uid!==saved.uid||pendingEnable?.request.requestId!==saved.request.requestId)return;
      pendingEnable=null;await load();notice='Exhibition activated.';
    }catch(e){
      if(auth?.currentUser?.uid!==saved.uid||pendingEnable?.request.requestId!==saved.request.requestId)return;
      const code=String((e as {code?:string})?.code??'');
      if(/^(?:functions\/)?(?:invalid-argument|permission-denied|unauthenticated|failed-precondition|already-exists|not-found)$/.test(code))pendingEnable=null;
      error=e instanceof Error?e.message:'Unable to update exhibition.';
      if(pendingEnable)error+=' Retry the unchanged exhibition enable request.';
    }finally{eventSaving=false;}
  }
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let savedCount = $state(0);
  let closingEvent = $state<ExhibitionEvent | null>(null);
  type ClosureVariance={saleId:string;invoiceNo:string;itemIndex:number;productId:string;productName:string;quantity:number;reviewDigest:string;reviewed:boolean};
  type ClosureReview={status:string;reviewDigest:string;beginBlockers:string[];finalBlockers:string[];activeShifts:number;pendingShifts:number;pendingHeld:number;pendingAttempts:number;unsettledSales:number;stockMismatch:number;stockRemaining:number;returnedToStoreUnits:number;openVariances:number;malformedVariance:number;variances:ClosureVariance[]};
  type ClosureRequest={action:'beginClosing'|'finish'|'reviewVariance';eventId:string;reviewDigest:string;requestId:string;saleId?:string;itemIndex?:number;quantity?:number;reason?:string};
  let scopedClosingEvent=$state<ExhibitionEvent|null>(null),closureReview=$state<ClosureReview|null>(null),closureBusy=$state(false),closureError=$state(''),closurePending=$state<{uid:string;payload:ClosureRequest}|null>(null),varianceReason=$state<Record<string,string>>({});
  let pendingPaymentRows=$state<{attemptId:string;uid:string;drawerId:string;amountPaise:number;paymentMode:string;saleDate:string}[]>([]),paymentReasons=$state<Record<string,string>>({});
  const closureKey=(uid:string)=>'wellwith-exhibition-closure-v1:'+uid;
  async function scopedClosePreview(event:ExhibitionEvent){
    if(!functions||!canManageExhibitions||!auth?.currentUser||closureBusy)return;
    const uid=auth.currentUser.uid;scopedClosingEvent=event;closureBusy=true;closureError='';closureReview=null;
    try{
      const old=sessionStorage.getItem(closureKey(uid));if(old){const saved=JSON.parse(old);if(saved.uid!==uid||saved.payload?.eventId!==event.id)throw Error('Recover the previous event closing request first.');closurePending=saved;}
      const [review,attempts]=await Promise.all([httpsCallable<{action:'preview';eventId:string},ClosureReview>(functions,'manageExhibitionClosure')({action:'preview',eventId:event.id}),httpsCallable<{action:'listEventOutstanding';eventId:string},{attempts:typeof pendingPaymentRows}>(functions,'manageExhibitionPosAttempt')({action:'listEventOutstanding',eventId:event.id})]);
      if(auth?.currentUser?.uid!==uid||scopedClosingEvent?.id!==event.id)return;
      if(!review.data.reviewDigest||!Array.isArray(review.data.beginBlockers)||!Array.isArray(review.data.finalBlockers)||!Array.isArray(review.data.variances)||!Array.isArray(attempts.data.attempts))throw Error('Closing review was not confirmed.');
      closureReview=review.data;pendingPaymentRows=attempts.data.attempts;
    }catch(e){if(auth?.currentUser?.uid===uid)closureError=e instanceof Error?e.message:'Unable to review event closure.';}finally{closureBusy=false;}
  }
  async function submitClosure(action:'beginClosing'|'finish'|'reviewVariance',row?:ClosureVariance){
    const uid=auth?.currentUser?.uid,event=scopedClosingEvent;if(!uid||!functions||!event||!canManageExhibitions||closureBusy)return;
    if(!closurePending){if(!closureReview)return;
      const reason=row?varianceReason[row.reviewDigest]?.trim()??'':'';
      if(action==='reviewVariance'&&(!row||reason.length<12)){closureError='Record an actual physical variance explanation (at least 12 characters).';return;}
      const payload:ClosureRequest={action,eventId:event.id,reviewDigest:row?.reviewDigest??closureReview.reviewDigest,requestId:crypto.randomUUID(),...(row?{saleId:row.saleId,itemIndex:row.itemIndex,quantity:row.quantity,reason}:{})};
      try{closurePending={uid,payload};sessionStorage.setItem(closureKey(uid),JSON.stringify(closurePending));}catch{closurePending=null;closureError='Recovery storage unavailable; no closing action sent.';return;}
    }
    const saved=closurePending;if(saved.uid!==uid||saved.payload.eventId!==event.id)return;
    closureBusy=true;closureError='';
    try{const r=(await httpsCallable<ClosureRequest,{saved:boolean;eventId:string;status?:string}>(functions,'manageExhibitionClosure')(saved.payload)).data;if(auth?.currentUser?.uid!==uid)return;if(!r.saved||r.eventId!==event.id)throw Error('Closing action was not confirmed.');
      sessionStorage.removeItem(closureKey(uid));closurePending=null;await load();notice=saved.payload.action==='finish'?'Exhibition closed with exact stock and payment reconciliation.':'Exhibition closing record saved.';scopedClosingEvent=exhibitions.find(e=>e.id===event.id)??event;
    }catch(e){if(auth?.currentUser?.uid!==uid)return;closureError=e instanceof Error?e.message:'Closing action not confirmed.';if(/^(?:functions\/)?(?:failed-precondition|invalid-argument|permission-denied|not-found|already-exists)$/.test(String((e as {code?:string})?.code??''))){sessionStorage.removeItem(closureKey(uid));closurePending=null;}else closureError+=' Retry the exact saved request.';}
    finally{closureBusy=false;}
    if(!closurePending&&scopedClosingEvent&&auth?.currentUser?.uid===uid)await scopedClosePreview(scopedClosingEvent);
  }
  async function reconcileOutstandingPayment(attemptId:string){
    const uid=auth?.currentUser?.uid,event=scopedClosingEvent,reason=paymentReasons[attemptId]?.trim()??'';if(!uid||!functions||!event||closureBusy||reason.length<8)return;
    if(!confirm('Confirm that the original payment was not collected, or has been physically reconciled. This only closes the pending record: it does not refund money or create an invoice.'))return;
    closureBusy=true;closureError='';
    try{const r=(await httpsCallable(functions,'manageExhibitionPosAttempt')({action:'cancelPrepared',attemptId,paymentResolutionConfirmed:true,reason})).data as {status?:string;attemptId?:string};if(auth?.currentUser?.uid!==uid)return;if(r.status!=='cancelled'||r.attemptId!==attemptId)throw Error('Payment reconciliation was not confirmed.');notice='Pending payment record resolved without posting another invoice.';}
    catch(e){if(auth?.currentUser?.uid===uid)closureError=e instanceof Error?e.message:'Payment resolution not confirmed.';}finally{closureBusy=false;}
    await scopedClosePreview(event);
  }
  function duplicateEvent(event:ExhibitionEvent){if(eventSaving||eventLocked)return;showCreate=true;eventForm={...eventDetails(event),eventName:event.eventName,startDate:'',endDate:''};}

  let closingRows = $state<{ productId: string; productName: string; sku: string; unit: string; openingQty: string; purchasedQty: number; soldQty: number; remainingQty: string }[]>([]);
  let closingRemarks = $state('');
  let closingReturnedConfirmed = $state(false);
  let closingSaving = $state(false);

  const localDateKey = () => {
    const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  };
  const eventIsInDateRange = (event: ExhibitionEvent) => {const day=event.stockScopeVersion===1?indiaExhibitionDateKey():localDateKey();return !!event.startDate&&!!event.endDate&&day>=event.startDate&&day<=event.endDate;};
  const eventDisplayStatus = (event: ExhibitionEvent) => {
    const today = event.stockScopeVersion===1?indiaExhibitionDateKey():localDateKey();
    if(event.status==='closing')return 'Closing';
    if (event.startDate && today < event.startDate) return 'Upcoming';
    if (event.endDate && today > event.endDate) return event.status === 'closed' ? 'Closed' : 'Completed';
    return event.status === 'active' ? 'Active' : 'Closed';
  };
  // An event is available for capture/POS only when enabled and within its dates.
  const activeExhibitions = $derived(exhibitions.filter(e => e.status === 'active' && eventIsInDateRange(e)));
  const selectedExhibition = $derived(activeExhibitions.find(e => e.id === selectedEventId) ?? (activeExhibitions.length === 1 ? activeExhibitions[0] : null));
  const canManageExhibitions = $derived(['super_admin', 'owner', 'manager'].includes(profileRole));
  $effect(()=>{if(view==='visitors'&&authorized&&!loading)void loadRecent();});
  const hasManagerOverview=$derived(canManageExhibitions&&canAccessModule(profileRole,'exhibitionAnalytics'));
  const focusedManagerEvent=$derived(exhibitions.find(e=>e.id===managerEventId));
  const visibleManagementEvents=$derived(hasManagerOverview&&!allEventSettings?exhibitions.filter(e=>e.id===managerEventId):exhibitions.filter(e=>eventFilter==='all'||eventDisplayStatus(e)===eventFilter||(eventFilter==='Closed'&&eventDisplayStatus(e)==='Completed')));
  const digits = (value: string) => value.replace(/\D/g, '');
  const normalizedMobile = (value: string) => {
    let mobile = digits(value);
    if (mobile.length === 12 && mobile.startsWith('91')) mobile = mobile.slice(2);
    if (mobile.length === 11 && mobile.startsWith('0')) mobile = mobile.slice(1);
    return mobile;
  };

  async function load() {
    loading = true; error = '';
    if(pendingEvent&&pendingEvent.uid!==auth?.currentUser?.uid)pendingEvent=null;
    if(pendingEnable&&pendingEnable.uid!==auth?.currentUser?.uid)pendingEnable=null;
    if (!db || !auth?.currentUser) { authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account to use Exhibition Desk.'; return; }
    try {
      const profile = await getDoc(doc(db!, 'users', auth!.currentUser!.uid));
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role, 'exhibition')) throw new Error('Your role does not have access to Exhibition Desk.');
      profileRole = String(profile.data().role ?? ''); authorized = true;if(canManageExhibitions)void readExecution();
      // Load core desk data independently from the recent-activity query. The latter
      // requires a composite index and must not block staff from using the capture form
      // while Firebase is still building that index.
      const [productSnap, eventSnap, settingsSnap] = await Promise.all([
        getDocs(collection(db!, 'products')),
        getDocs(collection(db!, 'exhibitionEvents')),
        getDoc(doc(db!, 'businessSettings', 'invoice'))
      ]);
      products = productSnap.docs.map(d => { const v = d.data(); return { id: d.id, name: String(v.name ?? ''), sku: String(v.sku ?? ''), unit: String(v.unit ?? 'units'), status: String(v.status ?? 'active') }; }).filter(p => p.status === 'active').sort((a,b) => a.name.localeCompare(b.name));
      const configuredEvents = eventSnap.docs.map(d => ({ id: d.id, ...d.data() } as ExhibitionEvent));
      // Older exhibitions may exist only in Settings > Billing > Exhibition setup.
      // Surface that active POS configuration here instead of showing an empty setup form.
      const legacy = settingsSnap.exists() ? settingsSnap.data().activeExhibition as Record<string, unknown> | undefined : undefined;
      const legacyName = String(legacy?.name ?? '').trim();
      const legacyStart = String(legacy?.startDate ?? '');
      const legacyEnd = String(legacy?.endDate ?? '');
      if (legacy?.enabled === true && legacyName && legacyStart && legacyEnd) {
        const alreadyManaged = configuredEvents.some(e => e.stockScopeVersion!==1?e.eventName.trim().toLowerCase()===legacyName.toLowerCase()&&e.startDate===legacyStart&&e.endDate===legacyEnd:sameExhibitionLocation(e,{eventName:legacyName,venue:String(legacy.venue??''),city:String(legacy.city??''),state:String(legacy.state??'Karnataka'),startDate:legacyStart,endDate:legacyEnd}));
        if (!alreadyManaged) configuredEvents.push({
          id: '__legacy_pos_exhibition__', eventName: legacyName, venue: String(legacy.venue ?? ''),
          city: String(legacy.city ?? ''), state: String(legacy.state ?? 'Karnataka'),
          pincode: String(legacy.pincode ?? ''), startDate: legacyStart, endDate: legacyEnd,
          status: 'active', isPosConfig: true
        });
      }
      exhibitions = configuredEvents.sort((a,b) => b.startDate.localeCompare(a.startDate));
      if(view==='all')await loadRecent();
      const active = exhibitions.filter(e => e.status === 'active');
      if (!active.some(e => e.id === selectedEventId)) {
        selectedEventId = active.find(e => e.isPosConfig)?.id ?? (active.length === 1 ? active[0].id : '');
      }
    } catch (e) { authorized = false; error = e instanceof Error ? e.message : 'Unable to load Exhibition Desk.'; }
    finally { loading = false; }
  }

  function eventDetails(v:EventDetails):EventDetails {
    return {eventName:v.eventName.trim(),venue:v.venue.trim(),city:v.city.trim(),state:v.state.trim(),pincode:v.pincode.trim(),startDate:v.startDate,endDate:v.endDate};
  }
  async function submitEvent(action:'create'|'import',details:EventDetails) {
    if(!functions||!auth?.currentUser||!canManageExhibitions||eventSaving||pendingEnable)return;
    const operator=auth.currentUser.uid;
    if(pendingEvent&&pendingEvent.uid!==operator)pendingEvent=null;
    const prior=pendingEvent;
    if(prior && (prior.request.action!==action || JSON.stringify(prior.request.event)!==JSON.stringify(details))){
      error='Retry the previous unconfirmed exhibition request before starting another.';return;
    }
    const request=prior?.request??{action,event:details,requestId:crypto.randomUUID(),...(action==='create'&&executionState?.state==='ready'?{executionVersion:1 as const}:{})};
    pendingEvent={uid:operator,request};eventSaving=true;error='';notice='';
    try {
      const result=await httpsCallable<EventRequest,{id:string;created:boolean;replayed:boolean}>(functions,'createExhibitionEvent')(request);
      if(!result.data.id)throw new Error('Exhibition creation not confirmed.');
      pendingEvent=null;
      if(auth?.currentUser?.uid!==operator)return;
      if(action==='create')eventForm={eventName:'',venue:'',city:'',state:'Karnataka',pincode:'',startDate:'',endDate:''};
      showCreate=false;eventFilter='all';await load();selectedEventId=result.data.id;
      notice=!result.data.created?'This exhibition is already registered in Exhibition Management.':action==='create'?'Exhibition created and activated. Staff can now capture visitors without entering event details.':'Current POS exhibition added to Exhibition Management. Existing sales and expenses were not changed.';
    }catch(e){
      const code=String((e as {code?:string})?.code??'');
      if((!prior&&/invalid-argument|permission-denied|unauthenticated|failed-precondition/.test(code))||(action==='import'&&/failed-precondition/.test(code)))pendingEvent=null;
      error=e instanceof Error?e.message:'Unable to save exhibition.';
      if(pendingEvent)error+=' Retry the unchanged request to avoid a duplicate exhibition.';
    }finally{eventSaving=false;}
  }
  async function createExhibition() {
    error='';notice='';
    if(!functions||!auth?.currentUser||!canManageExhibitions||eventSaving)return;
    const details=eventDetails(eventForm);
    if(!details.eventName||!details.venue||!details.city||!details.startDate||!details.endDate){error='Complete exhibition name, venue, city and dates before saving.';return;}
    if(details.endDate<details.startDate){error='Exhibition end date cannot be before its start date.';return;}
    if(details.pincode&&!/^\d{6}$/.test(details.pincode)){error='Exhibition PIN code must contain six digits.';return;}
    if(exhibitions.some(e=>sameExhibitionLocation(e,details))){error='This exhibition already exists. Use the existing event or import its legacy configuration.';return;}
    await submitEvent('create',details);
  }
  async function importCurrentPosExhibition() {
    error='';notice='';
    if(!functions||!auth?.currentUser||!canManageExhibitions||eventSaving)return;
    const legacy=exhibitions.find(e=>e.isPosConfig&&e.id===selectedEventId)??exhibitions.find(e=>e.isPosConfig);
    if(!legacy){error='No legacy POS exhibition configuration is available to import.';return;}
    await submitEvent('import',eventDetails(legacy));
  }
  async function retryEvent(){
    const previous=pendingEvent;
    if(previous&&auth?.currentUser?.uid===previous.uid)await submitEvent(previous.request.action,previous.request.event);
  }

  async function openExhibitionClose(event: ExhibitionEvent) {
    if(event.stockScopeVersion===1){await scopedClosePreview(event);return;}
    if (!canManageExhibitions || event.isPosConfig || (event.status !== 'active' && event.status !== 'closed') || event.stockReconciliation?.status === 'completed') return;
    error = ''; notice = '';
    closingEvent = event;
    closingRows = products.map(p => ({ productId: p.id, productName: p.name, sku: p.sku, unit: p.unit, openingQty: '', purchasedQty: 0, soldQty: 0, remainingQty: '' }));
    try {
      const [salesSnap, receiptsSnap] = await Promise.all([
        getDocs(query(collection(db!, 'sales'), where('channel', '==', 'exhibition'))),
        getDocs(collection(db!, 'purchaseGoodsReceipts'))
      ]);
      const eventName = event.eventName.trim().toLowerCase();
      const matchesEvent = (record: { exhibitionId?:string; exhibitionName?:string }) => String(record.exhibitionId ?? '') === event.id || (!record.exhibitionId && String(record.exhibitionName ?? '').trim().toLowerCase() === eventName);
      const sold = new Map<string, number>();
      for (const snap of salesSnap.docs) {
        const sale = snap.data() as SaleRecord;
        const saleDate = String(sale.saleDate ?? sale.createdAt?.toDate?.().toLocaleDateString('en-CA') ?? '').slice(0,10);
        if (sale.status?.toLowerCase() !== 'completed' || !matchesEvent(sale) || saleDate < event.startDate || saleDate > event.endDate) continue;
        for (const item of sale.items ?? []) {
          const key = String(item.productId || item.sku || item.productName || '');
          if (key) sold.set(key, (sold.get(key) ?? 0) + (Number(item.quantity) || 0));
        }
      }
      const purchased = new Map<string, number>();
      for (const snap of receiptsSnap.docs) {
        const receipt = snap.data() as PurchaseReceipt;
        if (String(receipt.exhibitionId ?? '') !== event.id) continue;
        const date = String(receipt.receivedDate ?? '').slice(0,10);
        if (date && (date < event.startDate || date > event.endDate)) continue;
        const key = String(receipt.productId ?? '');
        if (key) purchased.set(key, (purchased.get(key) ?? 0) + (Number(receipt.quantity) || 0));
      }
      closingRows = closingRows.map(row => ({ ...row, soldQty: sold.get(row.productId) ?? sold.get(row.sku) ?? sold.get(row.productName) ?? 0, purchasedQty: purchased.get(row.productId) ?? 0 }));
    } catch (e) {
      closingEvent = null;
      error = e instanceof Error ? `Unable to load exhibition sales and linked purchases: ${e.message}` : 'Unable to load exhibition reconciliation data.';
      return;
    }
    closingRemarks = '';
    closingReturnedConfirmed = false;
  }

  async function completeExhibitionClose() {
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !canManageExhibitions || !closingEvent || closingSaving) return;
    if (!closingRows.length) { error = 'No active products were found. Load the product master before closing this exhibition.'; return; }
    const incomplete = closingRows.filter(row => row.openingQty.trim() === '' || row.remainingQty.trim() === '');
    if (incomplete.length) { error = `Enter opening stock sent to the exhibition and closing stock left for all ${incomplete.length} product(s). Enter 0 where applicable.`; return; }
    if (closingRows.some(row => !Number.isInteger(Number(row.openingQty)) || Number(row.openingQty) < 0 || !Number.isInteger(Number(row.remainingQty)) || Number(row.remainingQty) < 0)) { error = 'Remaining quantities must be whole numbers and cannot be negative.'; return; }
    if (!closingReturnedConfirmed) { error = 'Confirm that all remaining exhibition stock has physically been returned to the main store.'; return; }
    closingSaving = true;
    try {
      const uid = auth!.currentUser!.uid;
      const lines = closingRows.map(row => ({
        productId: row.productId, productName: row.productName, sku: row.sku, unit: row.unit,
        openingQty: Number(row.openingQty), purchasedQty: row.purchasedQty, soldQty: row.soldQty,
        expectedRemainingQty: Number(row.openingQty) + row.purchasedQty - row.soldQty,
        varianceQty: Number(row.openingQty) + row.purchasedQty - row.soldQty - Number(row.remainingQty),
        remainingQty: Number(row.remainingQty)
      }));
      await updateDoc(doc(db!, 'exhibitionEvents', closingEvent.id), {
        status: 'closed',
        stockReconciliation: {
          status: 'completed', lines,
          totalRemainingUnits: lines.reduce((sum, row) => sum + row.remainingQty, 0),
          totalOpeningUnits: lines.reduce((sum, row) => sum + row.openingQty, 0),
          totalPurchasedUnits: lines.reduce((sum, row) => sum + row.purchasedQty, 0),
          totalSoldUnits: lines.reduce((sum, row) => sum + row.soldQty, 0),
          totalVarianceUnits: lines.reduce((sum, row) => sum + row.varianceQty, 0),
          returnedToStore: true, remarks: closingRemarks.trim(),
          completedAt: serverTimestamp(), completedBy: uid
        },
        closedAt: serverTimestamp(), closedBy: uid,
        updatedAt: serverTimestamp(), updatedBy: uid
      });
      const closedName = closingEvent.eventName;
      const closedId = closingEvent.id;
      closingEvent = null;
      closingRows = [];
      closingRemarks = '';
      closingReturnedConfirmed = false;
      if (selectedEventId === closedId) selectedEventId = '';
      await load();
      notice = `${closedName} closed. Remaining exhibition stock quantities were recorded.`;
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to close exhibition. Stock reconciliation was not saved.'; }
    finally { closingSaving = false; }
  }

  async function setExhibitionStatus(event: ExhibitionEvent, status: 'active' | 'closed') {
    if (!db || !auth?.currentUser || !canManageExhibitions || event.isPosConfig || eventSaving || eventLocked) return;
    if (status === 'closed') { openExhibitionClose(event); return; }
    const future=upcomingEnableEligible(event),current=currentExhibitionActivationEligible(event,indiaExhibitionDateKey());
    if(future||current){
      if(!functions){error='Exhibition enable service unavailable. No change was saved.';return;}
      pendingEnable={uid:auth.currentUser.uid,operation:current?'activateCurrentExhibition':'enableUpcomingExhibition',request:{eventId:event.id,expectedStatus:event.status,expectedVersion:exhibitionEnableVersion(event),requestId:crypto.randomUUID()}};
      await retryEnable();return;
    }
    // Other event states and legacy unversioned records keep their current
    // workflow; never route a failed callable attempt through this path.
    try {
      await updateDoc(doc(db!, 'exhibitionEvents', event.id), { status, updatedAt: serverTimestamp(), updatedBy: auth!.currentUser!.uid });
      await load();
      notice = 'Exhibition activated.';
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to update exhibition.'; }
  }

  function toggleProduct(id: string) { form.interestedProducts = form.interestedProducts.includes(id) ? form.interestedProducts.filter(x => x !== id) : [...form.interestedProducts, id]; }

  async function saveCapture(startBilling = false) {
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !authorized || saving) return;
    const name = form.name.trim(); const mobile = normalizedMobile(form.mobile); const exhibition = selectedExhibition;
    if (!name) { error = 'Enter the customer name.'; return; }
    if (mobile.length !== 10) { error = 'Enter a valid 10-digit mobile number.'; return; }
    if (!exhibition) { error = 'No active exhibition is selected. Ask the manager to set up and activate the exhibition first.'; return; }
    saving = true;
    try {
      const uid = auth!.currentUser!.uid;
      const mobileVariants = [...new Set([mobile, form.mobile.trim(), `91${mobile}`, `+91${mobile}`, `+91 ${mobile}`, `0${mobile}`])].filter(Boolean);
      const [normalizedSnap, mobileVariantsSnap] = await Promise.all([
        getDocs(query(collection(db!, 'customers'), where('mobileNormalized', '==', mobile))),
        getDocs(query(collection(db!, 'customers'), where('mobile', 'in', mobileVariants)))
      ]);
      const matchingCustomers = new Map<string, typeof normalizedSnap.docs[number]>();
      for (const customer of [...normalizedSnap.docs, ...mobileVariantsSnap.docs]) matchingCustomers.set(customer.id, customer);
      let customerId = '';
      if (matchingCustomers.size > 1) {
        throw new Error('More than one customer record matches this mobile number. No record was changed. Ask a manager to resolve the duplicate customer records in Customer CRM before capturing this visitor.');
      }
      const isNewCustomer = matchingCustomers.size === 0;
      if (matchingCustomers.size === 1) customerId = [...matchingCustomers.keys()][0];
      const now = serverTimestamp();
      if (isNewCustomer) {
        customerId = `mobile_${mobile}`;
        const customerRef = doc(db!, 'customers', customerId);
        const canonicalCustomer = await getDoc(customerRef);
        if (canonicalCustomer.exists()) {
          throw new Error('A customer record already exists under the canonical mobile ID but could not be matched safely. Please review this number in Customer CRM before continuing.');
        }
        await setDoc(customerRef, { name, mobile, mobileNormalized: mobile, type: 'retail', acquisitionChannel: 'exhibition', acquisitionSource: 'exhibition', acquisitionEventId: exhibition.id, acquisitionEventName: exhibition.eventName, acquisitionEventCity: exhibition.city, email: '', gstin: '', billingAddress: '', shippingAddress: '', city: '', state: '', stateCode: '', pincode: '', notes: 'Created from Exhibition Desk.', status: 'active', source: 'exhibition', createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid });
      }
      const productNames = form.interestedProducts.map(id => products.find(p => p.id === id)?.name).filter(Boolean);
      await addDoc(collection(db!, 'exhibitionCaptures'), { customerId, customerName: name, mobile, mobileNormalized: mobile, crmLeadId: '', exhibitionId: exhibition.id, exhibitionName: exhibition.eventName, exhibitionLocation: `${exhibition.venue}, ${exhibition.city}`, exhibitionStartDate: exhibition.startDate, exhibitionEndDate: exhibition.endDate, interestedProductIds: form.interestedProducts, interestedProducts: productNames, notes: form.notes.trim(), whatsappConsent: form.whatsappConsent, whatsappConsentCapturedAt: form.whatsappConsent ? now : null, createdAt: now, createdBy: uid });
      savedCount += 1; notice = isNewCustomer
        ? `New customer saved to Customer Master under ${exhibition.eventName}. ${form.whatsappConsent ? 'WhatsApp consent recorded for this capture.' : 'No WhatsApp consent recorded.'}`
        : `Returning customer found. Reusing the existing customer profile for ${exhibition.eventName}; no new CRM lead was created.`;
      if (startBilling) window.dispatchEvent(new CustomEvent('wellwith:crm-immediate-bill', { detail: { customerId, name, mobile, source: 'Exhibition', customerType: 'retail', exhibitionId: exhibition.id, exhibitionName: exhibition.eventName } }));
      form = blank(); await loadRecent();
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to save customer capture.'; }
    finally { saving = false; }
  }

  async function loadRecent() {
    if (!db || !auth?.currentUser) return;
    recentError = '';
    try {
      const captures = collection(db!, 'exhibitionCaptures');
      let docs;
      try {
        const snap = await getDocs(query(captures, where('createdBy', '==', auth!.currentUser!.uid), orderBy('createdAt', 'desc'), limit(20)));
        docs = snap.docs;
      } catch {
        // Fall back to the equality query and sort locally if the composite index is unavailable.
        const snap = await getDocs(query(captures, where('createdBy', '==', auth!.currentUser!.uid), limit(100)));
        docs = [...snap.docs].sort((a, b) => {
          const av = a.data().createdAt?.toMillis?.() ?? 0;
          const bv = b.data().createdAt?.toMillis?.() ?? 0;
          return bv - av;
        }).slice(0, 20);
      }
      recent = docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) {
      recentError = e instanceof Error ? e.message : 'Unable to load recent captures. Your saved capture is not affected.';
    }
  }
  if (auth) observeComponentAuth(auth, () => void load()); else { loading = false; error = 'Firebase Authentication is not configured.'; }
</script>

<svelte:head><title>Exhibition Desk · WELLWITH OS</title></svelte:head>
{#if !embedded}<div class="page-heading"><div><p class="eyebrow">FIELD SALES & CUSTOMER ACQUISITION</p><h1>Exhibition Desk</h1><p class="muted">Events are configured once by management. Staff only capture visitors and bill.</p></div><div class="event-count"><strong>{savedCount}</strong><span>captured this session</span></div></div>{/if}
{#if error}<div class="message error" role="alert">{error}</div>{/if}{#if notice}<div class="message success" role="status">{notice}</div>{/if}
{#if loading}<section class="panel empty">Loading Exhibition Desk…</section>{:else if !authorized}<section class="panel empty">Exhibition Desk access is unavailable. Check your role and Firestore rules.</section>{:else}
  {#if canManageExhibitions&&(view==='all'||view==='events')}
    <section class="panel setup-panel" class:embedded>{#if !hasManagerOverview}<div class="section-head">{#if !embedded}<h2>Exhibition manager</h2>{/if}<button class="primary" onclick={()=>showCreate=!showCreate} disabled={eventSaving||eventLocked}>{showCreate?'Hide form':'+ Add exhibition'}</button></div>{/if}
      {#if executionState?.state==='off'}<div class="active-event-bar"><div><strong>Multi-exhibition release not enabled</strong><small>Existing single-event billing is unchanged. Enable once only after verified coordinated deployment.</small></div>{#if executionState.canActivate}<button class="secondary compact" onclick={activateExecution} disabled={executionBusy}>Enable multi-exhibition</button>{/if}</div>{/if}{#if executionError}<p role="alert">{executionError}</p>{/if}
      {#if hasManagerOverview}<ExhibitionManagerOverview events={exhibitions} selectedEventId={managerEventId} section={managerSection} role={profileRole} onSelectEvent={selectManagerEvent} onOpenSection={selectManagerSection} createOpen={showCreate} createDisabled={eventSaving||eventLocked} onToggleCreate={()=>showCreate=!showCreate}/>
      <button class="secondary compact" aria-expanded={allEventSettings} onclick={()=>allEventSettings=!allEventSettings}>{allEventSettings?'Hide event settings':'All event settings'}</button>{/if}
      {#if !hasManagerOverview||allEventSettings||managerEventId}<div class="event-list"><div class="event-list-head"><strong>{hasManagerOverview&&!allEventSettings?'Selected event controls':'Configured events · '+exhibitions.length}</strong>{#if !hasManagerOverview||allEventSettings}<select aria-label="Filter exhibitions" bind:value={eventFilter}><option value="all">All</option><option value="Active">Active</option><option value="Upcoming">Upcoming</option><option value="Closing">Closing</option><option value="Closed">Closed</option></select>{/if}</div>{#if visibleManagementEvents.length === 0}<p class="muted">No exhibitions configured here.</p>{:else}{#each visibleManagementEvents as event (event.id)}<div class="event-row"><div><b>{event.eventName}</b><small>{event.venue}, {event.city} · {event.startDate} to {event.endDate}{#if !event.isPosConfig} · {event.staffUids?.length??0} staff{/if}</small></div><span class:active-status={eventDisplayStatus(event) === 'Active'} class:closed-status={eventDisplayStatus(event) === 'Closed' || eventDisplayStatus(event) === 'Completed'}>{event.isPosConfig ? 'Active in POS settings' : eventDisplayStatus(event)}</span>{#if event.isPosConfig}<button class="secondary compact" onclick={importCurrentPosExhibition} disabled={eventSaving||eventLocked}>{eventSaving ? 'Importing…' : 'Import legacy event'}</button>{:else if eventDisplayStatus(event) === 'Upcoming' && event.status !== 'active'}<button class="secondary compact" onclick={() => setExhibitionStatus(event, 'active')} disabled={eventSaving||eventLocked}>Enable for start date</button>{:else if event.status==='closing'}<button class="secondary compact" onclick={()=>scopedClosePreview(event)}>Continue closing</button>{:else if event.status === 'closed' && event.stockReconciliation?.status !== 'completed'}<button class="secondary compact" onclick={() => openExhibitionClose(event)} disabled={eventSaving||eventLocked}>Enter closing stock</button>{:else if event.status === 'active' && event.startDate <= localDateKey()}<button class="secondary compact" onclick={() => openExhibitionClose(event)} disabled={eventSaving||eventLocked}>Close exhibition</button>{:else if eventDisplayStatus(event) === 'Closed' && eventIsInDateRange(event)}<button class="secondary compact" onclick={() => setExhibitionStatus(event, 'active')} disabled={eventSaving||eventLocked}>Activate</button>{/if}{#if executionState?.state==='ready'&&!event.isPosConfig&&event.status!=='closed'&&event.status!=='closing'}<button class="secondary compact" onclick={()=>editStaff(event)} disabled={staffSaving||eventSaving}>Assign staff</button>{/if}{#if executionState?.state==='ready'&&!event.isPosConfig}<button class="secondary compact" onclick={()=>duplicateEvent(event)} disabled={eventSaving||eventLocked}>Duplicate</button>{/if}</div>{/each}{/if}</div>{/if}
      {#if hasManagerOverview&&focusedManagerEvent?.stockScopeVersion===1&&executionState?.state==='ready'}
        {#if (managerSection==='finance'||managerSection==='closing')&&['active','closing'].includes(focusedManagerEvent.status)&&canAccessModule(profileRole,'pos')}
          {#key focusedManagerEvent.id}<details class="manager-tools"><summary>Manage this event’s cash drawer &amp; settlement</summary>{#await import('../pos/CashierShiftPanel.svelte')}<small>Loading drawer…</small>{:then module}{@const Drawer=module.default}<Drawer eventId={focusedManagerEvent.id} eventName={focusedManagerEvent.eventName}/>{:catch}<small>Event drawer unavailable. Refresh or use the existing POS.</small>{/await}</details>{/key}
        {/if}
        {#if managerSection==='staff'&&['owner','super_admin'].includes(profileRole)&&['active','draft','planned','upcoming'].includes(focusedManagerEvent.status)}
          {#key focusedManagerEvent.id}<details class="manager-tools"><summary>Configure GPS attendance for this event</summary>{#await import('../hr/ExhibitionAttendanceSite.svelte')}<small>Loading GPS controls…</small>{:then module}{@const GPS=module.default}<GPS lockedEvent={focusedManagerEvent}/>{:catch}<small>GPS settings unavailable. Refresh or use HR.</small>{/await}</details>{/key}
        {/if}
      {/if}
      {#if scopedClosingEvent}<section class="create-form event-close-review" aria-label="Exhibition closing review"><div class="section-head"><div><h3>Close · {scopedClosingEvent.eventName}</h3><p class="muted">Review only this event. Existing invoices, stock costs and payment records remain unchanged.</p></div><button class="secondary compact" onclick={()=>{scopedClosingEvent=null;closurePending=null;closureReview=null;}} disabled={closureBusy}>Close review</button></div>
      {#if closureError}<p role="alert">{closureError}</p>{/if}{#if closureReview}<div class="closing-kpis"><span>Pending payments <b>{closureReview.pendingAttempts}</b></span><span>Pending held <b>{closureReview.pendingHeld}</b></span><span>Pending drawers <b>{closureReview.pendingShifts}</b></span><span>Stock left <b>{closureReview.stockRemaining}</b></span><span>Returned to Store <b>{closureReview.returnedToStoreUnits}</b></span><span>Stock mismatches <b>{closureReview.stockMismatch}</b></span></div>
       {#each (closureReview.status==='closing'?closureReview.finalBlockers:closureReview.beginBlockers) as blocker}<p class="muted">• {blocker}</p>{/each}
       {#each pendingPaymentRows as attempt}<div class="pending-payment"><strong>Unresolved ₹{(attempt.amountPaise/100).toFixed(2)} · {attempt.paymentMode}</strong><small>{attempt.saleDate} · original drawer {attempt.drawerId.slice(-8)}</small><label>Physical payment resolution<input bind:value={paymentReasons[attempt.attemptId]} placeholder="Explain how this payment was resolved" disabled={closureBusy||!!closurePending}/></label><button class="secondary compact" onclick={()=>reconcileOutstandingPayment(attempt.attemptId)} disabled={closureBusy||!!closurePending||!(paymentReasons[attempt.attemptId]?.trim().length>=8)}>Resolve pending payment</button></div>{/each}
       {#if closureReview.status==='closing'}<p class="muted">Return actual remaining stock through Inventory → Bulk transfer → this event → Store. Refresh after every transfer.</p>{#each closureReview.variances.filter(v=>!v.reviewed) as row}<div class="pending-payment"><strong>{row.invoiceNo} · {row.productName} · {row.quantity} unresolved units</strong><label>Physical variance explanation<input bind:value={varianceReason[row.reviewDigest]} placeholder="Explain actual reconciled shortage" disabled={closureBusy||!!closurePending}/></label><button class="secondary compact" onclick={()=>submitClosure('reviewVariance',row)} disabled={closureBusy||!!closurePending||!(varianceReason[row.reviewDigest]?.trim().length>=12)}>Record reviewed variance</button></div>{/each}{/if}
       {#if closurePending}<button class="primary" onclick={()=>submitClosure(closurePending!.payload.action)} disabled={closureBusy}>Retry exact saved request</button>{:else if closureReview.status==='active'}<button class="primary" onclick={()=>submitClosure('beginClosing')} disabled={closureBusy||closureReview.beginBlockers.length>0}>Begin closing (stop billing)</button>{:else if closureReview.status==='closing'}<button class="primary" onclick={()=>submitClosure('finish')} disabled={closureBusy||closureReview.finalBlockers.length>0}>Finish closing</button>{/if}
      {/if}<button class="secondary compact" onclick={()=>scopedClosePreview(scopedClosingEvent!)} disabled={closureBusy}>Refresh review</button></section>{/if}
      {#if staffEvent}<section class="create-form" aria-label="Assign exhibition staff"><div class="section-head"><div><h3>Staff · {staffEvent.eventName}</h3><p class="muted">Assigned staff automatically use this event in the existing POS. Overlapping assignments are blocked.</p></div><button class="secondary compact" onclick={()=>{staffEvent=null;staffRequest=null;}} disabled={staffSaving}>Close</button></div>{#if staffLoading}<p>Loading staff…</p>{:else}<div class="staff-options">{#each staffOptions as member (member.uid)}<label><input type="checkbox" checked={staffSelected.includes(member.uid)} onchange={e=>setStaff(member.uid,e.currentTarget.checked)} disabled={staffSaving||!!staffRequest}/><span>{member.name} <small>{member.role}</small></span></label>{/each}{#each staffSelected.filter(id=>!staffOptions.some(m=>m.uid===id)) as id}<button class="secondary compact" onclick={()=>setStaff(id,false)} disabled={staffSaving||!!staffRequest}>Remove inactive assignment</button>{/each}</div>{/if}{#if staffError}<p class="error" role="alert">{staffError}</p>{/if}<button class="primary" onclick={saveStaff} disabled={staffSaving||staffLoading}>{staffSaving?'Saving…':staffRequest?'Retry assignment':'Save assignment'}</button></section>{/if}
      {#if showCreate||pendingEvent||pendingEnable}<section class="create-form" aria-label="New exhibition form"><h3>Create &amp; activate exhibition</h3>      <div class="form-grid setup-grid"><label class="wide">Exhibition name *<input bind:value={eventForm.eventName} disabled={eventSaving||eventLocked} placeholder="e.g. Bengaluru Cake Show 2026"/></label><label>Venue *<input bind:value={eventForm.venue} disabled={eventSaving||eventLocked} placeholder="e.g. Palace Grounds"/></label><label>City *<input bind:value={eventForm.city} disabled={eventSaving||eventLocked} placeholder="Bengaluru"/></label><label>State<input bind:value={eventForm.state} disabled={eventSaving||eventLocked} placeholder="Karnataka"/></label><label>Venue PIN code<input bind:value={eventForm.pincode} disabled={eventSaving||eventLocked} maxlength="6" inputmode="numeric" placeholder="6-digit PIN"/></label><label>Start date *<input type="date" bind:value={eventForm.startDate} disabled={eventSaving||eventLocked}/></label><label>End date *<input type="date" bind:value={eventForm.endDate} disabled={eventSaving||eventLocked}/></label></div>
      {#if pendingEnable}<div class="actions setup-actions"><button class="secondary" onclick={retryEnable} disabled={eventSaving}>Retry saved exhibition enable</button></div>{/if}
      {#if pendingEvent}<div class="actions setup-actions"><button class="secondary" onclick={retryEvent} disabled={eventSaving}>Retry previous exhibition request</button></div>{/if}
      <div class="actions setup-actions"><button class="primary" onclick={createExhibition} disabled={eventSaving||eventLocked}>{eventSaving ? 'Saving…' : 'Create & activate exhibition'}</button></div>
</section>{/if}
    </section>
  {/if}
  {#if closingEvent}
    <div class="close-overlay" role="presentation">
      <section class="panel close-dialog" role="dialog" aria-modal="true" aria-labelledby="close-exhibition-title">
        <div class="section-head"><div><p class="eyebrow">MANDATORY STOCK TAKE</p><h2 id="close-exhibition-title">Close {closingEvent.eventName}</h2><p class="muted">Enter stock sent to the event and physical stock returned. POS sales and exhibition-linked goods receipts are matched automatically.</p></div><button class="secondary compact" onclick={() => closingEvent = null} disabled={closingSaving}>Cancel</button></div>
        <div class="closing-stock-list">
          <div class="closing-stock-head"><span>Product</span><span>Sent · Bought · Sold · Left</span></div>
          {#each closingRows as line, i (line.productId)}
            <div class="closing-stock-row"><div><strong>{line.productName}</strong><small>{line.sku} · {line.unit}</small><small>Purchased: {line.purchasedQty} · POS sold: {line.soldQty}</small>{#if line.openingQty.trim() !== '' && line.remainingQty.trim() !== ''}{@const expected = Number(line.openingQty) + line.purchasedQty - line.soldQty}{@const variance = expected - Number(line.remainingQty)}<small>Expected left: {expected} · Difference: {variance > 0 ? variance + ' short' : variance < 0 ? Math.abs(variance) + ' excess' : 'Matched'}</small>{/if}</div><div class="closing-qty-fields"><label>Sent<input aria-label={"Opening stock sent for " + line.productName} type="number" min="0" step="1" inputmode="numeric" placeholder="0" bind:value={closingRows[i].openingQty}/></label><label>Left<input aria-label={"Remaining quantity for " + line.productName} type="number" min="0" step="1" inputmode="numeric" placeholder="0" bind:value={closingRows[i].remainingQty}/></label></div></div>
          {/each}
        </div>
        <label class="closing-remarks">Closing remarks (optional)<textarea bind:value={closingRemarks} rows="2" placeholder="Any damaged, missing or transferred stock details…"></textarea></label>
        <label class="closing-confirm"><input type="checkbox" bind:checked={closingReturnedConfirmed}/><span>I confirm the remaining stock listed above has been physically cleared from the exhibition and returned to the main store.</span></label>
        <p class="muted close-note">Expected left = stock sent + exhibition purchases − POS sold. Difference = expected left − physical left. Positive means shortage; negative means excess. Only goods receipts explicitly linked to this exhibition are counted as purchases. This report does not automatically change inventory balances.</p>
        <div class="actions"><button class="secondary" onclick={() => closingEvent = null} disabled={closingSaving}>Cancel</button><button class="primary" onclick={completeExhibitionClose} disabled={closingSaving}>{closingSaving ? 'Saving reconciliation…' : 'Save stock count & close exhibition'}</button></div>
      </section>
    </div>
  {/if}
  {#if view==='all'||view==='visitors'}
  <div class="active-event-bar"><div><p class="eyebrow">CURRENT EVENT</p><strong>{selectedExhibition ? selectedExhibition.eventName : 'No active exhibition selected'}</strong><small>{selectedExhibition ? `${selectedExhibition.venue}, ${selectedExhibition.city} · ${selectedExhibition.startDate} to ${selectedExhibition.endDate}` : 'Ask Super Admin or Manager to configure and activate an exhibition.'}</small></div>{#if activeExhibitions.length > 1}<label>Select exhibition<select bind:value={selectedEventId}><option value="">Choose active exhibition</option>{#each activeExhibitions as event (event.id)}<option value={event.id}>{event.eventName} — {event.city}</option>{/each}</select></label>{/if}</div>
  <div class="desk-grid"><section class="panel capture-panel"><div class="section-head"><div><p class="eyebrow">NEW VISITOR</p><h2>Quick customer capture</h2></div><span class="required">* Required</span></div>
    <div class="form-grid"><label class="wide">Customer name *<input bind:value={form.name} placeholder="Full name" autocomplete="name"/></label><label class="wide">Mobile number *<input bind:value={form.mobile} placeholder="10-digit mobile" inputmode="tel" autocomplete="tel" maxlength="13"/></label><details class="optional-details wide"><summary>Optional visitor details (interests, notes & consent)</summary><div class="optional-content"><div class="field-label">Products interested in</div><div class="product-picker">{#if products.length === 0}<span class="muted">No active products found.</span>{:else}{#each products as product (product.id)}<label class="product-option"><input type="checkbox" checked={form.interestedProducts.includes(product.id)} onchange={() => toggleProduct(product.id)}/><span>{product.name}<small>{product.sku}</small></span></label>{/each}{/if}</div><label class="wide">Notes<textarea bind:value={form.notes} rows="2" placeholder="Customer questions or follow-up details"></textarea></label>
    <label class="consent"><input type="checkbox" bind:checked={form.whatsappConsent}/><span>Customer explicitly agreed to receive WhatsApp messages from Wellwith.</span></label><p class="consent-note">Leave unchecked unless the customer has clearly agreed. Consent is recorded with this capture.</p></div></details></div>
    <div class="actions"><button class="secondary" onclick={() => form = blank()} disabled={saving}>Clear form</button><button class="secondary" onclick={() => saveCapture(false)} disabled={saving || !selectedExhibition}>{saving ? 'Saving…' : 'Save customer'}</button><button class="primary" onclick={() => saveCapture(true)} disabled={saving || !selectedExhibition}>{saving ? 'Saving…' : 'Save & create bill'}</button></div>
  </section><aside class="side-column"><details class="panel tips"><summary>Quick workflow guide</summary><ol><li>Manager configures the event before opening.</li><li>Staff enter only customer name and mobile.</li><li>Optionally record product interests and notes.</li><li>Record WhatsApp consent only after explicit agreement.</li><li>Save customer details or open POS with customer prefilled for billing.</li></ol></details><section class="panel recent-panel"><div class="section-head"><div><p class="eyebrow">ACTIVITY</p><h2>Recent captures</h2></div><span>{recent.length} recent · {savedCount} this session</span></div>{#if recentError}<p class="message error" role="status">{recentError}</p>{/if}{#if recent.length === 0}<p class="muted">{recentError ? 'Recent activity could not be loaded.' : 'Newly captured visitors will appear here.'}</p>{:else}<div class="recent-list">{#each recent.slice(0,10) as item (String(item.id))}<div class="recent-row"><div><strong>{String(item.customerName ?? 'Customer')}</strong><small>{String(item.mobile ?? '')} · {String(item.exhibitionName ?? '')}</small></div><span class:yes={item.whatsappConsent === true} class:no={item.whatsappConsent !== true}>{item.whatsappConsent === true ? 'Consented' : 'No consent'}</span></div>{/each}</div>{/if}</section></aside></div>
  {/if}
{/if}

<style>
.closing-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:6px}.closing-kpis span{padding:8px;border:1px solid #e1e6df;border-radius:8px;display:grid}.pending-payment{border:1px solid #e1e6df;border-radius:8px;padding:8px;margin:8px 0;display:grid;gap:4px}.pending-payment small{color:#66756e}.staff-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:6px;margin:8px 0}.staff-options label{display:flex;align-items:center;gap:8px;min-height:44px}.staff-options input{width:18px;height:18px;flex:0 0 18px}.staff-options small{display:block;color:#66756e}.page-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;margin-bottom:18px}.page-heading h1{margin:0;font-size:25px;color:#24372b}.eyebrow{font-size:9px;letter-spacing:1.1px;font-weight:800;color:#718477;margin:0 0 6px}.muted{font-size:11px;color:#839087}.event-count{display:grid;text-align:right;gap:2px}.event-count strong{font-size:25px;color:#315d45}.event-count span{font-size:10px;color:#7e8a81}.panel{background:#fff;border:1px solid #e4eae4;border-radius:12px;padding:16px;min-width:0}.setup-panel{margin-bottom:14px}.setup-grid{max-width:900px}.setup-actions{justify-content:flex-start}.event-list{margin-top:16px;border-top:1px solid #edf1ed;padding-top:12px;display:grid;gap:7px}.event-list>strong{font-size:11px;color:#344338}.event-row{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #f0f3f0}.event-row>div{display:grid;gap:3px;flex:1;min-width:0}.event-row b{font-size:11px;color:#304136}.event-row small{font-size:9px;color:#89958c}.event-row>span{font-size:9px;text-transform:uppercase;font-weight:800}.active-status{color:#267247}.closed-status{color:#9a6b50}.compact{padding:6px 10px}.close-overlay{position:fixed;inset:0;z-index:1000;background:rgba(18,30,22,.55);display:grid;place-items:center;padding:16px;overflow-y:auto}.close-dialog{width:min(680px,100%);max-height:min(88vh,900px);overflow:auto;box-shadow:0 18px 60px rgba(0,0,0,.2)}.close-dialog .section-head{align-items:flex-start}.close-dialog h2{font-size:17px;margin:0 0 5px;color:#2b3d31}.closing-stock-list{border:1px solid #e6ece6;border-radius:9px;overflow:hidden}.closing-stock-head,.closing-stock-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,220px);gap:12px;align-items:center;padding:10px 12px}.closing-stock-head{background:#f4f7f4;font-size:10px;font-weight:800;color:#657369}.closing-stock-row{border-top:1px solid #edf1ed}.closing-stock-row>div{display:grid;gap:3px;min-width:0}.closing-stock-row strong{font-size:11px;color:#304136}.closing-stock-row small{font-size:9px;color:#89958c}.closing-qty-fields{display:grid;grid-template-columns:1fr 1fr;gap:7px}.closing-qty-fields label{display:grid;gap:3px;font-size:9px;color:#718477}.closing-stock-row input{width:100%;box-sizing:border-box;border:1px solid #dce5dc;border-radius:7px;padding:9px;font:inherit;font-size:12px}.closing-remarks{display:grid;gap:5px;margin-top:13px;font-size:10px;font-weight:650;color:#657369}.closing-remarks textarea{width:100%;box-sizing:border-box;border:1px solid #dce5dc;border-radius:7px;padding:10px;font:inherit;font-size:11px}.closing-confirm{display:flex;align-items:flex-start;gap:9px;margin-top:13px;padding:11px;background:#f0f6f1;border-radius:8px;font-size:10px;line-height:1.5;color:#34483a}.closing-confirm input{margin-top:2px;accent-color:#315d45}.close-note{line-height:1.5;margin-top:10px}.close-dialog .actions{position:sticky;bottom:0;background:#fff;padding:12px 0 0}.active-event-bar{display:flex;align-items:center;justify-content:space-between;gap:14px;background:#edf5ef;border:1px solid #dce9de;border-radius:10px;padding:12px 15px;margin-bottom:14px}.active-event-bar>div{display:grid;gap:3px}.active-event-bar strong{font-size:13px;color:#294a35}.active-event-bar small{font-size:10px;color:#66796b}.active-event-bar label{display:grid;gap:4px;font-size:10px;color:#526458}.active-event-bar select{border:1px solid #d2dfd4;border-radius:7px;padding:8px;background:#fff;color:#304136}.desk-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(280px,.8fr);gap:14px}.section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}.section-head h2,.tips h2{font-size:15px;margin:0;color:#2b3d31}.required{font-size:10px;color:#8b968e}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.form-grid>label,.field-label{display:grid;gap:5px;font-size:10px;font-weight:650;color:#657369}.form-grid .wide{grid-column:1/-1}.optional-details{border:1px solid #e6ece6;border-radius:8px;padding:10px}.optional-details summary{cursor:pointer;font-size:11px;font-weight:700;color:#315d45}.optional-content{display:grid;gap:10px;margin-top:12px}.form-grid input,.form-grid textarea{width:100%;box-sizing:border-box;border:1px solid #dce5dc;border-radius:8px;padding:11px 12px;font:inherit;font-size:12px;color:#26372c;background:#fff}.form-grid input:focus,.form-grid textarea:focus{outline:2px solid #c9ddce;border-color:#658b6d}.product-picker{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.product-option{display:flex;align-items:center;gap:8px;border:1px solid #e6ece6;border-radius:8px;padding:8px;font-size:11px;color:#344338}.product-option input,.consent input{width:15px;height:15px;accent-color:#315d45}.product-option span{display:grid;gap:2px}.product-option small{font-size:9px;color:#89958c}.consent{display:flex;align-items:flex-start;gap:9px;margin-top:15px;font-size:11px;color:#35473a}.consent input{flex:0 0 auto;margin-top:0}.consent-note{font-size:9px;color:#89948c;margin:5px 0 0 24px}.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:17px}.primary,.secondary{border:1px solid #315d45;border-radius:8px;padding:10px 15px;font-size:11px;font-weight:750;cursor:pointer}.primary{background:#315d45;color:#fff}.secondary{background:#fff;color:#315d45}.primary:disabled,.secondary:disabled{opacity:.55;cursor:wait}.side-column{display:grid;align-content:start;gap:14px}.tips ol{padding-left:18px;margin:13px 0 0;color:#59695e;font-size:11px;line-height:1.7}.recent-panel .section-head{margin-bottom:8px}.recent-panel .section-head>span{font-size:10px;color:#7c8a80}.recent-list{display:grid}.recent-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 0;border-top:1px solid #edf1ed}.recent-row>div{display:grid;gap:3px;min-width:0}.recent-row strong{font-size:11px;color:#314136}.recent-row small{font-size:9px;color:#89958c;overflow-wrap:anywhere}.recent-row>span{font-size:9px;font-weight:700;white-space:nowrap}.yes{color:#267247}.no{color:#8b7462}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:35px;text-align:center;color:#879289;font-size:11px}@media(max-width:900px){.desk-grid{grid-template-columns:1fr}}@media(max-width:560px){.active-event-bar{align-items:stretch;flex-direction:column}.event-row{flex-wrap:wrap}.page-heading{align-items:flex-start}.form-grid{grid-template-columns:1fr}.form-grid .wide{grid-column:auto}.product-picker{grid-template-columns:1fr}.actions{position:sticky;bottom:0;background:#fff;padding:10px 0 0}.actions button{flex:1}}
 .manager-tools{margin:8px 0;border:1px solid #e4eae4;border-radius:9px;padding:10px}.manager-tools summary{font-size:13px;font-weight:700;cursor:pointer;color:#315d45}.page-heading>div{flex:0 1 auto}.setup-panel{margin:0}.section-head{margin-bottom:8px}.section-head p{margin:4px 0;line-height:1.4}.section-head>button{flex-shrink:0;min-height:42px;white-space:normal}.event-list{margin-top:6px;padding-top:6px}.event-list-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}.event-list-head select{border:1px solid #dce5dc;border-radius:8px;padding:7px;min-height:36px;background:white;color:#304136}.event-row{border:1px solid #e4eae4;border-radius:9px;padding:10px;gap:8px}.event-row b{font-size:13px;overflow-wrap:anywhere}.event-row small{font-size:11px;overflow-wrap:anywhere}.event-row>span{border-radius:999px;background:#f2f5f2;padding:5px 7px;font-size:10px;white-space:nowrap}.event-row button{min-height:40px;max-width:100%;white-space:normal}.create-form{margin-top:12px;border-top:1px solid #e4eae4;padding-top:12px}.create-form h3{font-size:14px;margin:0 0 10px}.create-form .actions{position:static;padding:0}.form-grid input:not([type=checkbox]),.form-grid textarea{font-size:16px;min-width:0}.form-grid>label{min-width:0}.actions button{min-height:44px;white-space:normal}.active-event-bar{margin-bottom:8px}.desk-grid{gap:10px}.tips summary{font-size:13px;font-weight:700;color:#315d45;cursor:pointer}.event-count{flex:0 1 auto}
 @media(max-width:560px){.panel{padding:12px}.event-row>div{flex-basis:100%}.event-row button{flex:1}.section-head{align-items:flex-start}.section-head h2{font-size:16px}.closing-stock-head,.closing-stock-row{grid-template-columns:minmax(0,1fr);gap:6px}.actions{flex-wrap:wrap;position:static}.actions button{min-width:90px}.create-form .form-grid{gap:8px}}
 .setup-panel.embedded{padding:0;border:0;background:transparent;border-radius:0;display:grid;gap:8px}
 .setup-panel.embedded>.section-head{margin:0;justify-content:flex-end}
 .setup-panel.embedded>.secondary.compact{justify-self:start;min-height:38px}
 .setup-panel.embedded .event-list{margin-top:0;padding-top:8px}
 .setup-panel.embedded .create-form,.setup-panel.embedded .event-list{background:white;border:1px solid #dce6df;border-radius:10px;padding:12px}
 .setup-panel.embedded .create-form{margin-top:0}
 .setup-panel.embedded .manager-tools{margin:0;background:white}
</style>
