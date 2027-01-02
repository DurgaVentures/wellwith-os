
<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { doc, getDoc } from 'firebase/firestore';
  import {restoreManager,storeManager,clearManager,managerNotApplied,managerConfirm,managerCommit,managerNotice,type ManagerPending,type ManagerPreview,type ManagerReview,type ManagerResult} from './managerInterventionRecovery';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import StaffCounterExpenses from '../expenses/StaffCounterExpenses.svelte';
  import type { CounterClosingSummary,CounterExpenseEvidence,CounterExpenseSource } from '../../../functions/src/pos/closingPayments';
  import {counterExpenseCategories} from '../../../functions/src/expenses/counterExpenseCategories';
  import {isAutomaticallyClosed,automaticCounterReview,counterReviewReasonLabels,type AutomaticCounterReview} from '../../../functions/src/pos/automaticCounterClose';
  import { canAccessModule } from '../../permissions/rbac';

  let { eventId='', eventName='', onShiftAccessChange = () => {} }: { eventId?:string;eventName?:string;onShiftAccessChange?: (ready: boolean, shiftId?: string) => void } = $props();

  const scope=()=>eventId?{eventId}:{};
  const drawerLabel=$derived(eventId?(eventName||'Exhibition'):'Store');
  type Shift = {eventId?:string;
    id: string;
    cashierUid: string;
    cashierName: string;
    status: string;
    openingCash: number;
    closingCash?: number;
    automaticCounterReview?:AutomaticCounterReview;counterExpenseCorrectionVersion?:string;
    openedAt?: any;
    openedAtClient?: string;
    handoverFromShiftId?: string | null;
    closedAt?: any;
    closingNote?: string;
    closedBy?:string;lastManagerEventId?:string;closingReconciliation?:{shiftId:string;observedCashPaise:number;observedUpiPaise:number;observedCardPaise:number};handoverPriorStatus?:string;
  };

  let ready = $state(false);
  let allowed = $state(false);
  let loading = $state(true);
  let saving = $state(false);

  let active = $state<Shift | null>(null);
  let foreignOpen=$state(false),sharedBillingDrawerId=$state('');
  let previousShift = $state<Shift | null>(null);

  let openingCash = $state('');
  let mismatchReason=$state('');
  type MismatchRow={id:string;actorName:string;countedCash:number;expectedCash:number;variance:number;reason:string};
  let mismatchRows=$state<MismatchRow[]>([]),mismatchMore=$state(false);
  let closingCash = $state('');
  let closingNote = $state('');
  let observedUpi=$state<number|undefined>(),observedCard=$state<number|undefined>();
  let closeSummary=$state<CounterClosingSummary|null>(null),summaryLoading=$state(false),summaryError=$state('');
  let summaryGeneration=0,refreshGeneration=0,showAllExpenses=$state(false);
  const sourceLabels:Record<CounterExpenseSource,string>={direct:'Direct expense',staff_request:'Staff payout',legacy_unknown:'Legacy source unknown'};
  const sources:CounterExpenseSource[]=['direct','staff_request','legacy_unknown'];
  const countOrPaise=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
  function verifiedExpenseEvidence(summary:CounterClosingSummary|null):CounterExpenseEvidence|null{
    const e=summary?.expenseEvidence;
    if(!summary||!e||!Array.isArray(e.rows)||e.rows.length>30||![e.totalCount,e.totalPaidPaise,e.omittedCount,e.omittedPaidPaise,e.uncertainCount,e.uncertainPaidPaise].every(countOrPaise)||e.totalCount!==summary.pettyCount||e.totalPaidPaise!==summary.pettyCashPaise||e.omittedCount!==e.totalCount-e.rows.length||e.uncertainCount>e.totalCount||e.uncertainPaidPaise>e.totalPaidPaise||e.omittedCount>0&&e.rows.length!==30)return null;
    if(!e.rows.every(r=>r&&sources.includes(r.source)&&['recorded_paid','status_unclear'].includes(r.paymentEvidence)&&countOrPaise(r.paidPaise)&&countOrPaise(r.paidAt)&&r.paidAt>=summary.shiftStartedAt&&r.paidAt<=summary.asOf&&(r.receiptNo===null||typeof r.receiptNo==='string'&&/^PC-\d{8}-[A-F0-9]{6,10}$/.test(r.receiptNo))&&(r.category==='Unclassified'||counterExpenseCategories.some(c=>c===r.category))))return null;
    if(e.rows.reduce((sum,r)=>sum+r.paidPaise,0)+e.omittedPaidPaise!==e.totalPaidPaise||!e.bySource||!sources.every(v=>countOrPaise(e.bySource[v]?.count)&&countOrPaise(e.bySource[v]?.paidPaise)&&e.rows.filter(r=>r.source===v).length<=e.bySource[v].count&&e.rows.filter(r=>r.source===v).reduce((sum,r)=>sum+r.paidPaise,0)<=e.bySource[v].paidPaise))return null;
    const uncertainVisible=e.rows.filter(row=>row.paymentEvidence==='status_unclear');
    if(uncertainVisible.length>e.uncertainCount||e.uncertainCount-uncertainVisible.length>e.omittedCount||uncertainVisible.reduce((sum,row)=>sum+row.paidPaise,0)>e.uncertainPaidPaise||e.uncertainPaidPaise-uncertainVisible.reduce((sum,row)=>sum+row.paidPaise,0)>e.omittedPaidPaise)return null;
    if(sources.reduce((sum,v)=>sum+e.bySource[v].count,0)!==e.totalCount||sources.reduce((sum,v)=>sum+e.bySource[v].paidPaise,0)!==e.totalPaidPaise)return null;
    return e;
  }
  const expenseEvidence=$derived(verifiedExpenseEvidence(closeSummary));
  const expenseTime=(ms:number)=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(ms);
  let action=$state<'overview'|'petty'|'close'>('overview');
  const toPaise=(value:unknown)=>String(value??'').trim()!==''&&Number.isFinite(Number(value))&&Number(value)>=0&&Number(value)<=10000000&&Math.abs(Number(value)*100-Math.round(Number(value)*100))<0.00001?Math.round(Number(value)*100):null;
  const previousReady=$derived(!previousShift||previousShift.status==='reviewed'||isAutomaticallyClosed(previousShift.id,previousShift)||(!eventId&&previousShift.status==='pending_review'&&!previousShift.lastManagerEventId&&previousShift.closedBy===previousShift.cashierUid&&!!previousShift.closedAt&&previousShift.closingReconciliation?.shiftId===previousShift.id&&previousShift.closingReconciliation.observedCashPaise===toPaise(previousShift.closingCash)&&Number.isSafeInteger(previousShift.closingReconciliation.observedUpiPaise)&&Number.isSafeInteger(previousShift.closingReconciliation.observedCardPaise)));
  const openingMismatch=$derived(!!previousShift&&toPaise(openingCash)!==null&&toPaise(previousShift.closingCash)!==null&&toPaise(openingCash)!==toPaise(previousShift.closingCash));
  const countVariance=$derived(closeSummary&&toPaise(closingCash)!==null?toPaise(closingCash)!-closeSummary.expectedCashPaise:null);
  const upiVariance=$derived(closeSummary&&toPaise(observedUpi)!==null?toPaise(observedUpi)!-closeSummary.shift.upi:null);
  const cardVariance=$derived(closeSummary&&toPaise(observedCard)!==null?toPaise(observedCard)!-closeSummary.shift.card:null);
  const automaticPreview=$derived(closeSummary&&countVariance!==null&&upiVariance!==null&&cardVariance!==null&&active?automaticCounterReview(closeSummary,{cashPaise:countVariance,upiPaise:upiVariance,cardPaise:cardVariance},active):null);
  const needsNote=$derived(!!closeSummary&&([countVariance,upiVariance,cardVariance].some(value=>value!==null&&value!==0)||closeSummary.otherCashMovements>0||closeSummary.unresolvedPayments>0||closeSummary.businessDayChanged));
  function invalidateSummary(){summaryGeneration++;closeSummary=null;summaryLoading=false;summaryError='';showAllExpenses=false;}
  async function refreshClosingSummary(){
    if(!active||!functions||!mayReadCurrentSummary||loading||auth?.currentUser?.uid!==currentUid)return;
    const shiftId=active.id,uid=currentUid,cashierUid=active.cashierUid,opening=toPaise(active.openingCash),wasManager=canManage,generation=++summaryGeneration;
    summaryLoading=true;closeSummary=null;summaryError='';
    const current=()=>generation===summaryGeneration&&allowed&&currentUid===uid&&auth?.currentUser?.uid===uid&&active?.id===shiftId&&active?.cashierUid===cashierUid&&active?.status==='open'&&toPaise(active?.openingCash)===opening&&canManage===wasManager&&(cashierUid===uid||canManage);
    try{
      const r=await httpsCallable<{shiftId:string;eventId?:string},CounterClosingSummary>(functions,'getCashierClosingSummary')({shiftId,...scope()});
      if(!current())return;
      const d=r.data;
      if(d.version!==1||d.shiftId!==shiftId||d.openingCashPaise!==opening||!Number.isSafeInteger(d.expectedCashPaise)||![d.shift?.cash,d.shift?.upi,d.shift?.card,d.today?.cash,d.today?.upi,d.today?.card,d.today?.bank,d.todayPettyCashPaise,d.pettyCashPaise,d.pettyCount,d.otherCashMovements,d.unresolvedPayments].every(n=>Number.isSafeInteger(n)&&n>=0)||d.expectedCashPaise!==d.openingCashPaise+d.shift.cash-d.pettyCashPaise||!countOrPaise(d.shiftStartedAt)||!countOrPaise(d.asOf)||d.asOf<d.shiftStartedAt||typeof d.businessDayChanged!=='boolean'||!/^[a-f0-9]{64}$/.test(d.reviewDigest))throw Error('Counter payment summary could not be verified.');
      // Leadership already has server-authorized aggregate access; do not retain
      // the foreign shift's itemized expense rows in this dashboard state.
      closeSummary=cashierUid===uid?d:{...d,expenseEvidence:undefined,automaticCloseEvidence:undefined};
    }catch{if(current())summaryError='Cash estimate unavailable. Refresh counter; no new amount confirmed.';}
    finally{if(current())summaryLoading=false;}
  }
  function staffExpenseRecoveryUnresolved():boolean{
    if(eventId||!currentUid)return false;
    try{return sessionStorage.getItem('wellwith-staff-counter-expense-v1:'+currentUid)!==null;}
    catch{return true;}
  }
  function showStaffExpenseRecovery(){
    expanded=true;
    if(canPayStaffCounter)action='petty';
    error=canPayStaffCounter?'Resolve the saved staff expense in Add Expense before closing this counter. If recovery storage is unavailable, no new drawer action will be sent.':'Resolve the saved staff expense in Staff Portal before closing this counter. No new close was sent.';
  }
  function openClosing(){if(active?.cashierUid===currentUid&&staffExpenseRecoveryUnresolved()){showStaffExpenseRecovery();return;}action='close';expanded=true;void refreshClosingSummary();}
  function resetClosing(){invalidateSummary();observedUpi=undefined;observedCard=undefined;action='overview';}
  function toggleExpanded(){expanded=!expanded;if(expanded)void refresh();}
  function expenseChanged(){void refreshClosingSummary();}



  let pettyAmount = $state('');
  let pettyDescription = $state('');
  let pettyCategory = $state('Food');
  const pettyOptions=[['Food','Food & staff welfare'],['Water','Food & staff welfare'],['Travel','Travel & conveyance'],['Petrol','Fuel'],['Delivery','Courier & delivery'],['Office supplies','Office supplies'],['Repairs & maintenance','Repairs & maintenance'],['Other','Other']] as const;

  let error = $state('');
  let notice = $state('');
  let expanded = $state(false);

  let currentUid = $state('');
  let currentName = $state('');
  let canManage = $state(false);
  const mayReadCurrentSummary=$derived(allowed&&!!active&&active.status==='open'&&!!currentUid&&(active.cashierUid===currentUid||canManage));

  const money = (n: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(Number.isFinite(n) ? n : 0);

  const compactMoney=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2}).format(n);
  // Safely normalize values received from HTML number inputs.
  const inputText = (value: unknown) => String(value ?? '').trim();

  const controlRef = () => eventId?doc(db!,'exhibitionCashierControls',eventId):doc(db!, 'cashierShifts', 'active-control');

  async function refresh() {
    const user = auth?.currentUser,generation=++refreshGeneration;
    const current=()=>generation===refreshGeneration&&auth?.currentUser?.uid===user?.uid;
    invalidateSummary();
    sharedBillingDrawerId='';

    if (!db || !user) {
      allowed = false;canManage=false;
      active = null;
      onShiftAccessChange(false);
      loading = false;
      return;
    }

    loading = true;
    error = '';

    try {
      const profile = await getDoc(doc(db!, 'users', user.uid));
      if(!current())return;

      if (
        !profile.exists() ||
        profile.data().status !== 'active' ||
        !canAccessModule(profile.data().role, 'pos')
      ) {
        allowed = false;canManage=false;
        active = null;
        onShiftAccessChange(false);
        return;
      }

      const role = String(profile.data().role ?? '');

      currentUid = user.uid;

      currentName = String(
        profile.data().displayName ??
        profile.data().name ??
        profile.data().employeeName ??
        user.displayName ??
        'POS cashier'
      );

      canManage = ['super_admin', 'owner', 'manager', 'accounts'].includes(role);
      canRecordPettyCash=true;canPayStaffCounter=!eventId&&(role==='cashier'||canManage);
      allowed = true;

      const control = await getDoc(controlRef());
      if(!current())return;
      if(control.exists()&&(control.data().eventId??'')!==eventId)throw Error('Counter scope mismatch. Ask Accounts.');

      previousShift = null;foreignOpen=false;sharedBillingDrawerId='';mismatchRows=[];mismatchMore=false;

      if (
        control.exists() &&
        control.data().status === 'open' &&
        control.data().activeShiftId
      ) {
        try{
          const shiftSnap=await getDoc(doc(db!, 'cashierShifts', String(control.data().activeShiftId)));
          if(!current())return;
          active=shiftSnap.exists()&&(shiftSnap.data().eventId??'')===eventId?{id:shiftSnap.id,...shiftSnap.data()} as Shift:null;
          if(!active){foreignOpen=true;error='Active counter record unavailable. Ask Accounts to review.';}
          else if(eventId&&active.status==='open'&&active.cashierUid)sharedBillingDrawerId=active.id;
        }catch(e){
          if(!current())return;
          if((e as {code?:string})?.code!=='permission-denied')throw e;
          active=null;foreignOpen=true;
          // Assigned staff can read the event control but not another cashier’s private shift.
          // The callable and sale rules check the exact active event/shift before posting.
          const sid=control.data().activeShiftId;
          if(eventId&&typeof sid==='string'&&sid.length>0&&sid.length<=150&&!sid.includes('/')&&sid!=='.'&&sid!=='..'&&sid!=='active-control'&&!/^__.*__$/.test(sid))sharedBillingDrawerId=sid;
        }
      } else {
        active = null;

        const previousId = control.exists()
          ? String(control.data().lastClosedShiftId ?? '')
          : '';

        if (previousId) {
          const previousSnap = await getDoc(
            doc(db!, 'cashierShifts', previousId)
          );

          if(!current())return;
          previousShift = previousSnap.exists()&&(previousSnap.data().eventId??'')===eventId
            ? { id: previousSnap.id, ...previousSnap.data() } as Shift
            : null;
          if(previousShift&&canManage&&functions){
            try{const result=(await httpsCallable<{action:string;eventId?:string},{previousShiftId:string;rows:MismatchRow[];more:boolean}>(functions,'openCashierShift')({action:'list_current_handover_mismatches',...scope()})).data;
            if(current()&&canManage&&previousShift?.id===result.previousShiftId){mismatchRows=result.rows;mismatchMore=result.more;}}
            catch{/* Finance list unavailable; physical count validation remains server-side. */}
          }
        }
      }

      const billingDrawer=eventId?sharedBillingDrawerId:(active?.cashierUid===currentUid&&active.status==='open'?active.id:'');
      const billingReady=Boolean(!pendingDrawer&&!drawerRecoveryBlocked&&!pendingManager&&!managerRecoveryBlocked&&!settlementPending&&billingDrawer);
      onShiftAccessChange(billingReady,billingReady?billingDrawer:undefined);

    } catch (e) {
      if(!current())return;
      active=null;foreignOpen=false;sharedBillingDrawerId='';previousShift=null;
      error = e instanceof Error
        ? e.message
        : 'Unable to load cashier shift.';

      onShiftAccessChange(false);

    } finally {
      if(current()){loading=false;ready=true;if(active?.cashierUid===currentUid&&active?.status==='open'&&!pendingDrawer&&!pendingManager&&staffExpenseRecoveryUnresolved())showStaffExpenseRecovery();
        if(mayReadCurrentSummary)void refreshClosingSummary();
      }
    }
  }

  type OpenRequest={eventId?:string;requestId:string;openingCash:number;handoverVersion?:1;expectedPreviousShiftId?:string|null;mismatchReason?:string};
  type CloseRequest={eventId?:string;requestId:string;shiftId:string;closingCash:number;reason:string;autoBalanceVersion?:1;reconciliation?:{reviewDigest:string;observedUpi:number;observedCard:number}};
  type PettyRequest={eventId?:string;requestId:string;shiftId:string;amount:number;category:string;description:string};
  type DrawerRecovery={kind:'open';uid:string;payload:OpenRequest}|{kind:'close';uid:string;payload:CloseRequest}|{kind:'petty';uid:string;payload:PettyRequest};
  let pendingDrawer=$state<DrawerRecovery|null>(null);
  let drawerRecoveryBlocked=$state(false);
  let canRecordPettyCash=$state(false),canPayStaffCounter=$state(false);
  const drawerKey=(uid:string)=>'wellwith-cashier-drawer-v1:'+uid+(eventId?':exhibition:'+eventId:'');
  function restoreDrawer(uid:string){
    pendingDrawer=null;drawerRecoveryBlocked=false;
    try{const raw=sessionStorage.getItem(drawerKey(uid));if(!raw)return;const p=JSON.parse(raw) as DrawerRecovery;
      if(p?.uid!==uid||!p.payload||(p.payload.eventId??'')!==eventId||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.payload.requestId))throw new Error('Invalid drawer marker');
      if(p.kind==='open'&&typeof p.payload.openingCash==='number'||p.kind==='close'&&typeof p.payload.shiftId==='string'&&typeof p.payload.closingCash==='number'&&typeof p.payload.reason==='string'||p.kind==='petty'&&typeof p.payload.shiftId==='string'&&typeof p.payload.amount==='number'&&typeof p.payload.category==='string'&&typeof p.payload.description==='string'){pendingDrawer=p;expanded=true;}else throw new Error('Invalid drawer recovery type');
    }catch{drawerRecoveryBlocked=true;expanded=true;}
  }
  async function beginDrawer(p:DrawerRecovery){
    try{sessionStorage.setItem(drawerKey(p.uid),JSON.stringify(p));}
    catch{drawerRecoveryBlocked=true;onShiftAccessChange(false);error='Drawer action not sent: browser recovery storage unavailable.';return;}
    pendingDrawer=p;onShiftAccessChange(false);await submitDrawer();
  }
  async function submitDrawer(){
    if(!functions||!allowed||saving||loading||!pendingDrawer||auth?.currentUser?.uid!==pendingDrawer.uid)return;
    const p=$state.snapshot(pendingDrawer);saving=true;error='';notice='';
    try{
      if(p.kind==='open'){const r=await httpsCallable<OpenRequest,{opened:boolean;shiftId?:string;handover?:boolean;mismatchRecorded?:boolean;mismatchId?:string;previousShiftId?:string;expectedCash?:number;countedCash?:number}>(functions,'openCashierShift')(p.payload);if(auth?.currentUser?.uid!==p.uid)return;if(r.data.opened===false&&r.data.mismatchRecorded===true&&r.data.mismatchId&&r.data.previousShiftId===p.payload.expectedPreviousShiftId&&r.data.countedCash===p.payload.openingCash){notice='Opening count difference recorded. Counter stays closed. Ask Accounts / Manager to review or recount.';}else{if(!r.data.opened||!r.data.shiftId)throw new Error('Drawer opening not confirmed.');notice=r.data.handover?'Counter accepted. Physical cash matches the previous count; Finance review remains separate.':'Cashier drawer opened.';}openingCash='';mismatchReason='';}
      else if(p.kind==='close'){const r=await httpsCallable<CloseRequest,{closed:boolean;status:string}>(functions,'closeCashierShift')(p.payload);if(!r.data.closed)throw new Error('Drawer closure not confirmed.');notice=r.data.status==='auto_closed'?'Counter closed · Automatically balanced. No manager review required for these counter checks.':r.data.status==='reviewed'?'Counter closed. Finance review already completed.':r.data.status==='pending_review'?'Counter closed · Finance review required. Cash and payment checks saved.':'Counter closure confirmed. Refresh to verify its current review status.';closingCash='';closingNote='';resetClosing();}
      else {const r=await httpsCallable<PettyRequest,{recorded:boolean;id:string;expenseNo:string}>(functions,'recordCashierPettyCash')(p.payload);if(!r.data.recorded||!r.data.id)throw new Error('Petty cash not confirmed.');notice='Petty cash of '+money(p.payload.amount)+' recorded. Counter estimate is updating.';pettyAmount='';pettyDescription='';action='overview';}
      if(auth?.currentUser?.uid!==p.uid)return;if(sessionStorage.getItem(drawerKey(p.uid))!==JSON.stringify(p))throw Error('Saved drawer attempt changed. Review the exact saved request.');sessionStorage.removeItem(drawerKey(p.uid));pendingDrawer=null;await refresh();
    }catch(e){if(auth?.currentUser?.uid!==p.uid)return;const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/already-exists'].includes(code??'')){try{sessionStorage.removeItem(drawerKey(p.uid));pendingDrawer=null;await refresh();error=e instanceof Error?e.message:'Drawer action not applied.';}catch{error='Unable to clear saved request. Retry the same drawer action.';}}
      else error='Drawer action outcome not confirmed. Retry the same saved request.';
    }finally{saving=false;}
  }
  async function openShift(){
    if(!functions||!allowed||!currentUid||pendingDrawer||drawerRecoveryBlocked||pendingManager||managerRecoveryBlocked||settlementPending||saving||loading||auth?.currentUser?.uid!==currentUid)return;
    const amount=Number(openingCash);if(inputText(openingCash)===''||!Number.isFinite(amount)||amount<0||amount>10000000){error='Enter a valid non-negative opening cash float.';return;}
    if(!previousReady||toPaise(openingCash)===null||(openingMismatch&&mismatchReason.trim().length<12)){error='Check the previous physical count and enter a detailed reason for any difference.';return;}
    await beginDrawer({kind:'open',uid:currentUid,payload:{...scope(),requestId:crypto.randomUUID(),openingCash:Math.round(amount*100)/100,handoverVersion:1,expectedPreviousShiftId:previousShift?.id??null,mismatchReason:openingMismatch?mismatchReason.trim():''}});
  }
  async function recordPettyCash(confirmedList:boolean){
    if(!confirmedList||!functions||!allowed||!currentUid||!active||active.cashierUid!==currentUid||active.status!=='open'||!canRecordPettyCash||pendingDrawer||drawerRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving||loading||auth?.currentUser?.uid!==currentUid)return;
    try{if(!eventId&&sessionStorage.getItem('wellwith-staff-counter-expense-v1:'+currentUid)){error='An earlier staff expense action must be resolved before recording new cash.';return;}}catch{error='Expense recovery storage unavailable. No action was sent.';return;}
    const amount=Number(pettyAmount),description=inputText(pettyDescription);
    if(inputText(pettyAmount)===''||!Number.isFinite(amount)||amount<=0||amount>100000||Math.round(amount*100)<=0||!description){error='Enter a valid petty cash amount and purpose.';return;}
    if(!window.confirm('Record '+money(amount)+' of cash already paid directly from this '+drawerLabel+' counter? Do not also create a staff request for the same expense.'))return;
    await beginDrawer({kind:'petty',uid:currentUid,payload:{...scope(),requestId:crypto.randomUUID(),shiftId:active.id,amount:Math.round(amount*100)/100,category:pettyOptions.find(([label])=>label===pettyCategory)?.[1]??'Other',description:pettyCategory+': '+description}});
  }
  async function closeShift(){
    if(!functions||!allowed||!currentUid||!active||pendingDrawer||drawerRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving||loading||auth?.currentUser?.uid!==currentUid)return;
    if(active.cashierUid!==currentUid){await managerEmergencyClose();return;}
    if(staffExpenseRecoveryUnresolved()){showStaffExpenseRecovery();return;}
    const amount=Number(closingCash);if(inputText(closingCash)===''||!Number.isFinite(amount)||amount<0||amount>10000000){error='Enter a valid physical closing cash count.';return;}
    if(!closeSummary||closeSummary.shiftId!==active.id){error='Refresh the closing summary before submitting.';return;}
    const upi=toPaise(observedUpi),card=toPaise(observedCard);
    if(upi===null||card===null){error='Enter the actual UPI and card collection totals (zero is valid).';return;}
    if(needsNote&&closingNote.trim().length<5){error='Add a short note for the differences or uncertain cash movements.';return;}
    if(!window.confirm('Close this '+drawerLabel+' counter after checking actual cash, UPI and card collections? Matching checks with no unresolved evidence close automatically; differences require Finance review. This is not bank settlement confirmation.'))return;
    await beginDrawer({kind:'close',uid:currentUid,payload:{...scope(),requestId:crypto.randomUUID(),shiftId:active.id,closingCash:Math.round(amount*100)/100,reason:closingNote.trim(),autoBalanceVersion:1,reconciliation:{reviewDigest:closeSummary.reviewDigest,observedUpi:upi/100,observedCard:card/100}}});
  }
  type SettlementReview={ready:boolean;shiftId:string;eventId:string;reviewDigest:string;summary:CounterClosingSummary;observedCashPaise:number;existingUpiPaise:number|null;existingCardPaise:number|null};
  let settlement=$state<SettlementReview|null>(null),settlementUpi=$state<number|undefined>(),settlementCard=$state<number|undefined>(),settlementReason=$state(''),settlementPending=$state<any>(null);
  const settlementKey=()=>drawerKey(currentUid)+':finance-review';
  async function previewSettlement(){
   if(!eventId||!canManage||!previousShift||previousShift.status!=='pending_review'||!functions||saving||loading)return;
   saving=true;error='';const uid=currentUid,id=previousShift.id;
   try{const r=(await httpsCallable<any,SettlementReview>(functions,'manageCashierShiftIntervention')({action:'preview_event_settlement',eventId,shiftId:id})).data;
    if(auth?.currentUser?.uid!==uid||previousShift?.id!==id)return;
    if(!r.ready||r.shiftId!==id||r.eventId!==eventId||!r.reviewDigest||!r.summary||!Number.isSafeInteger(r.observedCashPaise))throw Error('Settlement review could not be verified.');
    settlement=r;settlementUpi=r.existingUpiPaise===null?undefined:r.existingUpiPaise/100;settlementCard=r.existingCardPaise===null?undefined:r.existingCardPaise/100;
   }catch(e){error=e instanceof Error?e.message:'Unable to preview settlement.';}finally{saving=false;}
  }
  async function confirmSettlement(){
   if(!eventId||!canManage||!functions||saving||loading)return;
   const uid=currentUid;
   try{
    let p=settlementPending;
    if(!p){if(!settlement||toPaise(settlementUpi)===null||toPaise(settlementCard)===null||settlementReason.trim().length<5){error='Enter actual UPI and card totals and a review note.';return;}
     p={action:'review_event_settlement',eventId,shiftId:settlement.shiftId,requestId:crypto.randomUUID(),reviewDigest:settlement.reviewDigest,observedUpi:settlementUpi,observedCard:settlementCard,reason:settlementReason.trim()};
     sessionStorage.setItem(settlementKey(),JSON.stringify(p));settlementPending=p;
    }
    saving=true;error='';
    const r=(await httpsCallable<any,{reviewed:boolean;shiftId:string}>(functions,'manageCashierShiftIntervention')(p)).data;
    if(auth?.currentUser?.uid!==uid)return;if(!r.reviewed||r.shiftId!==p.shiftId)throw Error('Settlement outcome not confirmed.');
    sessionStorage.removeItem(settlementKey());settlementPending=null;settlement=null;settlementReason='';notice='Exhibition collection review recorded. Bank settlement is not confirmed.';await refresh();
   }catch(e){const code=(e as {code?:string}).code;if(['functions/failed-precondition','functions/invalid-argument','functions/already-exists'].includes(code??'')){try{sessionStorage.removeItem(settlementKey());settlementPending=null;settlement=null;}catch{}error=e instanceof Error?e.message:'Refresh settlement review.';}else error='Settlement outcome not confirmed. Retry the same review.';}finally{saving=false;}
  }
  let pendingManager=$state<ManagerPending|null>(null),managerRecoveryBlocked=$state(false);
  function restoreManagerAction(uid:string){pendingManager=null;managerRecoveryBlocked=false;try{pendingManager=restoreManager(uid,eventId);if(pendingManager)expanded=true;}catch{managerRecoveryBlocked=true;expanded=true;}}
  async function submitManager(){
    if(!functions||!allowed||!canManage||saving||loading||!pendingManager||auth?.currentUser?.uid!==pendingManager.uid)return;
    const p=$state.snapshot(pendingManager);saving=true;error='';notice='';
    try{
      const r=(await httpsCallable<typeof p.payload,ManagerResult>(functions,'manageCashierShiftIntervention')(p.payload)).data;
      if(!r.saved||r.shiftId!==p.payload.shiftId||!r.eventId||r.status!=='pending_review'||!r.financeReviewOutstanding||!r.electronicReviewRequired)throw Error('Manager intervention not confirmed.');
      clearManager(p);if(auth?.currentUser?.uid!==p.uid)return;pendingManager=null;closingCash='';closingNote='';resetClosing();notice=managerNotice(p.payload.kind);await refresh();
    }catch(e){if(auth?.currentUser?.uid!==p.uid)return;
      if(managerNotApplied(e)){try{clearManager(p);pendingManager=null;await refresh();error=e instanceof Error?e.message:'Drawer changed. Review again.';}catch{error='Saved manager action cannot be cleared. Retry the same request.';}}
      else error='Manager action not confirmed. Retry the exact saved request; do not count or record it twice.';
    }finally{saving=false;}
  }
  async function managerEmergencyClose(){
    if(!functions||!active||active.cashierUid===currentUid||!canManage||pendingDrawer||drawerRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving||loading||auth?.currentUser?.uid!==currentUid)return;
    const cash=toPaise(closingCash),reason=closingNote.trim(),uid=currentUid,shiftId=active.id;
    if(cash===null||reason.length<12){error='Enter the physical cash count (zero is valid) and a detailed reason of at least 12 characters.';return;}
    const d:ManagerPreview={...scope(),action:'preview',kind:'emergency_close',shiftId,closingCash:cash/100,reason};saving=true;error='';notice='';
    try{if(sessionStorage.getItem('wellwith-manual-journal-v1:'+uid)){error='Resolve the saved journal in Books before a manager intervention.';return;}const r=(await httpsCallable<ManagerPreview,ManagerReview>(functions,'manageCashierShiftIntervention')(d)).data;
      if(auth?.currentUser?.uid!==uid||active?.id!==shiftId||!managerConfirm(r,d,money))return;
      const p=managerCommit(uid,d,r);try{storeManager(p);}catch{managerRecoveryBlocked=true;error='Manager request not sent: resolve recovery storage first.';return;}
      pendingManager=p;onShiftAccessChange(false);
    }catch(e){if(auth?.currentUser?.uid===uid)error=e instanceof Error?e.message:'Manager preview failed.';return;}finally{saving=false;}
    await submitManager();
  }

  if (auth) {
    observeComponentAuth(auth, () => {const uid=auth?.currentUser?.uid;if(uid!==currentUid){allowed=false;canManage=false;active=null;previousShift=null;foreignOpen=false;sharedBillingDrawerId='';mismatchRows=[];mismatchMore=false;resetClosing();openingCash='';closingCash='';closingNote='';pettyAmount='';pettyDescription='';pettyCategory='Food';mismatchReason='';notice='';error='';settlement=null;settlementPending=null;settlementUpi=undefined;settlementCard=undefined;settlementReason='';}if(uid){restoreDrawer(uid);restoreManagerAction(uid);if(eventId){try{const p=JSON.parse(sessionStorage.getItem(drawerKey(uid)+':finance-review')??'null');settlementPending=p?.eventId===eventId?p:null;}catch{settlementPending=null;}}}else{pendingDrawer=null;drawerRecoveryBlocked=false;pendingManager=null;managerRecoveryBlocked=false;settlement=null;settlementPending=null;settlementReason='';}void refresh();});
  } else {
    loading = false;
  }
</script>

{#if allowed}
  <section class="shift-panel">
    <button
      class="shift-heading"
      onclick={toggleExpanded}
      aria-expanded={expanded}
    >
      <span>
        <b>{drawerLabel} cash counter · {active?.cashierUid===currentUid?'I am at the counter':eventId&&sharedBillingDrawerId?'Shared counter · bill ready':active||foreignOpen?'Occupied':'Log into cash counter'}</b>
        <small>
          {#if loading}
            Checking shift status…
          {:else if active}
            {active.cashierUid===currentUid?!expanded?'Recorded expected cash · '+(closeSummary?money(closeSummary.expectedCashPaise/100):'—'):'Your counter is open':'Open · '+active.cashierName+(!expanded&&mayReadCurrentSummary?' · Recorded expected '+(closeSummary?money(closeSummary.expectedCashPaise/100):'—'):'')}
          {:else if foreignOpen}
            {eventId&&sharedBillingDrawerId?'Shared counter open · bill using the existing float':'Another cashier has the counter open'}
          {:else}
            {previousShift?.status==='pending_review'?'Closed · Finance review pending':previousShift?.status==='auto_closed'?(isAutomaticallyClosed(previousShift.id,previousShift)?'Closed · Automatically balanced':'Closed · Check auto-close evidence'):'Ready to open'}
          {/if}
        </small>
      </span>

      <span class:open={!!active||foreignOpen} class="shift-state">
        {active||foreignOpen ? 'OPEN' : previousShift?.status==='pending_review'||(previousShift?.status==='auto_closed'&&!isAutomaticallyClosed(previousShift.id,previousShift))?'REVIEW':'CLOSED'}
      </span>

      <span class="shift-chevron">{expanded ? '−' : '+'}</span>
    </button>

    {#if expanded}
      {#if error}
        <p class="shift-error">{error}</p>
      {/if}

      {#if notice}
        <p class="shift-notice">{notice}</p>
      {/if}

      {#if pendingDrawer}<p class="shift-error">Drawer action awaiting confirmation.</p><button class="shift-secondary" onclick={submitDrawer} disabled={saving||loading}>Retry same drawer action</button>{/if}
      {#if pendingManager}<p class="shift-error">Manager action awaiting confirmation.</p><button class="shift-secondary" onclick={submitManager} disabled={saving||loading||!canManage}>Retry same manager action</button>{/if}
      {#if managerRecoveryBlocked}<p class="shift-error">Manager recovery storage unavailable. Resolve before any drawer action.</p>{/if}
      {#if drawerRecoveryBlocked}<p class="shift-error">Drawer recovery storage unavailable. No drawer action can be sent from this tab.</p>{/if}
      {#if loading}
        <p class="shift-muted">Loading current shift…</p>

      {:else if active}
        <div class="counter-balance">
          {#if mayReadCurrentSummary}
            <div class="balance-hero">
              <div><small>Recorded expected cash</small><strong aria-live="polite">{closeSummary?money(closeSummary.expectedCashPaise/100):'—'}</strong><small>{summaryLoading?'Updating…':closeSummary?'Updated '+new Date(closeSummary.asOf).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'})+' · Not a physical cash count':'Not confirmed'}</small></div>
              <button type="button" class="balance-refresh" aria-label="Refresh counter balance" onclick={refresh} disabled={loading||summaryLoading||saving}>↻</button>
            </div>
            {#if closeSummary}
              <div class="balance-metrics">
                <div><small>Opening float</small><b>{compactMoney(active.openingCash)}</b></div>
                <div><small>Cash received</small><b>+ {compactMoney(closeSummary.shift.cash/100)}</b></div>
                <div><small>Recorded petty</small><b>− {compactMoney(closeSummary.pettyCashPaise/100)}</b></div>
                <div><small>UPI</small><b>{compactMoney(closeSummary.shift.upi/100)}</b></div>
                <div><small>Card</small><b>{compactMoney(closeSummary.shift.card/100)}</b></div>
              </div>
              {#if active.cashierUid!==currentUid}<p class="closing-hint">Recorded {drawerLabel} receipts since opening, less linked petty cash. Refresh after a new sale. UPI and Card are recorded collections, not bank settlements.</p>{/if}
              {#if closeSummary.otherCashMovements||closeSummary.unresolvedPayments||closeSummary.businessDayChanged}<p class="closing-warn">Review needed · {closeSummary.otherCashMovements} other cash movement(s) · {closeSummary.unresolvedPayments} unclear payment record(s){closeSummary.businessDayChanged?' · Cross-day shift':''}. Not a verified physical count.</p>{/if}
            {:else}
              <div class="balance-metrics"><div><small>Opening float</small><b>{compactMoney(active.openingCash)}</b></div><div><small>Cash received</small><b>—</b></div><div><small>Recorded petty</small><b>—</b></div></div>
              {#if summaryError}<p class="closing-warn" role="alert">{summaryError}</p>{/if}
            {/if}
          {:else}<div class="balance-metrics"><div><small>Opening float</small><b>{compactMoney(active.openingCash)}</b></div></div>{/if}
          {#if closeSummary&&active.cashierUid===currentUid&&action!=='close'}
            <section class="paid-breakdown" aria-label="Recorded counter expenses">
              <header><div><b>Recorded expenses</b><small>{expenseEvidence?expenseEvidence.totalCount+' recorded in this counter':closeSummary.pettyCount+' counted · itemized detail unavailable'}</small></div><strong>{compactMoney(closeSummary.pettyCashPaise/100)}</strong></header>
              {#if expenseEvidence}
                {#if expenseEvidence.totalCount===0}<p class="expense-empty">No recorded counter expenses.</p>
                {:else}
                  {#if expenseEvidence.uncertainCount}<p class="closing-warn">{expenseEvidence.uncertainCount} expense record(s) · {compactMoney(expenseEvidence.uncertainPaidPaise/100)} have unclear payment status. Included in the recorded total; verify actual cash before any correction.</p>{/if}
                  <div class="expense-source-totals">{#each sources as source}{#if expenseEvidence.bySource[source].count}<span>{sourceLabels[source]} <b>{compactMoney(expenseEvidence.bySource[source].paidPaise/100)}</b></span>{/if}{/each}</div>
                  <div class="paid-rows">
                  {#each (showAllExpenses?expenseEvidence.rows:expenseEvidence.rows.slice(0,3)) as row}
                    <article><div><b>{row.category}</b><small>{sourceLabels[row.source]} · {expenseTime(row.paidAt)}</small><small>{row.receiptNo??'Receipt reference unavailable'}</small>{#if row.paymentEvidence==='status_unclear'}<small class="expense-uncertain">Payment status unclear</small>{/if}</div><strong>{compactMoney(row.paidPaise/100)}</strong></article>
                  {/each}
                  </div>
                  {#if expenseEvidence.rows.length>3}<button class="expense-more" type="button" onclick={()=>showAllExpenses=!showAllExpenses}>{showAllExpenses?'Show fewer':'Show '+(expenseEvidence.rows.length-3)+' more'}</button>{/if}
                  {#if expenseEvidence.omittedCount}<small class="expense-empty">{expenseEvidence.omittedCount} older entries · {compactMoney(expenseEvidence.omittedPaidPaise/100)} included in total but not displayed.</small>{/if}
                {/if}
              {:else}<p class="expense-empty">Refresh to check available details. The recorded total above is unchanged.</p>{/if}
            </section>
          {/if}
          <div class="balance-meta"><span>{active.cashierName} · {active.openedAt?.toDate?active.openedAt.toDate().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}):active.openedAtClient||'—'}</span>{#if active.handoverFromShiftId}<span>{active.handoverPriorStatus==='pending_review'?'Previous count accepted · Finance review pending':active.handoverPriorStatus==='auto_closed'?'Previous count accepted · Automatically balanced':'Previous count accepted'}</span>{/if}</div>
        </div>

        {#if active.cashierUid === currentUid || canManage}
          <div class="shift-actions">
            {#if active.cashierUid === currentUid && canRecordPettyCash}
              <button class="shift-secondary" onclick={()=>action=action==='petty'?'overview':'petty'}>{action==='petty'?'Hide expenses':'＋ Add Expense'}</button>
            {/if}
            <button class="shift-primary" onclick={()=>{if(action==='close'){resetClosing();void refreshClosingSummary();}else if(active?.cashierUid===currentUid){openClosing();}else action='close';}}>{action==='close'?'Hide close form':'✓ Leave / Close counter'}</button>
          </div>
        {/if}
        {#snippet directExpenseForm(confirmedList:boolean)}
          <div class="petty-cash-box">
            <div class="shift-section-heading">
              <span class="shift-section-icon">−₹</span>
              <span>
                <b>New cash expense</b>
                <small>Only for a separate expense already paid from this counter.</small>
              </span>
            </div>

            <label>
              Expense category
              <select bind:value={pettyCategory}>
                {#each pettyOptions as [label]}<option value={label}>{label==='Water'?'Water (bottle / can)':label}</option>{/each}
              </select>
            </label>

            <label>
              Amount (₹)
              <input
                type="number"
                min="0.01"
                max="100000"
                step="0.01"
                bind:value={pettyAmount}
                placeholder="Cash withdrawn"
              />
            </label>

            <label>
              Purpose / description
              <input
                bind:value={pettyDescription}
                maxlength="180"
                placeholder="What was the cash used for?"
              />
            </label>

            <button
              class="shift-secondary"
              onclick={()=>recordPettyCash(confirmedList)}
              disabled={!confirmedList||saving||!!pendingDrawer||drawerRecoveryBlocked||!!pendingManager||managerRecoveryBlocked}
            >
              {saving ? 'Saving…' : 'Record cash expense'}
            </button>
          </div>
        {/snippet}
        {#if active.cashierUid === currentUid && canRecordPettyCash && action==='petty'}
          <div class="staff-payout-area">
            {#if canPayStaffCounter}
              {#key currentUid+'|'+active.id}
                <StaffCounterExpenses drawerShiftId={active.id} directForm={directExpenseForm} parentBlocked={saving||!!pendingDrawer||drawerRecoveryBlocked||!!pendingManager||managerRecoveryBlocked} onChanged={expenseChanged}/>
              {/key}
            {:else}
              {@render directExpenseForm(true)}
            {/if}
          </div>
        {/if}

        {#if (active.cashierUid === currentUid || canManage) && action==='close'}
          {#if active.cashierUid !== currentUid}
            <p class="shift-muted">
              Emergency physical cash count only; enter a detailed reason (minimum 12 characters). UPI/card checks and final Finance reconciliation remain outstanding.
            </p>
          {/if}

          <div class="shift-close-box">
            <div class="shift-section-heading">
              <span class="shift-section-icon">₹</span>
              <span>
                <b>Close the {drawerLabel} counter</b>
                <small>{active.cashierUid===currentUid?'Check the recorded figures against actual cash and digital collections.':'Record physical cash only. Pending Review; electronic checks outstanding.'}</small>
              </span>
            </div>

            {#if active.cashierUid===currentUid}
              <div class="closing-preview">
                <div class="closing-preview-head"><div><b>1 · Check payments</b><small>{drawerLabel} counter since opening · India time</small></div><button type="button" class="shift-secondary" onclick={refreshClosingSummary} disabled={summaryLoading||saving}>↻ Refresh</button></div>
                {#if summaryLoading}<p>Calculating payment totals…</p>
                {:else if closeSummary}
                  <div class="closing-metrics">
                    <div><small>Opening cash</small><b>{money(closeSummary.openingCashPaise/100)}</b></div>
                    <div><small>Cash received</small><b>{money(closeSummary.shift.cash/100)}</b></div>
                    <div><small>Petty paid · {closeSummary.pettyCount}</small><b>− {money(closeSummary.pettyCashPaise/100)}</b></div>
                    <div class="expected"><small>Expected counter cash*</small><b>{money(closeSummary.expectedCashPaise/100)}</b></div>
                    <div><small>UPI · shift total</small><b>{money(closeSummary.shift.upi/100)}</b></div>
                    <div><small>Card · shift total</small><b>{money(closeSummary.shift.card/100)}</b></div>
                  </div>
                  <details class="day-summary" open><summary>Today's {drawerLabel} receipts · {closeSummary.date}</summary><div>Cash {money(closeSummary.today.cash/100)} · UPI {money(closeSummary.today.upi/100)} · Card {money(closeSummary.today.card/100)} · Other {money(closeSummary.today.bank/100)} · Counter petty paid {money(closeSummary.todayPettyCashPaise/100)}</div></details>
                  <p class="closing-hint">*Opening + recorded {drawerLabel} receipts − linked petty cash. A credit note is not proof of a cash refund. Other cash movements, including possible refunds without verified drawer evidence, are not automatically deducted. UPI/card figures are recorded collections, not bank settlements.</p>
                  {#if closeSummary.otherCashMovements||closeSummary.unresolvedPayments||closeSummary.businessDayChanged}
                    <p class="closing-warn">{closeSummary.otherCashMovements} other cash movement(s) · {closeSummary.unresolvedPayments} unclear payment record(s){closeSummary.businessDayChanged?' · Shift crosses India calendar days':''}. Explain before submitting. Accounts will review.</p>
                  {/if}
                {:else}<p class="closing-warn">A fresh counter summary is required before closing.</p>{/if}
              </div>
              <b class="closing-step">2 · Enter actual collections</b>
            {/if}
            <label>
              Physical cash counted at close
              <input
                type="number"
                min="0"
                step="0.01"
                bind:value={closingCash}
                placeholder="Enter drawer cash"
              />
            </label>

            {#if active.cashierUid===currentUid}
              <label>Actual UPI collected (₹)<input type="number" min="0" step="0.01" inputmode="decimal" bind:value={observedUpi} placeholder="e.g. 0.00" /></label>
              <label>Actual card collected (₹)<input type="number" min="0" step="0.01" inputmode="decimal" bind:value={observedCard} placeholder="e.g. 0.00" /></label>
              {#if closeSummary}<div class="closing-variances"><span>Cash difference <b>{countVariance===null?'—':money(countVariance/100)}</b></span><span>UPI difference <b>{upiVariance===null?'—':money(upiVariance/100)}</b></span><span>Card difference <b>{cardVariance===null?'—':money(cardVariance/100)}</b></span></div>{/if}
              {#if automaticPreview}<p class={automaticPreview.outcome==='balanced'?'closing-hint':'closing-warn'}>{automaticPreview.outcome==='balanced'?'Matching checks · ready for the automatic balance check. The server confirms the final outcome.':'Finance review may be required: '+counterReviewReasonLabels({status:'pending_review',automaticCounterReview:automaticPreview}).join(' · ')+'.'}</p>{/if}
            {/if}
            <label class="closing-note">
              Closing note <span class="shift-optional">{needsNote||active.cashierUid!==currentUid?'Required':'Optional'}</span>
              <input
                bind:value={closingNote}
                maxlength="300"
                placeholder="Explain any shortage or excess"
              />
            </label>

            <button
              class="shift-primary"
              onclick={closeShift}
              disabled={saving||!!pendingDrawer||drawerRecoveryBlocked||!!pendingManager||managerRecoveryBlocked||(active.cashierUid===currentUid&&(!closeSummary||summaryLoading||toPaise(closingCash)===null||toPaise(observedUpi)===null||toPaise(observedCard)===null||(needsNote&&closingNote.trim().length<5)))}
            >
              {saving ? 'Saving…' : active.cashierUid===currentUid?'3 · Submit checks & close counter':'Emergency close counter'}
            </button>
          </div>

        {:else if active.cashierUid!==currentUid&&!canManage}
          <p class="shift-muted">{eventId?'This shared counter is available for billing. Ask its opening cashier to record expenses or close the counter.':'This counter belongs to another cashier. Ask them to record the expense or close the counter.'}</p>
        {/if}

      {:else if foreignOpen}
        <p class="shift-muted">{#if eventId&&sharedBillingDrawerId}Bill from this shared counter without opening another float. {:else}Another cashier has the {drawerLabel} counter open. {/if}Only the opening cashier or authorized finance can close it.</p>
      {:else}
        {#if eventId&&canManage&&(previousShift?.status==='pending_review'||settlementPending)}
          <div class="closing-preview"><b>Review exhibition settlement</b><p>Confirm recorded collections and any difference. This does not confirm bank settlement.</p>
          {#if settlementPending}<button class="shift-secondary" onclick={confirmSettlement} disabled={saving}>Retry saved settlement review</button>{:else if settlement}
          <p>Cash counted {money(settlement.observedCashPaise/100)} · Expected {money(settlement.summary.expectedCashPaise/100)}</p><p>Recorded UPI {money(settlement.summary.shift.upi/100)} · Card {money(settlement.summary.shift.card/100)}</p>
          <label>Observed UPI<input type="number" min="0" step="0.01" bind:value={settlementUpi}/></label><label>Observed card<input type="number" min="0" step="0.01" bind:value={settlementCard}/></label><label>Review note<input bind:value={settlementReason} maxlength="3000"/></label>
          <button class="shift-primary" onclick={confirmSettlement} disabled={saving}>Confirm collection review</button>
          {:else}<button class="shift-secondary" onclick={previewSettlement} disabled={saving}>Review collection summary</button>{/if}</div>
        {/if}
        {#if previousShift}
          <div class="handover-card">
            <b>Previous counter closing</b>

            <span>Outgoing cashier: {previousShift.cashierName}</span>

            <span>
              Previous shift status:
              {previousShift.status==='auto_closed'?(isAutomaticallyClosed(previousShift.id,previousShift)?'Automatically balanced':'Auto-close evidence unavailable'):previousShift.status.replaceAll('_', ' ')}
            </span>

            <span>
              Previous physical closing cash:
              {previousShift.closingCash === undefined
                ? 'Not recorded'
                : money(previousShift.closingCash)}
            </span>

            {#if !previousReady}
              <strong>
                Handover is locked until Accounts / Manager completes reconciliation.
              </strong>
            {:else}
              <strong class="handover-ready">
                Count the actual cash. A matching count allows handover; Accounts review remains separate.
              </strong>
            {/if}
          </div>

        {:else}
          <p class="shift-muted">
            No previous shift is recorded. Enter the verified opening float
            for the first shift. Only one shared store cash drawer can be open at a time.
          </p>
        {/if}

        <label>
          Opening cash float
          <input
            type="number"
            min="0"
            step="0.01"
            bind:value={openingCash}
            placeholder={previousShift?.closingCash === undefined
              ? 'Enter starting cash'
              : `Must equal ${money(previousShift.closingCash)}`}
          />
        </label>

        {#if canManage&&mismatchRows.length}<div class="handover-card"><b>Recorded count differences</b>{#each mismatchRows as row(row.id)}<span>{row.actorName}: counted {money(row.countedCash)} · expected {money(row.expectedCash)} · difference {money(row.variance)}</span><small>{row.reason}</small>{/each}{#if mismatchMore}<small>More count discrepancy records exist; review the audit.</small>{/if}</div>{/if}
        {#if openingMismatch&&previousReady}<p class="shift-error">Physical count differs from last closing. Recount before opening. If still different, record the reason.</p><label>Reason for cash difference<input bind:value={mismatchReason} maxlength="1000" placeholder="Explain the difference" /></label>{/if}
        <button
          class="shift-primary"
          onclick={openShift}
          disabled={saving || !!pendingDrawer || drawerRecoveryBlocked || !!pendingManager || managerRecoveryBlocked || !previousReady || toPaise(openingCash)===null || (openingMismatch&&mismatchReason.trim().length<12)}
        >
          {saving
            ? 'Opening…'
            : openingMismatch?'Record count difference (do not open)':previousShift?'Count & log into cash counter':'Log into cash counter'}
        </button>
      {/if}
      {#if !loading&&currentUid&&active?.cashierUid!==currentUid&&action!=='close'}
        {#key currentUid}
          {#if !eventId}<StaffCounterExpenses ownOnly={true}/>{/if}
        {/key}
      {/if}
    {/if}
  </section>
{/if}

<style>
  .shift-panel {
    margin: 0 0 18px;
    overflow: hidden;
    color: #24372c;
    background: #fff;
    border: 1px solid #dfe8df;
    border-radius: 18px;
    box-shadow: 0 8px 24px rgba(31, 57, 39, .055);
  }

  .shift-heading {
    width: 100%;
    min-height: 76px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 20px;
    border: 0;
    border-bottom: 1px solid #edf1ed;
    background: linear-gradient(110deg, #f7faf6, #fff);
    color: #24372c;
    text-align: left;
    cursor: pointer;
  }

  .shift-heading > span:first-child {
    display: grid;
    gap: 5px;
    flex: 1;
  }

  .shift-heading b { font-size: 16px; font-weight: 750; letter-spacing: -.02em; }
  .shift-heading small, .shift-muted { color: #718076; font-size: 12px; }
  .shift-state { padding: 6px 11px; border-radius: 999px; background: #eef1ee; color: #66736a; font-size: 10px; font-weight: 800; letter-spacing: .07em; }
  .shift-state.open { background: #e5f4e9; color: #267044; }
  .shift-chevron { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: #edf3ee; color: #315d45; font-size: 20px; }


  .petty-cash-box, .shift-close-box {
    margin: 4px 20px 18px;
    padding: 18px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    border: 1px solid #e4ebe4;
    border-radius: 14px;
    background: #f8faf8;
  }
  .shift-section-heading { grid-column: 1 / -1; display: flex; align-items: center; gap: 12px; margin-bottom: 2px; }
  .shift-section-icon { display: grid; place-items: center; flex: 0 0 38px; height: 38px; border-radius: 11px; background: #e8f2e9; color: #315d45; font-size: 19px; font-weight: 800; }
  .shift-section-heading > span:last-child { display: grid; gap: 4px; }
  .shift-section-heading b, .petty-cash-box > b { color: #2b4032; font-size: 14px; font-weight: 750; }
  .shift-section-heading small, .petty-cash-box > small { color: #77847a; font-size: 11px; line-height: 1.5; }
  .petty-cash-box > small { grid-column: 1 / -1; margin-top: -8px; }

  .shift-panel label, .petty-cash-box label, .shift-close-box label {
    min-width: 0;
    display: grid;
    align-content: start;
    gap: 7px;
    padding: 0;
    color: #56665b;
    font-size: 11px;
    font-weight: 650;
  }
  .shift-panel input, .petty-cash-box select, .petty-cash-box input, .shift-close-box input {
    width: 100%;
    min-height: 44px;
    box-sizing: border-box;
    padding: 10px 12px;
    border: 1px solid #dce5dc;
    border-radius: 9px;
    outline: none;
    background: #fff;
    color: #273a2d;
    font: inherit;
    font-size: 13px;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .shift-panel input:focus, .petty-cash-box select:focus, .petty-cash-box input:focus, .shift-close-box input:focus { border-color: #6c9878; box-shadow: 0 0 0 3px rgba(75, 125, 88, .12); }
  .petty-cash-box select { appearance: auto; }
  .petty-cash-box label:nth-of-type(3) { grid-column: 1 / -1; }
  .shift-optional { color: #98a39a; font-size: 10px; font-weight: 500; }

  .shift-primary, .shift-secondary {
    min-height: 42px;
    padding: 11px 16px;
    border-radius: 9px;
    font-size: 12px;
    font-weight: 750;
    cursor: pointer;
    transition: transform .15s ease, background .15s ease;
  }
  .shift-primary { justify-self: start; margin: 0 20px 20px; border: 0; background: #315d45; color: #fff; }
  .shift-close-box .shift-primary { grid-column: 1 / -1; justify-self: start; margin: 0; }
  .shift-secondary { justify-self: start; border: 1px solid #c8d8ca; background: #fff; color: #315d45; }
  .shift-primary:hover:not(:disabled), .shift-secondary:hover:not(:disabled) { transform: translateY(-1px); }
  .shift-primary:disabled, .shift-secondary:disabled { opacity: .55; cursor: not-allowed; }

  .shift-error, .shift-notice { margin: 14px 20px 0; padding: 12px 14px; border-radius: 10px; font-size: 12px; line-height: 1.5; }
  .shift-error { border: 1px solid #f3d4cd; background: #fff3f0; color: #a43e2e; }
  .shift-notice { border: 1px solid #d7eadb; background: #eff8f1; color: #286b43; }
  .shift-muted { margin: 14px 20px; line-height: 1.6; }

  .handover-card { margin: 16px 20px; padding: 16px; display: grid; gap: 8px; border: 1px solid #e2eae1; border-radius: 12px; background: #f8faf8; color: #637168; font-size: 12px; }
  .handover-card > b { color: #304638; font-size: 14px; }
  .handover-card strong { color: #a43e2e; font-size: 12px; }
  .handover-card .handover-ready { color: #286b43; }
  .shift-review-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  @media (max-width: 700px) {
    .shift-heading { min-height: 68px; padding: 13px 15px; }
    .petty-cash-box, .shift-close-box { margin: 4px 14px 14px; padding: 14px; gap: 12px; }
    .shift-error, .shift-notice { margin: 12px 14px 0; }
    .shift-primary { margin: 0 14px 14px; }
  }
  @media (max-width: 440px) {
    .petty-cash-box, .shift-close-box { grid-template-columns: 1fr; }
    .petty-cash-box label:nth-of-type(3), .shift-section-heading, .petty-cash-box > small, .shift-close-box .shift-primary { grid-column: 1; }
  }

  .counter-balance{padding:10px 14px 3px;min-width:0}
  .balance-hero{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 14px;background:#e6f3e9;border:1px solid #cfe7d5;border-radius:13px;color:#244b33}
  .balance-hero small,.balance-hero strong{display:block;overflow-wrap:anywhere}
  .balance-hero small{font-size:11px;font-weight:650}.balance-hero strong{font-size:29px;line-height:1.22;font-variant-numeric:tabular-nums;letter-spacing:-.04em}
  .balance-refresh{border:1px solid #b3d4be;background:#fff;color:#315d45;font-size:22px;border-radius:10px;min-width:44px;height:44px;cursor:pointer;flex:none}.balance-refresh:disabled{opacity:.5}
  .balance-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(110px,100%),1fr));gap:5px;margin-top:6px}
  .balance-metrics>div{border:1px solid #dfe9e0;border-radius:8px;padding:7px;min-width:0;background:#f8faf8}
  .balance-metrics small,.balance-metrics b{display:block;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.balance-metrics small{font-size:10px;color:#617767}.balance-metrics b{font-size:12px;margin-top:3px;color:#244b33;white-space:nowrap;overflow-wrap:normal}
  .paid-breakdown{border:1px solid #dce8df;border-radius:11px;padding:9px;margin-top:7px;background:#fff;min-width:0}
  .paid-breakdown header,.paid-rows article{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0}
  .paid-breakdown header>div,.paid-rows article>div{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}
  .paid-breakdown header b,.paid-rows article b{font-size:12px;color:#244b33}.paid-breakdown small{font-size:10px;color:#617767}.paid-breakdown .expense-uncertain{color:#80501f;font-weight:750}
  .paid-breakdown header strong,.paid-rows article strong{font-size:15px;font-variant-numeric:tabular-nums;white-space:nowrap;color:#244b33;flex:none}
  .expense-source-totals{display:flex;flex-wrap:wrap;gap:4px;margin:7px 0}.expense-source-totals span{background:#f0f6f1;border-radius:7px;padding:5px 7px;font-size:10px;color:#617767}.expense-source-totals b{color:#244b33;white-space:nowrap}
  .paid-rows article{border-top:1px solid #edf1ed;padding:7px 0}.expense-empty{display:block;color:#617767;font-size:11px;line-height:1.4;margin:6px 0 0}
  .expense-more{border:0;background:#e8f2e9;color:#315d45;font-weight:750;font-size:11px;min-height:38px;width:100%;border-radius:7px;cursor:pointer;margin-top:4px}
  @media(max-width:900px){.balance-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}
  @media(max-width:440px){.balance-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .balance-meta{display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;color:#718076;font-size:10px;padding:7px 1px}
  .counter-balance .closing-warn{margin:5px 0}
  .shift-heading{min-height:58px;padding:12px 14px}
  .shift-actions{display:flex;gap:8px;padding:6px 14px 12px;flex-wrap:wrap}
  .shift-actions .shift-primary,.shift-actions .shift-secondary{margin:0;flex:1;min-width:130px}
  .staff-payout-area{margin:0 14px}
  .closing-preview,.closing-step,.closing-note,.closing-variances{grid-column:1/-1;min-width:0}
  .closing-preview-head{display:flex;gap:7px;align-items:center;justify-content:space-between;margin-bottom:9px}
  .closing-preview-head>div{display:grid;gap:3px}
  .closing-preview-head b,.closing-step{font-size:13px}.closing-preview-head small,.closing-hint,.day-summary{color:#64786c;font-size:11px;line-height:1.5}
  .closing-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .closing-metrics>div{padding:9px;border:1px solid #dce9df;background:#fff;border-radius:10px;min-width:0}
  .closing-metrics small,.closing-metrics b{display:block;overflow-wrap:anywhere}
  .closing-metrics small{font-size:10px;color:#607468}.closing-metrics b{margin-top:4px;font-size:17px;font-variant-numeric:tabular-nums;color:#254d39}
  .closing-metrics .expected{background:#e3f1e7}.day-summary{padding:8px 0}
  .closing-hint{margin:6px 0}
  .closing-warn{background:#fff1d9;padding:8px;border-radius:8px;color:#80501f;font-size:12px;line-height:1.45}
  .closing-variances{display:flex;gap:6px;flex-wrap:wrap;font-size:11px;padding:7px;background:#e7efe9;border-radius:8px}
  .closing-variances span{flex:1;min-width:90px}.closing-variances b{display:block;margin:4px 0;font-size:13px}
  @media(max-width:440px){.shift-heading{min-height:56px}.counter-balance{padding:8px 10px 3px}.closing-metrics b{font-size:14px}.shift-actions{padding-inline:10px}.staff-payout-area{margin-inline:10px}}
</style>
