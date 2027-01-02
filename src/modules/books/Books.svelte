<script lang="ts">
  import {isAutomaticallyClosed,counterReviewStatusLabel,counterReviewReasonLabels,type AutomaticCounterReview} from '../../../functions/src/pos/automaticCounterClose';
  import {counterExpenseDuplicateVoid,validCounterCorrectionVersion} from '../../../functions/src/expenses/counterExpenseDuplicateVoid';
  import { directPaidParts } from '../../../functions/src/pos/closingPayments';
  import type { CounterClosingSummary } from '../../../functions/src/pos/closingPayments';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp } from 'firebase/firestore';
  import {restoreManager,storeManager,clearManager,managerNotApplied,managerConfirm,managerCommit,managerNotice,type ManagerPending,type ManagerPreview,type ManagerReview,type ManagerResult,type ManagerKind} from '../pos/managerInterventionRecovery';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import DailyClosingDashboard from './DailyClosingDashboard.svelte';
  import MonthlyAccountingClose from './MonthlyAccountingClose.svelte';
  import {januaryGoodsInputs,emptyMonthlyGoods,type MonthlyGoodsData} from './monthlySoldGoods';
  import GodownCostReview from './GodownCostReview.svelte';
  import { reconcileGodownCosts } from './godownCostDiagnostic';
  import { currentDrawer, isStoreDrawerRecord, savedSummary, storeDrawerProjection, type ClosingData, type StoreScopeDiagnostics } from './dailyClosingView';

  import { accounts, accountByCode, today, round, num, money, buildOperationalEntries, buildReconciliationIssues, buildPaymentAudit, type Account, type JournalLine, type Journal, type Raw, type ReconciliationIssue, type PaymentIssue } from "../../../functions/src/reporting/operationalJournal";
  type DraftLine = { accountCode:string; debit:string; credit:string; memo:string };
  type Tab = 'monthlyclose'|'godown'|'overview'|'reconcile'|'payments'|'daybook'|'outstanding'|'journal'|'cashbank'|'cashcontrol'|'shiftaudit'|'cashdaily'|'trial'|'pl'|'balance'|'accounts'|'ledger';
  type CashierShift = { id:string; eventId?:unknown; cashierUid:string; cashierName:string; status:string; automaticCounterReview?:AutomaticCounterReview; closedBy?:string; openingCash:number; closingCash?:number; lastManagerEventId?:string; counterExpenseCorrectionVersion?:string; counterExpenseCorrectionIds?:string[]; counterExpenseCorrectionPaidPaise?:number; managerCorrectionReason?:string; managerCorrectionOldCash?:number; managerCorrectionNewCash?:number; managerCorrectionBy?:string; openedAt?:any; closedAt?:any; openedAtClient?:string; closedAtClient?:string; closingNote?:string; expectedCash?:number; cashIn?:number; cashOut?:number; variance?:number; unmatchedCashEntries?:number; reviewedAt?:any; reviewedBy?:string; closingReconciliation?:CounterClosingSummary & {observedCashPaise:number;observedUpiPaise:number;observedCardPaise:number;variances:{cashPaise:number;upiPaise:number;cardPaise:number}} };
  type CashShiftCalc = { cashIn:number; cashOut:number; expectedCash:number; variance:number|null; unmatched:number; matched:number };
  const recordedCash=(amount:unknown):amount is number=>typeof amount==='number'&&Number.isFinite(amount)&&amount>=0;
  const hasLedgerComparison=(shift:CashierShift,calc:CashShiftCalc)=>recordedCash(shift.openingCash)&&recordedCash(shift.closingCash)&&calc.variance!==null&&calc.unmatched===0;

  let loading=$state(true); let authorized=$state(false); let canManageCashShifts=$state(false); let saving=$state(false);
  let error=$state(''); let notice=$state(''); let warnings=$state<string[]>([]);
  let tab=$state<Tab>('overview'); let fromDate=$state(''); let toDate=$state(''); let search=$state('');
  let generatedEntries=$state<Journal[]>([]); let manualEntries=$state<Journal[]>([]);
  let reconciliationIssues=$state<ReconciliationIssue[]>([]);
  let paymentIssues=$state<PaymentIssue[]>([]);
  let paymentAuditTotals=$state({card:0,upi:0,cash:0,transfer:0,credit:0,cod:0,paidSales:0,receipts:0});
  let cashierShifts=$state<CashierShift[]>([]);
  // Dashboard data is scoped to a completed authorized Books load. Never reuse
  // a prior account or an overlapping load response for the new read-only view.
  let dailyClosingData=$state<ClosingData|null>(null);
  let godownDiagnostic=$state<ReturnType<typeof reconcileGodownCosts>|null>(null);
  let monthlyGoods=$state.raw<MonthlyGoodsData>(emptyMonthlyGoods);
  let booksLoadGeneration=0;
  // Drawer history is needed only on its three dedicated sections. Accounting
  // core inputs stay unchanged and are refreshed after every financial action.
  let shiftLoaded=$state(false),shiftLoading=$state(false),shiftError=$state('');
  const cashSection=(section:Tab)=>['cashcontrol','shiftaudit','cashdaily'].includes(section);
  function selectTab(next:Tab){
    tab=next;
    if(cashSection(next)&&!loading&&authorized&&!shiftLoaded&&!shiftLoading)void loadShiftHistory();
  }
  async function loadShiftHistory(generation=booksLoadGeneration,uid=auth?.currentUser?.uid){
    if(!db||!uid||!authorized||!canManageCashShifts||generation!==booksLoadGeneration||shiftLoading)return;
    shiftLoaded=false;shiftLoading=true;shiftError='';dailyClosingData=null;managerControl=null;managerUid='';cashierShifts=[];shiftAuditExpenses=[];scopeDiagnostics={unknownShifts:0,unknownExpenses:0};
    const current=()=>generation===booksLoadGeneration&&auth?.currentUser?.uid===uid&&authorized&&canManageCashShifts;
    try{
      const shiftSnap=await getDocs(collection(db,'cashierShifts'));
      if(!current())return;
      if(shiftSnap.metadata.fromCache!==false||shiftSnap.metadata.hasPendingWrites!==false)throw Error('Current cashier shift records could not be confirmed. Connect online and retry.');
      managerUid=uid;const ctl=shiftSnap.docs.find(d=>d.id==='active-control')?.data();
      const rows=shiftSnap.docs.filter(d=>d.id!=='active-control').map(d=>({...d.data(),id:d.id} as CashierShift));
      const scoped=storeDrawerProjection(rows,allShiftAuditExpenses);
      cashierShifts=scoped.storeShifts.sort((a,b)=>{const ad=a.openedAt?.toDate?a.openedAt.toDate().getTime():0;const bd=b.openedAt?.toDate?b.openedAt.toDate().getTime():0;return bd-ad;});
      shiftAuditExpenses=scoped.storeExpenses;scopeDiagnostics=scoped.scopeDiagnostics;
      dailyClosingData={viewerUid:uid,control:ctl??null,shifts:cashierShifts,expenses:shiftAuditExpenses,loadedAt:Date.now(),scopeDiagnostics};
      if(ctl&&isStoreDrawerRecord(ctl)&&currentDrawer(dailyClosingData).state!=='unknown')managerControl={status:String(ctl.status??''),activeShiftId:typeof ctl.activeShiftId==='string'?ctl.activeShiftId:null,lastClosedShiftId:typeof ctl.lastClosedShiftId==='string'?ctl.lastClosedShiftId:null};
      shiftLoaded=true;
    }catch(e){if(current())shiftError=e instanceof Error?e.message:'Unable to load cashier shifts.';}
    finally{if(current())shiftLoading=false;}
  }
  async function readDashboardSummary(uid:string,shiftId:string):Promise<unknown>{
    const snapshot=dailyClosingData, generation=booksLoadGeneration;
    const active=snapshot?currentDrawer(snapshot):null;
    if(!snapshot||!authorized||!canManageCashShifts||loading||snapshot.viewerUid!==uid||auth?.currentUser?.uid!==uid||!functions||active?.state!=='open'||active.shift.id!==shiftId)throw new Error('Current Store drawer unavailable.');
    const result=await httpsCallable<{shiftId:string},CounterClosingSummary>(functions,'getCashierClosingSummary')({shiftId});
    if(generation!==booksLoadGeneration||snapshot!==dailyClosingData||auth?.currentUser?.uid!==uid||!authorized||!canManageCashShifts)throw new Error('Drawer summary is no longer current.');
    return result.data;
  }
  let managerShiftId=$state(''); let managerCashAmount=$state(''); let managerReason=$state('');
  let shiftAuditExpenses=$state<Raw[]>([]),voidedCounterExpenseAudit=$state<Raw[]>([]);
  let allShiftAuditExpenses:Raw[]=[];
  let scopeDiagnostics=$state<StoreScopeDiagnostics>({unknownShifts:0,unknownExpenses:0});
  let selectedAccount=$state('1100'); let showJournalForm=$state(false);
  let dailyCashReportDate=$state(today()); let cashControlDate=$state(today()); let cashOpeningFloat=$state(''); let cashCountedClosing=$state(''); let cashCountNote=$state('');
  let journalDate=$state(today()); let journalReference=$state(''); let journalDescription=$state('');
  let draftLines=$state<DraftLine[]>([
    {accountCode:'1000',debit:'',credit:'',memo:''},
    {accountCode:'3000',debit:'',credit:'',memo:''}
  ]);
  const allEntries=$derived([...generatedEntries,...manualEntries].sort((a,b)=>a.date.localeCompare(b.date)||a.entryNo.localeCompare(b.entryNo)));
  const filteredEntries=$derived(allEntries.filter(e=>(!fromDate||e.date>=fromDate)&&(!toDate||e.date<=toDate)&&(!search.trim()||`${e.entryNo} ${e.reference} ${e.description} ${e.source}`.toLowerCase().includes(search.trim().toLowerCase()))));
  const asOfEntries=$derived(allEntries.filter(e=>!toDate||e.date<=toDate));
  const totals=$derived(filteredEntries.reduce((acc,e)=>({debit:round(acc.debit+e.debitTotal),credit:round(acc.credit+e.creditTotal)}),{debit:0,credit:0}));
  function summarize(entries:Journal[]){return accounts.map(a=>{let debit=0,credit=0;for(const e of entries)for(const l of e.lines)if(l.accountCode===a.code){debit+=l.debit;credit+=l.credit;}debit=round(debit);credit=round(credit);return {...a,debit,credit,net:round(debit-credit),debitBalance:Math.max(0,round(debit-credit)),creditBalance:Math.max(0,round(credit-debit))};});}
  const accountTotals=$derived(summarize(filteredEntries));
  const asOfAccountTotals=$derived(summarize(asOfEntries));
  const amountFor=(list:ReturnType<typeof summarize>,code:string,side:'debit'|'credit')=>{const a=list.find(x=>x.code===code);return a?(side==='debit'?a.debitBalance:a.creditBalance):0;};
  const customerReceivables=$derived(amountFor(asOfAccountTotals,'1100','debit'));
  const supplierPayables=$derived(amountFor(asOfAccountTotals,'2000','credit'));
  const customerCredits=$derived(amountFor(asOfAccountTotals,'2200','credit'));
  const tbDebit=$derived(round(asOfAccountTotals.reduce((s,a)=>s+a.debitBalance,0)));
  const tbCredit=$derived(round(asOfAccountTotals.reduce((s,a)=>s+a.creditBalance,0)));
  const revenue=$derived(amountFor(accountTotals,'4000','credit'));
  const salesReturns=$derived(amountFor(accountTotals,'4050','debit'));
  const netRevenue=$derived(round(revenue-salesReturns));
  const cogs=$derived(amountFor(accountTotals,'5000','debit'));
  const operatingExpenses=$derived(round(accountTotals.filter(a=>a.type==='Expense'&&a.code!=='5000').reduce((s,a)=>s+a.net,0)));
  const grossProfit=$derived(round(netRevenue-cogs));
  const netProfit=$derived(round(grossProfit-operatingExpenses));
  const asOfRevenue=$derived(amountFor(asOfAccountTotals,'4000','credit'));
  const asOfReturns=$derived(amountFor(asOfAccountTotals,'4050','debit'));
  const asOfCogs=$derived(amountFor(asOfAccountTotals,'5000','debit'));
  const asOfExpenses=$derived(round(asOfAccountTotals.filter(a=>a.type==='Expense'&&a.code!=='5000').reduce((s,a)=>s+a.net,0)));
  const asOfProfit=$derived(round(asOfRevenue-asOfReturns-asOfCogs-asOfExpenses));
  const assets=$derived(round(asOfAccountTotals.filter(a=>a.type==='Asset').reduce((s,a)=>s+a.debitBalance,0)+asOfAccountTotals.filter(a=>a.type==='Liability').reduce((s,a)=>s+a.debitBalance,0)));
  const liabilities=$derived(round(asOfAccountTotals.filter(a=>a.type==='Liability').reduce((s,a)=>s+a.creditBalance,0)+asOfAccountTotals.filter(a=>a.type==='Asset').reduce((s,a)=>s+a.creditBalance,0)));
  const capitalAndRetained=$derived(round(asOfAccountTotals.filter(a=>a.type==='Equity').reduce((s,a)=>s+a.creditBalance-a.debitBalance,0)+asOfProfit));
  const balanceDifference=$derived(round(assets-liabilities-capitalAndRetained));
  function buildAccountRows(){
    let balance=0;
    const rows:Array<{entry:Journal;line:JournalLine;balance:number}> = [];
    for(const entry of allEntries){
      if(toDate&&entry.date>toDate)continue;
      for(const line of entry.lines){
        if(line.accountCode!==selectedAccount)continue;
        balance=round(balance+line.debit-line.credit);
        const haystack=`${entry.entryNo} ${entry.reference} ${entry.description} ${entry.source}`.toLowerCase();
        if((!fromDate||entry.date>=fromDate)&&(!search.trim()||haystack.includes(search.trim().toLowerCase())))rows.push({entry,line,balance});
      }
    }
    return rows;
  }
  const selectedAccountEntries=$derived(buildAccountRows());
  function buildCashBankRows(){
    const codes=['1000','1010','1020','1030'];
    const running=new Map<string,number>();
    const rows:Array<{entry:Journal;line:JournalLine;balance:number}> = [];
    for(const entry of allEntries){
      if(toDate&&entry.date>toDate)continue;
      for(const line of entry.lines){
        if(codes.indexOf(line.accountCode)<0)continue;
        const next=round((running.get(line.accountCode)??0)+line.debit-line.credit);
        running.set(line.accountCode,next);
        const haystack=`${entry.entryNo} ${entry.reference} ${entry.description} ${entry.source}`.toLowerCase();
        if((!fromDate||entry.date>=fromDate)&&(!search.trim()||haystack.includes(search.trim().toLowerCase())))rows.push({entry,line,balance:next});
      }
    }
    return rows;
  }
  const cashBankRows=$derived(buildCashBankRows());
  const shiftAuditSummary=$derived({
    awaitingShiftReview:cashierShifts.filter(s=>s.status==='pending_review').length,
    automaticBalanced:cashierShifts.filter(s=>isAutomaticallyClosed(s.id,s)).length,
    reviewedVariance:cashierShifts.filter(s=>s.status==='reviewed'&&Math.abs(num(s.variance))>=0.01).length,
    awaitingReceipt:shiftAuditExpenses.filter(e=>['awaiting_document','legacy_unreviewed'].includes(String(e.data.reviewStatus??'legacy_unreviewed'))).length,
    pendingExpenseReview:shiftAuditExpenses.filter(e=>e.data.reviewStatus==='pending_review').length,
    rejectedExpenses:shiftAuditExpenses.filter(e=>e.data.reviewStatus==='rejected').length,
    unlinkedExpenses:shiftAuditExpenses.filter(e=>!e.data.cashierShiftId||!cashierShifts.some(s=>s.id===String(e.data.cashierShiftId))).length
  });
  const shiftAuditRows=$derived(cashierShifts.filter(s=>s.status!=='open').map(shift=>{
    const expenses=shiftAuditExpenses.filter(e=>String(e.data.cashierShiftId??'')===shift.id);
    const expenseTotal=round(expenses.reduce((sum,e)=>sum+num(e.data.totalAmount??e.data.amountEntered),0));
    const awaiting=expenses.filter(e=>['awaiting_document','legacy_unreviewed'].includes(String(e.data.reviewStatus??'legacy_unreviewed'))).length;
    const pending=expenses.filter(e=>e.data.reviewStatus==='pending_review').length;
    const rejected=expenses.filter(e=>e.data.reviewStatus==='rejected').length;
    const calc=calculateShiftCash(shift);
    const variance=shift.status==='reviewed'?(typeof shift.variance==='number'&&Number.isFinite(shift.variance)?shift.variance:null):(hasLedgerComparison(shift,calc)?calc.variance:null);
    const flags:string[]=[];
    if(shift.status==='pending_review')flags.push('Shift awaiting reconciliation');
    if(shift.status==='auto_closed'&&!isAutomaticallyClosed(shift.id,shift))flags.push('Automatic-close evidence unavailable');
    if(isAutomaticallyClosed(shift.id,shift)&&(calc.unmatched>0||calc.variance===null||Math.abs(calc.variance)>=0.01))flags.push('Separate Books ledger requires investigation');
    if(variance!==null&&Math.abs(variance)>=0.01)flags.push(variance<0?'Cash shortage':'Cash overage');
    if(awaiting)flags.push(`${awaiting} expense receipt(s) missing`);
    if(pending)flags.push(`${pending} expense(s) pending review`);
    if(rejected)flags.push(`${rejected} rejected expense(s)`);
    return {shift,expenses,expenseTotal,awaiting,pending,rejected,variance,flags};
  }));
  const shiftBusinessDate=(shift:CashierShift)=>{
    const raw=shift.closedAt?.toDate?shift.closedAt.toDate():shift.closedAtClient?new Date(shift.closedAtClient):shift.openedAt?.toDate?shift.openedAt.toDate():shift.openedAtClient?new Date(shift.openedAtClient):null;
    if(!raw||!Number.isFinite(raw.getTime()))return '';
    return `${raw.getFullYear()}-${String(raw.getMonth()+1).padStart(2,'0')}-${String(raw.getDate()).padStart(2,'0')}`;
  };
  const dailyCashReportRows=$derived(cashierShifts.filter(shift=>shift.id!=='active-control'&&shiftBusinessDate(shift)===dailyCashReportDate).map(shift=>{
    const calc=calculateShiftCash(shift);
    const expenses=shiftAuditExpenses.filter(expense=>String(expense.data.cashierShiftId??'')===shift.id);
    const pettyCash=round(expenses.reduce((sum,expense)=>sum+num(expense.data.totalAmount??expense.data.amountEntered),0));
    const physical=typeof shift.closingCash==='number'&&Number.isFinite(shift.closingCash)&&shift.closingCash>=0?shift.closingCash:null;
    const variance=shift.status==='reviewed'?(typeof shift.variance==='number'&&Number.isFinite(shift.variance)?shift.variance:null):(hasLedgerComparison(shift,calc)?calc.variance:null);
    return {shift,calc,expenses,pettyCash,physical,variance};
  }).sort((a,b)=>String(a.shift.cashierName??'').localeCompare(String(b.shift.cashierName??''))));
  const dailyCashReportTotals=$derived(dailyCashReportRows.reduce((total,row)=>({
    opening:round(total.opening+num(row.shift.openingCash)),cashIn:round(total.cashIn+row.calc.cashIn),cashOut:round(total.cashOut+row.calc.cashOut),
    expected:round(total.expected+(row.physical===null?0:row.calc.expectedCash)),physical:round(total.physical+(row.physical??0)),variance:round(total.variance+(row.variance??0)),
    pettyCash:round(total.pettyCash+row.pettyCash),closed:total.closed+(row.physical===null?0:1),reviewed:total.reviewed+(row.shift.status==='reviewed'?1:0),automatic:total.automatic+(isAutomaticallyClosed(row.shift.id,row.shift)?1:0),pending:total.pending+(row.shift.status==='pending_review'?1:0),
    missingReceipts:total.missingReceipts+row.expenses.filter(expense=>['awaiting_document','legacy_unreviewed'].includes(String(expense.data.reviewStatus??'legacy_unreviewed'))).length,
    pendingExpenses:total.pendingExpenses+row.expenses.filter(expense=>expense.data.reviewStatus==='pending_review').length,
    rejectedExpenses:total.rejectedExpenses+row.expenses.filter(expense=>expense.data.reviewStatus==='rejected').length
  }),{opening:0,cashIn:0,cashOut:0,expected:0,physical:0,variance:0,pettyCash:0,closed:0,reviewed:0,automatic:0,pending:0,missingReceipts:0,pendingExpenses:0,rejectedExpenses:0}));
  const dailyComparisonComplete=$derived(dailyCashReportRows.length>0&&dailyCashReportRows.every(row=>hasLedgerComparison(row.shift,row.calc)));
  const dailyPhysicalComplete=$derived(dailyCashReportRows.length>0&&dailyCashReportRows.every(row=>row.physical!==null));
  const dailyOpeningComplete=$derived(dailyCashReportRows.length>0&&dailyCashReportRows.every(row=>typeof row.shift.openingCash==='number'&&Number.isFinite(row.shift.openingCash)&&row.shift.openingCash>=0));
  const dailyVarianceComplete=$derived(dailyCashReportRows.length>0&&dailyCashReportRows.every(row=>row.variance!==null));
  function printDailyCashReport(){window.print();}
  const cashControlRows=$derived(allEntries.filter(e=>e.date===cashControlDate).flatMap(entry=>entry.lines.filter(line=>line.accountCode==='1000').map(line=>({entry,line}))));
  const cashControlIn=$derived(round(cashControlRows.reduce((sum,row)=>sum+row.line.debit,0)));
  const cashControlOut=$derived(round(cashControlRows.reduce((sum,row)=>sum+row.line.credit,0)));
  const cashControlOpening=$derived(Math.max(0,num(cashOpeningFloat)));
  const cashControlExpected=$derived(round(cashControlOpening+cashControlIn-cashControlOut));
  const cashCountedValid=$derived(cashCountedClosing.trim()!==''&&Number.isFinite(Number(cashCountedClosing))&&Number(cashCountedClosing)>=0);
  const cashControlVariance=$derived(cashCountedValid?round(Number(cashCountedClosing)-cashControlExpected):null);
  function calculateShiftCash(shift:CashierShift):CashShiftCalc {
    const opened=shift.openedAt?.toDate?shift.openedAt.toDate():shift.openedAtClient?new Date(shift.openedAtClient):null;
    const closed=shift.closedAt?.toDate?shift.closedAt.toDate():shift.closedAtClient?new Date(shift.closedAtClient):null;
    let cashIn=0,cashOut=0,unmatched=0,matched=0;
    if(!opened||!closed||!Number.isFinite(opened.getTime())||!Number.isFinite(closed.getTime())) return {cashIn,cashOut,expectedCash:round(num(shift.openingCash)),variance:null,unmatched:0,matched:0};
    for(const entry of allEntries){
      const hasCash=entry.lines.some(line=>line.accountCode==='1000'&&(line.debit>0||line.credit>0)); if(!hasCash)continue;
      const rawCreated=entry.createdAt as {toDate?:()=>Date}|Date|string|undefined;const created=rawCreated&&typeof rawCreated==='object'&&'toDate' in rawCreated&&typeof rawCreated.toDate==='function'?rawCreated.toDate():rawCreated instanceof Date?rawCreated:typeof rawCreated==='string'?new Date(rawCreated):null;
      if(!created){if(entry.date>=opened.toISOString().slice(0,10)&&entry.date<=closed.toISOString().slice(0,10))unmatched++;continue;}
      if(created>=opened&&created<=closed){for(const line of entry.lines)if(line.accountCode==='1000'){cashIn+=line.debit;cashOut+=line.credit;}matched++;}
    }
    cashIn=round(cashIn);cashOut=round(cashOut);const expectedCash=round(num(shift.openingCash)+cashIn-cashOut);
    return {cashIn,cashOut,expectedCash,variance:shift.closingCash===undefined?null:round(num(shift.closingCash)-expectedCash),unmatched,matched};
  }
  let pendingManager=$state<ManagerPending|null>(null),managerRecoveryBlocked=$state(false),managerUid=$state('');
  let managerControl=$state<{status:string;activeShiftId:string|null;lastClosedShiftId:string|null}|null>(null);
  function restoreManagerAction(uid:string){pendingManager=null;managerRecoveryBlocked=false;try{pendingManager=restoreManager(uid);if(pendingManager)tab='cashcontrol';}catch{managerRecoveryBlocked=true;}}
  function managerActionAllowed(shift:CashierShift){return isStoreDrawerRecord(shift)&&!!managerControl&&((shift.status==='open'&&managerControl.status==='open'&&managerControl.activeShiftId===shift.id&&shift.cashierUid!==managerUid)||(shift.status==='pending_review'&&managerControl.status==='closed'&&managerControl.activeShiftId===null&&managerControl.lastClosedShiftId===shift.id));}
  async function submitManager(){
    if(!functions||!authorized||!canManageCashShifts||saving||loading||!pendingManager||auth?.currentUser?.uid!==pendingManager.uid)return;
    const p=$state.snapshot(pendingManager);saving=true;error='';notice='';
    try{
      const r=(await httpsCallable<typeof p.payload,ManagerResult>(functions,'manageCashierShiftIntervention')(p.payload)).data;
      if(!r.saved||r.shiftId!==p.payload.shiftId||!r.eventId||r.status!=='pending_review'||!r.financeReviewOutstanding||!r.electronicReviewRequired)throw Error('Manager intervention not confirmed.');
      clearManager(p);if(auth?.currentUser?.uid!==p.uid)return;pendingManager=null;managerCashAmount='';managerReason='';managerShiftId='';notice=managerNotice(p.payload.kind);await load();
    }catch(e){if(auth?.currentUser?.uid!==p.uid)return;if(managerNotApplied(e)){try{clearManager(p);pendingManager=null;await load();error=e instanceof Error?e.message:'Drawer changed. Review again.';}catch{error='Cannot clear the saved manager action. Retry the same request.';}}else error='Manager action outcome not confirmed. Retry the same saved request; do not record twice.';}
    finally{saving=false;}
  }
  async function managerIntervene(shift:CashierShift,kind:ManagerKind){
    if(pendingJournal||journalRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving){error='Resolve the pending action first.';return;}
    if(!functions||!auth?.currentUser||!canManageCashShifts||!managerActionAllowed(shift))return;
    const amount=Number(managerCashAmount),reason=managerReason.trim(),uid=auth.currentUser.uid;
    if(String(managerCashAmount??'').trim()===''||!Number.isFinite(amount)||amount<0||amount>10000000||Math.abs(amount*100-Math.round(amount*100))>0.00001){error='Enter a valid physical cash count (zero is valid).';return;}
    if(reason.length<12){error='Enter a detailed reason of at least 12 characters.';return;}
    const d:ManagerPreview={action:'preview',kind,shiftId:shift.id,closingCash:Math.round(amount*100)/100,reason};saving=true;error='';notice='';
    try{
      if(sessionStorage.getItem('wellwith-cashier-drawer-v1:'+uid)){error='Resolve the saved normal drawer action in the cashier panel first.';return;}
      const r=(await httpsCallable<ManagerPreview,ManagerReview>(functions,'manageCashierShiftIntervention')(d)).data;
      if(auth?.currentUser?.uid!==uid||managerShiftId!==shift.id||!managerConfirm(r,d,money))return;
      const p=managerCommit(uid,d,r);try{storeManager(p);}catch{managerRecoveryBlocked=true;error='Manager request not sent: resolve recovery storage first.';return;}pendingManager=p;
    }catch(e){if(auth?.currentUser?.uid===uid)error=e instanceof Error?e.message:'Manager preview failed.';return;}finally{saving=false;}
    await submitManager();
  }
  const managerEmergencyClose=(shift:CashierShift)=>managerIntervene(shift,'emergency_close');
  const managerCorrectPendingCount=(shift:CashierShift)=>managerIntervene(shift,'cash_count_correction');

  let baselineRequest:{uid:string;shiftId:string;expectedClosingCash:number;requestId:string}|null=null;
  async function initializeCashHandoverBaseline(){
    if(pendingJournal||journalRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving){error='Resolve the pending journal or manager action before changing a cash shift.';return;}
    if(!db||!auth?.currentUser||!authorized||!shiftLoaded||!managerControl||managerControl.status!=='closed'||managerControl.activeShiftId!==null)return;
    const latestClosed=cashierShifts.find(item=>item.status!=='open');
    if(!latestClosed){error='No previous closed shift exists to initialize.';return;}
    if(cashierShifts.some(item=>item.status==='pending_review')){error='Reconcile every pending closed shift before initializing the handover baseline.';return;}
    if(latestClosed.status!=='reviewed'){error='Reconcile the latest closed shift before initializing the handover baseline.';return;}
    saving=true;error='';notice='';
    try{
      if(!functions)throw new Error('The secure handover service is unavailable.');
      const expectedClosingCash=latestClosed.closingCash;
      if(typeof expectedClosingCash!=='number'||!Number.isFinite(expectedClosingCash)||expectedClosingCash<0)throw new Error('The latest closing count is invalid. Review the shift before initializing.');
      const uid=auth.currentUser.uid;
      let pending=baselineRequest;
      if(!pending||pending.uid!==uid||pending.shiftId!==latestClosed.id||pending.expectedClosingCash!==expectedClosingCash){
        pending={uid,shiftId:latestClosed.id,expectedClosingCash,requestId:crypto.randomUUID()};
        baselineRequest=pending;
      }
      const result=await httpsCallable<{shiftId:string;expectedClosingCash:number;requestId:string},{initialized:boolean;replayed:boolean;shiftId:string;closingCash?:number}>(functions,'initializeCashHandoverBaseline')({shiftId:pending.shiftId,expectedClosingCash:pending.expectedClosingCash,requestId:pending.requestId});
      if(auth.currentUser?.uid!==uid)return;
      baselineRequest=null;
      if(!result.data.initialized){notice='A handover baseline is already recorded. No changes were made.';return;}
      notice=`Handover baseline initialized from ${latestClosed.cashierName}'s latest reconciled shift. The next opening float must match ${money(result.data.closingCash??expectedClosingCash)}.`;
    }catch(e){error=e instanceof Error?e.message:'Unable to initialize handover baseline.';}finally{saving=false;}
  }

  async function reviewCashierShift(shift:CashierShift){
    if(pendingJournal||journalRecoveryBlocked||pendingManager||managerRecoveryBlocked||saving){error='Resolve the pending journal or manager action before changing a cash shift.';return;}
    if(!db||!auth?.currentUser||!authorized||!shiftLoaded||!isStoreDrawerRecord(shift)||!cashierShifts.some(s=>s.id===shift.id&&isStoreDrawerRecord(s))||shift.status!=='pending_review')return;
    if(shift.counterExpenseCorrectionVersion!=null){
      const ids=shift.counterExpenseCorrectionIds,rows=voidedCounterExpenseAudit.filter(r=>{const m=counterExpenseDuplicateVoid(r.data);return !!m&&m.eventId===shift.counterExpenseCorrectionVersion&&m.shiftId===shift.id;});
      const valid=validCounterCorrectionVersion(shift.counterExpenseCorrectionVersion)&&Array.isArray(ids)&&ids.length>0&&ids.length<=2&&new Set(ids).size===ids.length&&rows.length===ids.length&&rows.every(r=>ids.includes(r.id))&&rows.reduce((sum,r)=>sum+(counterExpenseDuplicateVoid(r.data)?.paidPaise??0),0)===shift.counterExpenseCorrectionPaidPaise;
      if(!valid){error='The exact duplicate-expense correction evidence is not loaded. Refresh Books; no review was saved.';return;}
    }
    const reviewerUid=auth.currentUser.uid;const dashboardGeneration=booksLoadGeneration;const calc=calculateShiftCash(shift);if(!recordedCash(shift.openingCash)||!recordedCash(shift.closingCash)||calc.variance===null){error='This shift has no valid opening/closing count or timestamp window.';return;}if(calc.unmatched>0){error=`Cannot finalize this shift: ${calc.unmatched} cash movement(s) on the shift date have no usable timestamp. Correct or investigate those source records first.`;return;}
    const savedCounter=shift.closingReconciliation;
    if(!savedCounter){
      if(!window.confirm('There is no cashier-submitted UPI/card check for this shift. Confirm only after manually verifying the actual recorded UPI and card collections (and any differences) against your payment evidence, and checking the all-source Books cash ledger and current physical count. This does not verify bank settlement or create payment records. Mark Finance review complete?'))return;
    }else if(savedCounter.otherCashMovements||savedCounter.unresolvedPayments||Math.abs(calc.expectedCash-savedCounter.expectedCashPaise/100)>=0.01||savedCounter.variances.upiPaise!==0||savedCounter.variances.cardPaise!==0){
      if(!window.confirm('Counter checks contain differences or other cash sources. Verify the recorded UPI/card totals and the separate all-source Books cash ledger before marking reviewed. No journal, invoice or cash record will be changed.'))return;
    }
    saving=true;error='';notice='';
    try{
      const shiftRef=doc(db,'cashierShifts',shift.id);const controlRef=doc(db,'cashierShifts','active-control');
      const latestClosed=cashierShifts.find(item=>item.status!=='open');
      await runTransaction(db,async tx=>{
        const [shiftSnap,controlSnap]=await Promise.all([tx.get(shiftRef),tx.get(controlRef)]);
        if(!shiftSnap.exists()||!isStoreDrawerRecord(shiftSnap.data())||shiftSnap.data().status!=='pending_review')throw new Error('This shift has already been reviewed or changed. Refresh the page.');
        const current=shiftSnap.data();
        if(current.closingCash!==shift.closingCash||(current.lastManagerEventId??null)!==(shift.lastManagerEventId??null)||(current.counterExpenseCorrectionVersion??null)!==(shift.counterExpenseCorrectionVersion??null)||JSON.stringify(current.counterExpenseCorrectionIds??[])!==JSON.stringify(shift.counterExpenseCorrectionIds??[])||(current.counterExpenseCorrectionPaidPaise??null)!==(shift.counterExpenseCorrectionPaidPaise??null))throw new Error('Physical closing count or manager event changed since your review. Refresh and verify the latest count and payment evidence before saving.');
        if(current.counterExpenseCorrectionVersion!=null&&!validCounterCorrectionVersion(current.counterExpenseCorrectionVersion))throw new Error('Counter correction version is not valid. Accounts must review.');
        tx.update(shiftRef,{status:'reviewed',...(current.counterExpenseCorrectionVersion?{reviewedExpenseCorrectionVersion:current.counterExpenseCorrectionVersion}:{}),expectedCash:calc.expectedCash,cashIn:calc.cashIn,cashOut:calc.cashOut,variance:calc.variance,unmatchedCashEntries:calc.unmatched,matchedCashEntries:calc.matched,reviewedAt:serverTimestamp(),reviewedBy:reviewerUid});
        if(managerControl?.status==='closed'&&managerControl.activeShiftId===null&&latestClosed?.id===shift.id&&controlSnap.exists()&&isStoreDrawerRecord(controlSnap.data())&&controlSnap.data().status==='closed'&&!controlSnap.data().activeShiftId&&(controlSnap.data().lastClosedShiftId===null||controlSnap.data().lastClosedShiftId===shift.id)){
          tx.update(controlRef,{lastClosedShiftId:shift.id,updatedAt:serverTimestamp(),updatedBy:reviewerUid});
        }
      });
      cashierShifts=cashierShifts.map(item=>item.id===shift.id?{...item,...calc,variance:calc.variance as number,status:'reviewed',reviewedBy:reviewerUid}:item);notice=`Shift for ${shift.cashierName} reconciled. Variance: ${money(calc.variance)}.`;
      // Mirror only the confirmed review status in the dashboard's own loaded snapshot.
      if(dailyClosingData?.viewerUid===reviewerUid&&auth?.currentUser?.uid===reviewerUid&&dashboardGeneration===booksLoadGeneration){
        dailyClosingData={...dailyClosingData,shifts:dailyClosingData.shifts.map(item=>item.id===shift.id?{...item,status:'reviewed'}:item)};
      }
    }catch(e){error=e instanceof Error?e.message:'Unable to save shift reconciliation.';}finally{saving=false;}
  }
  const manualDebit=$derived(round(draftLines.reduce((s,l)=>s+num(l.debit),0)));
  const manualCredit=$derived(round(draftLines.reduce((s,l)=>s+num(l.credit),0)));

  function clearFilters(){fromDate='';toDate='';search='';}
  function fmtDate(date:string){if(!date)return '—';const [y,m,d]=date.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-IN');}
  function downloadCsv(name:string,rows:unknown[][]){const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
  function exportJournal(){const rows:unknown[][]=[['Date','Entry No','Reference','Description','Source','Account Code','Account','Debit','Credit']];for(const e of filteredEntries){for(const l of e.lines){rows.push([e.date,e.entryNo,e.reference,e.description,e.source,l.accountCode,l.accountName,l.debit,l.credit]);}}downloadCsv(`wellwith-general-journal-${today()}.csv`,rows);}
  function exportCashControl(){const rows:unknown[][]=[['Date','Opening float','Cash inflows','Cash outflows','Expected closing cash','Physical closing cash','Variance','Note'],[cashControlDate,cashControlOpening,cashControlIn,cashControlOut,cashControlExpected,cashCountedClosing===''?'':num(cashCountedClosing),cashControlVariance===null?'':cashControlVariance,cashCountNote],[],['Date','Entry','Reference','Source','Narration','Cash in','Cash out'],...cashControlRows.map(r=>[r.entry.date,r.entry.entryNo,r.entry.reference,r.entry.source,r.entry.description,r.line.debit,r.line.credit])];downloadCsv(`wellwith-daily-cash-reconciliation-${cashControlDate}.csv`,rows);}
  function exportTrial(){downloadCsv(`wellwith-trial-balance-${today()}.csv`,[['Code','Account','Type','Debit balance','Credit balance'],...asOfAccountTotals.map(a=>[a.code,a.name,a.type,a.debitBalance,a.creditBalance]),['TOTAL','','',tbDebit,tbCredit]]);}
  function exportLedger(){const a=accountByCode.get(selectedAccount);downloadCsv(`wellwith-ledger-${selectedAccount}-${today()}.csv`,[['Date','Entry No','Reference','Description','Debit','Credit'],...selectedAccountEntries.map(({entry,line})=>[entry.date,entry.entryNo,entry.reference,entry.description,line.debit,line.credit])]);}
  function exportCashBank(){downloadCsv(`wellwith-cash-bank-book-${today()}.csv`,[['Date','Entry No','Account','Description','Debit','Credit','Running balance'],...cashBankRows.map(r=>[r.entry.date,r.entry.entryNo,r.line.accountName,r.entry.description,r.line.debit,r.line.credit,r.balance])]);}
  function openJournal(){if(pendingJournal||saving||journalRecoveryBlocked)return;journalDate=today();journalReference='';journalDescription='';draftLines=[{accountCode:'1000',debit:'',credit:'',memo:''},{accountCode:'3000',debit:'',credit:'',memo:''}];error='';notice='';showJournalForm=true;}
  function addJournalLine(){draftLines=[...draftLines,{accountCode:'1000',debit:'',credit:'',memo:''}];}
  function removeJournalLine(i:number){if(draftLines.length>2)draftLines=draftLines.filter((_,idx)=>idx!==i);}
  type JournalRequest={requestId:string;entryDate:string;reference:string;description:string;lines:{accountCode:string;debit:number;credit:number;memo:string}[]};
  type PendingJournal={uid:string;payload:JournalRequest};
  let pendingJournal=$state<PendingJournal|null>(null);
  let journalRecoveryBlocked=$state(false);
  const journalKey=(uid:string)=>'wellwith-manual-journal-v1:'+uid;
  function restoreJournal(uid:string){pendingJournal=null;journalRecoveryBlocked=false;showJournalForm=false;
    try{const raw=sessionStorage.getItem(journalKey(uid));if(!raw)return;
      const p=JSON.parse(raw) as PendingJournal;
      if(p?.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.payload.requestId)||typeof p.payload.entryDate!=='string'||typeof p.payload.reference!=='string'||typeof p.payload.description!=='string'||!Array.isArray(p.payload.lines)||p.payload.lines.length<2||p.payload.lines.length>100||p.payload.lines.some(l=>!l||typeof l.accountCode!=='string'||typeof l.debit!=='number'||typeof l.credit!=='number'||typeof l.memo!=='string'))throw new Error('Unrecognized journal marker');
      pendingJournal=p;showJournalForm=true;
    }catch{journalRecoveryBlocked=true;}
  }
  function clearJournal(uid:string){sessionStorage.removeItem(journalKey(uid));pendingJournal=null;}
  async function saveJournal(){
    if(saving||journalRecoveryBlocked)return;
    if(pendingJournal){await submitPendingJournal();return;}
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized){error='An active account with Accounts, Owner or Super Admin access is required.';return;}
    if(!journalDescription.trim()){error='Enter a journal narration.';return;}
    const lines=draftLines.map(l=>({accountCode:l.accountCode,debit:Number(l.debit||0),credit:Number(l.credit||0),memo:l.memo.trim()}));
    if(lines.some(l=>(!accountByCode.has(l.accountCode)||l.accountCode==='1040')||[l.debit,l.credit].some(n=>!Number.isFinite(n)||n<0||Math.abs(n*100-Math.round(n*100))>0.00001)||l.debit>0&&l.credit>0)){error='Select a valid account and nonnegative whole-paise debit or credit on each line.';return;}
    const clean=lines.filter(l=>l.debit>0||l.credit>0),dr=clean.reduce((n,l)=>n+Math.round(l.debit*100),0),cr=clean.reduce((n,l)=>n+Math.round(l.credit*100),0);
    if(clean.length<2||dr<=0||dr!==cr){error='Journal must contain at least two non-zero lines with equal positive debits and credits.';return;}
    const attempt:PendingJournal={uid:auth.currentUser.uid,payload:{requestId:crypto.randomUUID(),entryDate:journalDate,reference:journalReference.trim(),description:journalDescription.trim(),lines:clean}};
    try{sessionStorage.setItem(journalKey(attempt.uid),JSON.stringify(attempt));pendingJournal=attempt;}catch{journalRecoveryBlocked=true;error='Journal not sent: browser recovery storage is unavailable.';return;}
    await submitPendingJournal();
  }
  async function submitPendingJournal(){
    if(saving||!pendingJournal)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingJournal.uid||!authorized){error='Sign in using the account that started this journal.';return;}
    saving=true;error='';notice='';
    try{
      const submit=httpsCallable<JournalRequest,{saved:boolean;entryNo:string}>(functions,'recordJournalEntry');
      const result=(await submit($state.snapshot(pendingJournal.payload))).data;
      if(!result?.saved)throw new Error('Journal confirmation unavailable.');
      clearJournal(pendingJournal.uid);showJournalForm=false;await load();tab='journal';
      notice=`Journal ${result.entryNo} posted.`;
    }catch(e){
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found'].includes(code??'')&&pendingJournal){
        try{clearJournal(pendingJournal.uid);error=e instanceof Error?e.message:'Journal was rejected. Review the register before retrying.';}catch{error='Unable to clear the journal recovery marker. Retry the same request.';}
      }else{error='Journal outcome not confirmed. Do not post a second journal. Retry the same saved request, including after reloading this tab.';}
    }finally{saving=false;}
  }
  async function load(){
    const generation=++booksLoadGeneration;
    dailyClosingData=null;godownDiagnostic=null;monthlyGoods=emptyMonthlyGoods;shiftLoaded=false;shiftLoading=false;shiftError='';cashierShifts=[];allShiftAuditExpenses=[];shiftAuditExpenses=[];scopeDiagnostics={unknownShifts:0,unknownExpenses:0};
    loading=true;error='';canManageCashShifts=false;managerControl=null;managerUid='';
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    try{
      const loadUid=auth.currentUser.uid;
      const profile=await getDoc(doc(db,'users',loadUid));
      if(auth?.currentUser?.uid!==loadUid||generation!==booksLoadGeneration)return;
      if(!profile.exists()||!canAccessModule(profile.data().role, 'books')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      canManageCashShifts=['super_admin','owner','manager','accounts'].includes(String(profile.data().role??''));
      const names=['sales','customerReceipts','customerCreditNotes','purchaseInvoices','supplierPayments','supplierDebitNotes','expenses','inventoryMovements','inventoryBatches','journalEntries'];
      const snaps=await Promise.all(names.map(name=>getDocs(collection(db!,name))));
      if(auth?.currentUser?.uid!==loadUid||generation!==booksLoadGeneration)return;
      const raw=(idx:number):Raw[]=>snaps[idx].docs.map(d=>({id:d.id,data:d.data()}));
      voidedCounterExpenseAudit=raw(6).filter(r=>!!counterExpenseDuplicateVoid(r.data));
      allShiftAuditExpenses=raw(6).filter(r=>!counterExpenseDuplicateVoid(r.data)&&(r.data.recordedFrom==='cashier_shift'||Boolean(r.data.cashierShiftId)));
      monthlyGoods=januaryGoodsInputs({sales:raw(0),receipts:raw(1),creditNotes:raw(2),purchases:raw(3),supplierPayments:raw(4)});
      const built=buildOperationalEntries({sales:raw(0),receipts:raw(1),creditNotes:raw(2),purchases:raw(3),supplierPayments:raw(4),debitNotes:raw(5),expenses:raw(6),movements:raw(7),batches:raw(8)});
      generatedEntries=built.entries;warnings=built.warnings;
      reconciliationIssues=buildReconciliationIssues({sales:raw(0),receipts:raw(1),creditNotes:raw(2),movements:raw(7)});
      const paymentAudit=buildPaymentAudit({sales:raw(0),receipts:raw(1)});
      paymentIssues=paymentAudit.issues; paymentAuditTotals=paymentAudit.totals;
      manualEntries=raw(9).map(r=>{const v=r.data;const lines=Array.isArray(v.lines)?v.lines as JournalLine[]:[];return{id:r.id,entryNo:String(v.entryNo??r.id),date:String(v.entryDate??''),reference:String(v.reference??''),description:String(v.description??''),source:'Manual journal',lines,debitTotal:num(v.totalDebit),creditTotal:num(v.totalCredit),createdAt:v.createdAt,manual:true};}).filter(e=>e.lines.length>0);
      if(canManageCashShifts&&generation===booksLoadGeneration&&auth?.currentUser?.uid===loadUid){
        if(cashSection(tab))await loadShiftHistory(generation,loadUid);
        try{
          const warehouse=(await getDoc(doc(db!,'businessSettings','warehouseLocations'))).data();
          if(generation!==booksLoadGeneration||auth?.currentUser?.uid!==loadUid||!canManageCashShifts)return;
          godownDiagnostic=reconcileGodownCosts({sales:raw(0),creditNotes:raw(2),purchases:raw(3),movements:raw(7),batches:raw(8),warehouseMaster:warehouse});
        }catch{if(generation===booksLoadGeneration&&auth?.currentUser?.uid===loadUid)godownDiagnostic=null;}
      }
    }catch(e){if(generation!==booksLoadGeneration)return;authorized=false;error=e instanceof Error?e.message:'Unable to load accounting books.';}
    finally{if(generation===booksLoadGeneration)loading=false;}
  }
  if(auth)observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;if(uid){restoreJournal(uid);restoreManagerAction(uid);}else{pendingJournal=null;showJournalForm=false;journalRecoveryBlocked=false;pendingManager=null;managerRecoveryBlocked=false;managerControl=null;}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
  import './Books.css';
</script>
<svelte:head><title>Books & Accounts · WELLWITH OS</title></svelte:head>
<div class="books-module">
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Books & Accounts</h1><p class="muted">Double-entry journal, trial balance, profit & loss and balance sheet.</p></div><div class="heading-actions"><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button><button class="primary" onclick={openJournal} disabled={!authorized}>＋ Journal entry</button></div></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if pendingManager}<div class="message error">Manager action awaiting confirmation. <button class="secondary" onclick={submitManager} disabled={saving||loading||!canManageCashShifts}>Retry same manager action</button></div>{/if}
{#if managerRecoveryBlocked}<div class="message error">Manager recovery storage unavailable. Resolve before changing a cash shift.</div>{/if}
{#if journalRecoveryBlocked}<div class="message error">Journal recovery storage is unavailable. Review the existing journal register before posting another entry.</div>{/if}
{#if loading}<section class="panel empty">Loading sales, purchases, expenses and accounting entries…</section>{:else if !authorized}<section class="panel empty">Books access unavailable. Check your assigned role and Firestore rules.</section>{:else}
<div class="source-note"><b>Live subledger compilation</b><span>Operational transactions are mapped into balanced journal lines for reporting. Manual journals are stored in Firestore. No operational invoices or source transactions are modified.</span></div>
<div class="metric-grid metrics"><div class="metric-card"><span>Revenue after returns</span><strong>{money(netRevenue)}</strong><small>GST excluded</small></div><div class="metric-card"><span>Operating expenses + COGS</span><strong>{money(cogs+operatingExpenses)}</strong><small>Based on loaded transaction records</small></div><div class="metric-card"><span>Net profit / (loss)</span><strong class:negative={netProfit<0}>{money(netProfit)}</strong><small>Current filtered period</small></div><div class="metric-card"><span>Trial balance</span><strong>{money(tbDebit)}</strong><small>Debit total · Credit {money(tbCredit)}</small></div></div>
<div class="filters panel"><label>From<input type="date" bind:value={fromDate}/></label><label>To<input type="date" bind:value={toDate}/></label><input class="search" bind:value={search} placeholder="Search journal, invoice, reference or narration…"/><button class="text-button" onclick={clearFilters}>Clear filters</button><span class="record-count">{filteredEntries.length} entries</span></div>
<div class="tabs">{#each [['overview','Overview'],['monthlyclose','Monthly Close'],['reconcile','Reconciliation'],...(canManageCashShifts?[['godown','Batch-cost review']]:[]),['payments','Payments'],['daybook','Day Book'],['outstanding','Outstanding'],['journal','Journal'],['cashbank','Cash & Bank'],['cashcontrol','Cash Control'],['shiftaudit','Shift Audit'],['cashdaily','Daily Cash Report'],['trial','Trial Balance'],['pl','Profit & Loss'],['balance','Balance Sheet'],['ledger','General Ledger'],['accounts','Chart of Accounts']] as item}<button class:active={tab===item[0]} onclick={()=>selectTab(item[0] as Tab)}>{item[1]}</button>{/each}</div>
{#if tab==='overview'}
  <div class="metric-grid party-metrics">
    <button class="metric-card clickable-metric" onclick={()=>tab='outstanding'}><span>You'll Get · Customer receivables</span><strong>{money(customerReceivables)}</strong><small>Open customer invoice balances · as of selected date</small></button>
    <button class="metric-card clickable-metric" onclick={()=>tab='outstanding'}><span>You'll Give · Supplier payables</span><strong>{money(supplierPayables)}</strong><small>Open supplier invoice balances · as of selected date</small></button>
    <button class="metric-card clickable-metric" onclick={()=>tab='outstanding'}><span>Customer credits / advances</span><strong>{money(customerCredits)}</strong><small>Customer credit liability · shown separately</small></button>
  </div>
  <div class="overview-grid">
    <section class="panel"><div class="panel-title"><h2>Accounting position</h2><span class:balanced={Math.abs(balanceDifference)<0.05} class:unbalanced={Math.abs(balanceDifference)>=0.05}>{Math.abs(balanceDifference)<0.05?'Balanced':'Difference'}</span></div><div class="position-grid"><div><small>Total assets</small><b>{money(assets)}</b></div><div><small>Total liabilities</small><b>{money(liabilities)}</b></div><div><small>Capital + current profit</small><b>{money(capitalAndRetained)}</b></div><div><small>Balance sheet difference</small><b>{money(balanceDifference)}</b></div></div><p class="hint">Balance sheet is cumulative through the selected To date. Opening cash, bank, capital and prior retained earnings must be introduced through balanced opening journal entries. Purchase invoice GST is provisionally mapped to Input GST Recoverable; confirm ITC eligibility against the supplier tax invoice and GSTR-2B.</p></section>
    <section class="panel"><div class="panel-title"><h2>Profitability</h2></div><div class="profit-row"><span>Sales revenue</span><b>{money(revenue)}</b></div><div class="profit-row"><span>Less: sales returns</span><b>{money(salesReturns)}</b></div><div class="profit-row strong"><span>Net revenue</span><b>{money(netRevenue)}</b></div><div class="profit-row"><span>Cost of goods sold</span><b>{money(cogs)}</b></div><div class="profit-row strong"><span>Gross profit</span><b>{money(grossProfit)}</b></div><div class="profit-row"><span>Operating expenses</span><b>{money(operatingExpenses)}</b></div><div class="profit-row strong"><span>Net profit / (loss)</span><b>{money(netProfit)}</b></div></section>
  </div>
  <section class="panel source-panel"><div class="panel-title"><h2>Auto-compiled sources</h2><p>Each source record is included once in the reports.</p></div><div class="source-grid"><div><b>{generatedEntries.filter(e=>e.source==='POS sale').length}</b><span>Sales invoices</span></div><div><b>{generatedEntries.filter(e=>e.source==='Customer receipt').length}</b><span>Customer receipts</span></div><div><b>{generatedEntries.filter(e=>e.source==='Purchase invoice').length}</b><span>Purchase invoices</span></div><div><b>{generatedEntries.filter(e=>e.source==='Supplier payment').length}</b><span>Supplier payments</span></div><div><b>{generatedEntries.filter(e=>e.source==='Expense').length}</b><span>Expenses</span></div><div><b>{generatedEntries.filter(e=>e.source.includes('return')||e.source.includes('note')).length}</b><span>Returns / credit notes</span></div><div><b>{generatedEntries.filter(e=>e.source==='COGS'||e.source==='Sales return stock').length}</b><span>Stock cost movements</span></div><div><b>{manualEntries.length}</b><span>Manual journals</span></div></div></section>
  {#if warnings.length}<section class="panel warning-panel"><h2>Source records needing review</h2><p class="hint">These records were not included because their generated journal lines did not balance.</p>{#each warnings.slice(0,10) as w}<div class="warning-line">{w}</div>{/each}</section>{/if}
{:else if tab==='godown'&&canManageCashShifts}
  <GodownCostReview diagnostic={godownDiagnostic}/>
{:else if tab==='monthlyclose'}
  <MonthlyAccountingClose entries={allEntries} goods={monthlyGoods} costRows={godownDiagnostic?.rows??[]}/>
{:else if tab==='reconcile'}
  <section class="panel">
    <div class="panel-title"><div><h2>Transaction Reconciliation Centre</h2><p>Read-only cross-checks using the operational records already loaded by Books & Accounts.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Re-run checks</button></div>
    <div class="recon-summary"><div><b>{reconciliationIssues.filter(i=>i.severity==='error').length}</b><span>Errors</span></div><div><b>{reconciliationIssues.filter(i=>i.severity==='warning').length}</b><span>Warnings</span></div><div><b>{reconciliationIssues.filter(i=>i.severity==='info').length}</b><span>Legacy references</span></div><div><b>{reconciliationIssues.length===0?'Clear':'Review'}</b><span>Audit status</span></div></div>
    {#if reconciliationIssues.length===0}<div class="recon-clear">No exceptions were found by the current checks. This is not a guarantee that all balances or documents are correct.</div>{:else}<div class="recon-list">{#each reconciliationIssues as issue (issue.id)}<article class="recon-item"><span class:severity-error={issue.severity==='error'} class:severity-warning={issue.severity==='warning'} class:severity-info={issue.severity==='info'}>{issue.severity.toUpperCase()}</span><div><b>{issue.area} · {issue.reference}</b><p>{issue.detail}</p></div></article>{/each}</div>{/if}
    <p class="hint">Checks cover duplicate completed invoice numbers, unmatched sales stock-outs, incomplete stock-out references, orphan customer receipts, orphan sales credit notes and legacy stock movements without standardized source metadata. This centre does not edit, reverse or automatically repair any transaction. Investigate the source document before making corrections.</p>
  </section>
{:else if tab==='payments'}
  <section class="panel">
    <div class="panel-title"><div><h2>Payment Reconciliation</h2><p>Read-only checks of completed POS invoices, recorded paid amounts, outstanding balances and linked customer receipts.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Re-run checks</button></div>
    <div class="payment-audit-grid">
      <div><span>Card collections recorded</span><b>{money(paymentAuditTotals.card)}</b></div>
      <div><span>UPI collections recorded</span><b>{money(paymentAuditTotals.upi)}</b></div>
      <div><span>Cash collections recorded</span><b>{money(paymentAuditTotals.cash)}</b></div>
      <div><span>Bank transfers recorded</span><b>{money(paymentAuditTotals.transfer)}</b></div>
      <div><span>Credit outstanding</span><b>{money(paymentAuditTotals.credit)}</b></div>
      <div><span>COD outstanding</span><b>{money(paymentAuditTotals.cod)}</b></div>
      <div><span>Linked customer receipts</span><b>{money(paymentAuditTotals.receipts)}</b></div>
      <div><span>Exceptions found</span><b>{paymentIssues.length}</b></div>
    </div>
    {#if paymentIssues.length===0}<div class="recon-clear">No payment-record exceptions were found by these checks. This does not verify actual bank, UPI or EDC settlement.</div>{:else}<div class="recon-list">{#each paymentIssues as issue (issue.id)}<article class="recon-item"><span class:severity-error={issue.severity==='error'} class:severity-warning={issue.severity==='warning'} class:severity-info={issue.severity==='info'}>{issue.severity.toUpperCase()}</span><div><b>{issue.reference} · {issue.customer}</b><p>{issue.detail}</p><small>{issue.mode} · Difference / amount: {money(issue.amount)}</small></div></article>{/each}</div>{/if}
    <p class="hint"><b>Settlement limitation:</b> These figures come from WELLWITH OS transaction records. There is no bank statement import, UPI settlement feed or Paytm EDC settlement feed in this workflow. Card totals are recorded card-mode sales, not confirmed Paytm settlements. Do not mark them reconciled against the bank without matching the actual settlement statement and fees.</p>
  </section>
{:else if tab==='daybook'}
  <section class="panel"><div class="panel-title"><div><h2>Day Book</h2><p>Chronological register of posted sales, receipts, purchases, supplier payments, returns, expenses and manual journals.</p></div><button class="secondary" onclick={exportJournal}>Export CSV</button></div>
    <div class="daybook-summary"><div><span>Transactions in filter</span><b>{filteredEntries.length}</b></div><div><span>Total debits</span><b>{money(totals.debit)}</b></div><div><span>Total credits</span><b>{money(totals.credit)}</b></div></div>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Voucher / Ref.</th><th>Party / Narration</th><th>Transaction type</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>{#each filteredEntries as e (e.id)}<tr><td>{fmtDate(e.date)}</td><td><b>{e.entryNo}</b><small>{e.reference}</small></td><td>{e.description}</td><td>{e.source}</td><td class="num">{money(e.debitTotal)}</td><td class="num">{money(e.creditTotal)}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No transactions in this date range.</td></tr>{/each}</tbody><tfoot><tr><td colspan="4">Filtered totals</td><td class="num">{money(totals.debit)}</td><td class="num">{money(totals.credit)}</td></tr></tfoot></table></div>
    <p class="hint">The Day Book is compiled from existing operational records and posted journal vouchers. It does not create or duplicate transactions.</p>
  </section>
{:else if tab==='outstanding'}
  <section class="panel"><div class="panel-title"><div><h2>Outstanding Summary</h2><p>Accounting balances as of {toDate?fmtDate(toDate):'latest available date'}.</p></div></div>
    <div class="outstanding-grid"><article class="outstanding-card receivable"><span>You'll Get</span><strong>{money(customerReceivables)}</strong><small>Customer receivables</small></article><article class="outstanding-card payable"><span>You'll Give</span><strong>{money(supplierPayables)}</strong><small>Supplier payables</small></article><article class="outstanding-card credit"><span>Customer credits / advances</span><strong>{money(customerCredits)}</strong><small>Liability to customers</small></article></div>
    <div class="outstanding-note"><b>Important:</b> These are control-account balances compiled from the accounting journal, not a party-wise ageing report. Use Customer Ledger and Supplier Ledger for invoice-level balances, due dates and party statements. Unapplied receipts, advances and legacy opening balances must be reconciled before treating these totals as final.</div>
  </section>
{:else if tab==='journal'}
  <section class="panel"><div class="panel-title"><div><h2>General Journal</h2><p>System-generated from operating records plus manually posted vouchers.</p></div><button class="secondary" onclick={exportJournal}>Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Entry / Reference</th><th>Narration</th><th>Source</th><th class="num">Debits</th><th class="num">Credits</th></tr></thead><tbody>{#each filteredEntries as e (e.id)}<tr class="journal-header"><td>{fmtDate(e.date)}</td><td><b>{e.entryNo}</b><small>{e.reference}</small></td><td>{e.description}</td><td>{e.source}</td><td class="num">{money(e.debitTotal)}</td><td class="num">{money(e.creditTotal)}</td></tr>{#each e.lines as l,i}<tr class="journal-line"><td></td><td colspan="2">{l.accountCode} · {l.accountName}{#if l.memo}<small>{l.memo}</small>{/if}</td><td></td><td class="num">{l.debit?money(l.debit):'—'}</td><td class="num">{l.credit?money(l.credit):'—'}</td></tr>{/each}{:else}<tr><td colspan="6" class="empty-cell">No journal entries for this filter.</td></tr>{/each}</tbody><tfoot><tr><td colspan="4">Total</td><td class="num">{money(totals.debit)}</td><td class="num">{money(totals.credit)}</td></tr></tfoot></table></div></section>
{:else if tab==='cashbank'}
  <section class="panel"><div class="panel-title"><div><h2>Cash & Bank Book</h2><p>Cash in hand, UPI settlements, bank transfers and card clearing.</p></div><button class="secondary" onclick={exportCashBank}>Export CSV</button></div><div class="source-grid bank-summaries">{#each ['1000','1010','1020','1030'] as code}<div><span>{accountByCode.get(code)?.name}</span><b>{money(amountFor(accountTotals,code,'debit')-amountFor(accountTotals,code,'credit'))}</b></div>{/each}</div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Entry / Reference</th><th>Account</th><th>Narration</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Running balance</th></tr></thead><tbody>{#each cashBankRows as r}<tr><td>{fmtDate(r.entry.date)}</td><td><b>{r.entry.entryNo}</b><small>{r.entry.reference}</small></td><td>{r.line.accountName}</td><td>{r.entry.description}</td><td class="num">{r.line.debit?money(r.line.debit):'—'}</td><td class="num">{r.line.credit?money(r.line.credit):'—'}</td><td class="num">{money(r.balance)}</td></tr>{:else}<tr><td colspan="7" class="empty-cell">No cash or bank movements in this period.</td></tr>{/each}</tbody></table></div><p class="hint">Account balances are transaction-derived. Enter verified opening balances through a balanced manual journal before using the book for bank reconciliation.</p></section>
{:else if cashSection(tab)&&canManageCashShifts&&!shiftLoaded}
  <section class="panel" role="status">{#if shiftLoading}Loading cashier shift records…{:else}<p>{shiftError||'Cashier shift history is not available.'}</p><button class="secondary" onclick={()=>void loadShiftHistory()}>Retry cashier shift records</button>{/if}</section>
{:else if tab==='cashcontrol'}
  {#if scopeDiagnostics.unknownShifts||scopeDiagnostics.unknownExpenses}<p class="hint shift-warning">Scope exceptions: {scopeDiagnostics.unknownShifts} drawer record(s) and {scopeDiagnostics.unknownExpenses} expense record(s) excluded from Store totals; not reassigned.</p>{/if}
  <section class="panel">
    <div class="panel-title"><div><h2>Company Cash Ledger Comparison</h2><p>All-channel Cash in Hand entries for one business date; a comparison worksheet, not proof of a Store drawer balance.</p></div><button class="secondary" onclick={exportCashControl}>Export worksheet CSV</button></div>
    <div class="cash-control-inputs">
      <label>Business date<input type="date" bind:value={cashControlDate}/></label>
      <label>Opening cash float (₹)<input type="number" min="0" step="0.01" bind:value={cashOpeningFloat} placeholder="Enter verified opening float"/></label>
      <label>Physical closing cash (₹)<input type="number" min="0" step="0.01" bind:value={cashCountedClosing} placeholder="Enter counted drawer cash"/></label>
      <label>Reconciliation note<input bind:value={cashCountNote} placeholder="Optional shortage / overage explanation"/></label>
    </div>
    <div class="cash-control-summary">
      <div><span>Opening float</span><b>{money(cashControlOpening)}</b></div>
      <div><span>Cash inflows recorded</span><b>{money(cashControlIn)}</b></div>
      <div><span>Cash outflows recorded</span><b>{money(cashControlOut)}</b></div>
      <div><span>Company ledger comparison</span><b>{money(cashControlExpected)}</b></div>
      <div><span>Physical closing cash</span><b>{cashCountedClosing.trim()===''?'Not entered':money(num(cashCountedClosing))}</b></div>
      <div><span>Ledger comparison variance</span><b class:variance-positive={cashControlVariance!==null&&cashControlVariance>0.009} class:variance-negative={cashControlVariance!==null&&cashControlVariance< -0.009}>{cashControlVariance===null?'Awaiting count':money(cashControlVariance)}</b></div>
    </div>
    {#if cashOpeningFloat.trim()===''}<p class="hint">Enter the verified opening drawer float. The opening amount is not inferred from the cumulative Cash in Hand balance.</p>{/if}
    {#if cashCountedClosing.trim()!==''&&!cashCountedValid}<div class="cash-variance-message cash-alert">Enter a valid non-negative closing cash amount.</div>{:else if cashControlVariance!==null}<div class:cash-clear={Math.abs(cashControlVariance)<0.01} class:cash-alert={Math.abs(cashControlVariance)>=0.01} class="cash-variance-message">{Math.abs(cashControlVariance)<0.01?'The entered physical count matches the expected closing cash.':'A cash difference of '+money(Math.abs(cashControlVariance))+' requires review. Positive means overage; negative means shortage.'}</div>{/if}
    {#if canManageCashShifts}
      <section class="panel manager-cash-controls">
        <div class="panel-title"><div><h2>Manager drawer controls</h2><p>Emergency physical cash count only. UPI/card checks and final Finance reconciliation remain outstanding. Only the current pending count can be corrected; original tender evidence is retained.</p></div></div>
        {#each cashierShifts.filter(managerActionAllowed) as managedShift (managedShift.id)}
          <div class="manager-cash-row">
            <div><b>{managedShift.cashierName||'Cashier'} · {managedShift.status.replaceAll('_',' ')}</b><small>Shift {managedShift.id} · Opened {managedShift.openedAt?.toDate?managedShift.openedAt.toDate().toLocaleString('en-IN'):managedShift.openedAtClient||'—'}</small></div>
            <button class="secondary" onclick={()=>{managerShiftId=managerShiftId===managedShift.id?'':managedShift.id;managerCashAmount=managedShift.status==='pending_review'?String(managedShift.closingCash??''):'';managerReason='';}} disabled={saving||!!pendingManager||managerRecoveryBlocked}>{managerShiftId===managedShift.id?'Cancel':'Manager action'}</button>
            {#if managerShiftId===managedShift.id}
              <div class="manager-cash-form">
                <label>Physical cash count (₹)<input type="number" min="0" step="0.01" bind:value={managerCashAmount} placeholder="Count the actual drawer cash" /></label>
                <label>Mandatory reason<textarea bind:value={managerReason} rows="2" maxlength="500" placeholder="Explain why the manager is intervening or correcting the count" /></label>
                {#if managedShift.status==='open'}<button class="primary" onclick={()=>managerEmergencyClose(managedShift)} disabled={saving||!!pendingManager||managerRecoveryBlocked}>{saving?'Saving…':'Emergency close & submit for review'}</button>
                {:else}<button class="primary" onclick={()=>managerCorrectPendingCount(managedShift)} disabled={saving||!!pendingManager||managerRecoveryBlocked}>{saving?'Saving…':'Save audited cash-count correction'}</button>{/if}
              </div>
            {/if}
          </div>
        {:else}<p class="empty">No eligible foreign open drawer or latest pending cash count. Use normal close for your own drawer.</p>{/each}
      </section>
    {/if}
    <section class="panel shift-review-panel">
      <div class="panel-title"><div><h2>Store cashier shift history & manager review</h2><p>Store shifts only. Timestamped company Cash in Hand entries are a separate all-channel comparison; use the saved checks for original drawer evidence. Exhibition settlement belongs to Exhibition Manager.</p></div><div class="shift-review-actions"><span>{cashierShifts.filter(s=>s.status==='pending_review').length} awaiting review · {shiftAuditSummary.automaticBalanced} automatically balanced</span>{#if managerControl?.status==='closed'&&managerControl.activeShiftId===null&&cashierShifts.find(s=>s.status!=='open')?.status==='reviewed'}<button class="secondary" onclick={initializeCashHandoverBaseline} disabled={saving}>Initialize handover baseline</button>{/if}</div></div>
      {#each cashierShifts.filter(s=>s.status!=='open') as shift (shift.id)}
          {@const calc=calculateShiftCash(shift)}
          {@const checked=savedSummary(shift)}
          <div class="shift-review-row">
            <div class="shift-review-main"><b>{shift.cashierName||'Cashier'}</b><small>{shift.openedAt?.toDate?shift.openedAt.toDate().toLocaleString('en-IN'):shift.openedAtClient||'—'} → {shift.closedAt?.toDate?shift.closedAt.toDate().toLocaleString('en-IN'):shift.closedAtClient||'—'}</small><small>Opening {typeof shift.openingCash==='number'&&Number.isFinite(shift.openingCash)&&shift.openingCash>=0?money(shift.openingCash):'Unavailable'} · Counted {typeof shift.closingCash==='number'&&Number.isFinite(shift.closingCash)&&shift.closingCash>=0?money(shift.closingCash):'Unavailable'}</small>{#if shift.closingNote}<small>Note: {shift.closingNote}</small>{/if}{#if shift.closingNote?.startsWith('MANAGER EMERGENCY CLOSE:')}<small>Emergency physical count only · electronic UPI/card verification required separately.</small>{/if}{#if shift.managerCorrectionReason}<small class="manager-correction-note">Manager correction: {money(num(shift.managerCorrectionOldCash))} → {money(num(shift.managerCorrectionNewCash))} · {shift.managerCorrectionReason}</small>{/if}</div>
            <div class="shift-review-result">{#if shift.status==='reviewed'}<b class:variance-positive={num(shift.variance)>0.009} class:variance-negative={num(shift.variance)<-0.009}>{typeof shift.variance==='number'&&Number.isFinite(shift.variance)?money(shift.variance):'Unavailable'}</b><small>Recorded review variance (ledger)</small>{:else}<b>{!hasLedgerComparison(shift,calc)||calc.variance===null?'Unavailable':money(calc.variance)}</b><small>Company ledger comparison variance</small>{/if}</div>
            {#if shift.status==='pending_review'}<button class="secondary" onclick={()=>reviewCashierShift(shift)} disabled={saving||!!pendingManager||managerRecoveryBlocked||!hasLedgerComparison(shift,calc)}>Review & save</button>{:else}<span class="shift-reviewed-tag">{counterReviewStatusLabel(shift.id,shift)}</span>{/if}
          </div>
          {#if isAutomaticallyClosed(shift.id,shift)}<p class="hint">Automatically balanced from the original Store counter checks; not human Finance review or bank settlement. The separate Books cash ledger remains shown above for comparison.</p>{:else if shift.status==='auto_closed'}<p class="hint shift-warning">Automatic-close evidence unavailable. Investigate this record; no reviewed amount is inferred.</p>{/if}
          {#if counterReviewReasonLabels(shift).length}<p class="hint shift-warning">Review required: {counterReviewReasonLabels(shift).join(' · ')}.</p>{/if}
          {#if isAutomaticallyClosed(shift.id,shift)&&(calc.unmatched>0||calc.variance===null||Math.abs(calc.variance)>=0.01)}<p class="hint shift-warning">Separate Books ledger has a difference or incomplete evidence. Investigate without changing the original automatic counter check.</p>{/if}
          {#if checked}
            <div class="saved-counter-checks"><b>Cashier-submitted Store counter check · {checked.date}</b><div><span>Expected cash <strong>{money(checked.expectedCashPaise/100)}</strong></span><span>Cashier counted <strong>{money(checked.observedCashPaise/100)}</strong></span><span>UPI recorded / checked <strong>{money(checked.shift.upi/100)} / {money(checked.observedUpiPaise/100)}</strong></span><span>Card recorded / checked <strong>{money(checked.shift.card/100)} / {money(checked.observedCardPaise/100)}</strong></span><span>Linked petty cash <strong>{money(checked.pettyCashPaise/100)}</strong></span></div><small>Recorded collections, not bank settlements. Cashier submitted checks are immutable, separate from the all-source Books cash ledger reconciliation above. {checked.otherCashMovements} other cash movements and {checked.unresolvedPayments} unclear payment records flagged.</small></div>
          {/if}
          {#if shift.status==='pending_review'&&!checked}<p class="hint shift-warning">No cashier-submitted UPI/card evidence. Manually verify actual recorded electronic collections and differences before final Finance review. This is not bank settlement confirmation.</p>{/if}
          {#if shift.status==='pending_review'&&calc.unmatched>0}<p class="hint shift-warning">Review blocked: {calc.unmatched} cash movement(s) on the shift date have no usable timestamp. They are excluded from the calculation. Correct or investigate the source records before finalizing.</p>{/if}
      {:else}<p class="empty">No closed cashier shifts have been recorded yet.</p>{/each}
    </section>
    <div class="table-wrap"><table><thead><tr><th>Entry</th><th>Reference</th><th>Source</th><th>Narration</th><th class="num">Cash in</th><th class="num">Cash out</th></tr></thead><tbody>{#each cashControlRows as row (row.entry.id+'-'+row.line.accountCode)}<tr><td><b>{row.entry.entryNo}</b><small>{fmtDate(row.entry.date)}</small></td><td>{row.entry.reference||'—'}</td><td>{row.entry.source}</td><td>{row.entry.description}</td><td class="num">{row.line.debit?money(row.line.debit):'—'}</td><td class="num">{row.line.credit?money(row.line.credit):'—'}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No cash-account movements were compiled for this date.</td></tr>{/each}</tbody></table></div>
    <p class="hint"><b>Control rules:</b> Shift opening, physical closing count, cashier attribution and manager review are persisted in Firestore. Only one shared store drawer can be open at a time. The company ledger comparison uses all-channel timestamped Cash in Hand journal lines between opening and closing times. It is not independent drawer tender evidence. Cash movements without usable timestamps are excluded and shown as exceptions; investigate before accepting a variance. This is not a bank or Paytm settlement reconciliation.</p>
  </section>
{:else if tab==='shiftaudit'}
  {#if scopeDiagnostics.unknownShifts||scopeDiagnostics.unknownExpenses}<p class="hint shift-warning">Scope exceptions: {scopeDiagnostics.unknownShifts} drawer record(s) and {scopeDiagnostics.unknownExpenses} expense record(s) excluded from Store totals; not reassigned.</p>{/if}
  <section class="panel">
    <div class="panel-title"><div><h2>Store Cashier Shift Audit</h2><p>Store and legacy shared drawer records only. Company cash ledger comparison is separate from saved counter evidence.</p></div><span>{shiftAuditRows.reduce((n,r)=>n+r.flags.length,0)} shift flags</span></div>
    <div class="recon-summary shift-audit-summary">
      <div><b>{shiftAuditSummary.awaitingShiftReview}</b><span>Shifts awaiting reconciliation</span></div>
      <div><b>{shiftAuditSummary.reviewedVariance}</b><span>Reviewed shifts with variance</span></div><div><b>{shiftAuditSummary.automaticBalanced}</b><span>Automatically balanced at close</span></div>
      <div><b>{shiftAuditSummary.awaitingReceipt}</b><span>Expenses missing receipt</span></div>
      <div><b>{shiftAuditSummary.pendingExpenseReview}</b><span>Expenses pending review</span></div>
      <div><b>{shiftAuditSummary.rejectedExpenses}</b><span>Rejected expenses</span></div>
      <div><b>{shiftAuditSummary.unlinkedExpenses}</b><span>Expenses with missing shift link</span></div>
    </div>
    {#if shiftAuditSummary.unlinkedExpenses>0}<div class="cash-variance-message cash-alert">Some petty-cash expense records do not link to a currently loaded cashier shift. Investigate their source records; this view does not reassign them.</div>{/if}
    {#each shiftAuditRows as row (row.shift.id)}
      <article class="shift-audit-card">
        <div class="shift-audit-head"><div><b>{row.shift.cashierName||'Cashier'}</b><small>{row.shift.openedAt?.toDate?row.shift.openedAt.toDate().toLocaleString('en-IN'):row.shift.openedAtClient||'—'} → {row.shift.closedAt?.toDate?row.shift.closedAt.toDate().toLocaleString('en-IN'):row.shift.closedAtClient||'—'}</small></div><span class:reviewed={row.shift.status==='reviewed'} class:pending={row.shift.status==='pending_review'}>{counterReviewStatusLabel(row.shift.id,row.shift).toUpperCase()}</span></div>
        <div class="shift-audit-metrics"><div><small>Opening float</small><b>{typeof row.shift.openingCash==='number'&&Number.isFinite(row.shift.openingCash)&&row.shift.openingCash>=0?money(row.shift.openingCash):'Unavailable'}</b></div><div><small>Physical count</small><b>{typeof row.shift.closingCash==='number'&&Number.isFinite(row.shift.closingCash)&&row.shift.closingCash>=0?money(row.shift.closingCash):'Unavailable'}</b></div><div><small>Review / company ledger variance</small><b class:variance-positive={row.variance!==null&&row.variance>0.009} class:variance-negative={row.variance!==null&&row.variance< -0.009}>{row.variance===null?'Not calculated':money(row.variance)}</b></div><div><small>Linked expense records</small><b>{money(row.expenseTotal)} · {row.expenses.length} entries</b></div></div>
        <div class="shift-audit-expenses"><span>{row.awaiting} missing receipt</span><span>{row.pending} pending review</span><span>{row.rejected} rejected</span></div>
        {#if row.flags.length}<div class="shift-audit-flags">{#each row.flags as flag}<span>{flag}</span>{/each}</div>{:else}<p class="shift-audit-clear">No outstanding shift or petty-cash exceptions detected in the loaded records.</p>{/if}
      </article>
    {:else}<p class="empty">No closed cashier shifts are available for audit.</p>{/each}
    {#if shiftAuditExpenses.length>0}
      <div class="panel-title shift-audit-subtitle"><div><h2>Petty cash expense register</h2><p>Supporting-document and manager-review status for expenses recorded against cashier shifts.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Expense</th><th>Shift</th><th>Category / purpose</th><th class="num">Amount</th><th>Receipt / review status</th></tr></thead><tbody>
        {#each shiftAuditExpenses as expense (expense.id)}<tr><td><b>{String(expense.data.expenseNo??expense.id)}</b><small>{String(expense.data.expenseDate??'')}</small></td><td>{String(expense.data.cashierShiftId??'Missing link')}</td><td>{String(expense.data.category??'—')}<small>{String(expense.data.description??'')}</small></td><td class="num">{money(num(expense.data.totalAmount??expense.data.amountEntered))}</td><td>{String(expense.data.reviewStatus??'legacy_unreviewed').replaceAll('_',' ')}<small>{Array.isArray(expense.data.attachments)?expense.data.attachments.length:0} attachment(s)</small></td></tr>{/each}
      </tbody></table></div>
    {/if}
    <p class="hint">Audit limitations: the report only classifies records loaded by the existing Books module. It does not verify that a receipt image is genuine, prove a cash expense was legitimate, reverse rejected expenses, or establish bank / Paytm settlement. An expense marked approved means its supporting document passed the app's review workflow.</p>
  </section>
{:else if tab==='cashdaily'}
  {#if canManageCashShifts&&dailyClosingData&&dailyClosingData.viewerUid===auth?.currentUser?.uid}
    {#key dailyClosingData.viewerUid}
      <DailyClosingDashboard data={dailyClosingData} readSummary={readDashboardSummary} refreshBooks={load}/>
    {/key}
  {/if}
  <section class="panel daily-cash-report">
    <div class="panel-title daily-report-controls"><div><h2>Daily Cashier & Drawer Report</h2><p>Store shifts only · recorded drawer counts and separate company Cash in Hand comparison for the selected local business date.</p></div><div class="daily-report-actions"><label>Business date<input type="date" bind:value={dailyCashReportDate}/></label><button class="primary" onclick={printDailyCashReport} disabled={dailyCashReportRows.length===0}>Print / Save PDF</button></div></div>
    <div class="daily-report-brand"><b>WELLWITH STORE · MANGALURU</b><span>Daily Cashier & Drawer Report · {dailyCashReportDate}</span></div>
    <div class="daily-report-metrics">
      <div><span>Recorded opening floats</span><b>{dailyOpeningComplete?money(dailyCashReportTotals.opening):'Unavailable'}</b></div>
      <div><span>Company ledger cash in</span><b>{dailyComparisonComplete?money(dailyCashReportTotals.cashIn):'Unavailable'}</b></div>
      <div><span>Company ledger cash out</span><b>{dailyComparisonComplete?money(dailyCashReportTotals.cashOut):'Unavailable'}</b></div>
      <div><span>Company ledger comparison</span><b>{dailyComparisonComplete?money(dailyCashReportTotals.expected):'Unavailable'}</b></div>
      <div><span>Recorded physical counts</span><b>{dailyPhysicalComplete?money(dailyCashReportTotals.physical):'Unavailable'}</b></div>
      <div><span>Review / ledger variance</span><b class:variance-positive={dailyVarianceComplete&&dailyCashReportTotals.variance>0.009} class:variance-negative={dailyVarianceComplete&&dailyCashReportTotals.variance< -0.009}>{dailyVarianceComplete?money(dailyCashReportTotals.variance):'Unavailable'}</b></div>
    </div>
    <div class="daily-report-status"><span>{dailyCashReportRows.length} shift(s)</span><span>{dailyCashReportTotals.reviewed} reviewed by staff</span><span>{dailyCashReportTotals.automatic} automatically balanced</span><span>{dailyCashReportTotals.pending} pending reconciliation</span><span>{dailyCashReportTotals.missingReceipts} missing receipt(s)</span><span>{dailyCashReportTotals.pendingExpenses} expense(s) pending review</span><span>{dailyCashReportTotals.rejectedExpenses} rejected expense(s)</span></div>
    {#if dailyCashReportRows.length}
      <div class="table-wrap"><table class="daily-report-table"><thead><tr><th>Cashier / Shift</th><th>Status</th><th class="num">Opening</th><th class="num">Company cash in</th><th class="num">Company cash out</th><th class="num">Ledger comparison</th><th class="num">Physical count</th><th class="num">Review / ledger variance</th><th class="num">Linked expenses*</th><th>Exceptions</th></tr></thead><tbody>
        {#each dailyCashReportRows as row (row.shift.id)}
          <tr><td><b>{row.shift.cashierName||'Cashier'}</b><small>{row.shift.id}</small><small>{row.shift.openedAt?.toDate?row.shift.openedAt.toDate().toLocaleTimeString('en-IN'):row.shift.openedAtClient||'—'} – {row.shift.closedAt?.toDate?row.shift.closedAt.toDate().toLocaleTimeString('en-IN'):row.shift.closedAtClient||'Open'}</small></td><td>{counterReviewStatusLabel(row.shift.id,row.shift)}</td><td class="num">{typeof row.shift.openingCash==='number'&&Number.isFinite(row.shift.openingCash)&&row.shift.openingCash>=0?money(row.shift.openingCash):'—'}</td><td class="num">{hasLedgerComparison(row.shift,row.calc)?money(row.calc.cashIn):'—'}</td><td class="num">{hasLedgerComparison(row.shift,row.calc)?money(row.calc.cashOut):'—'}</td><td class="num">{hasLedgerComparison(row.shift,row.calc)?money(row.calc.expectedCash):'—'}</td><td class="num">{row.physical===null?'—':money(row.physical)}</td><td class="num">{row.variance===null?'—':money(row.variance)}</td><td class="num">{money(row.pettyCash)}</td><td>{row.calc.unmatched?`${row.calc.unmatched} unmatched cash entry(s); `:''}{row.expenses.filter(expense=>['awaiting_document','legacy_unreviewed'].includes(String(expense.data.reviewStatus??'legacy_unreviewed'))).length} missing receipt(s); {row.expenses.filter(expense=>expense.data.reviewStatus==='pending_review').length} pending; {row.expenses.filter(expense=>expense.data.reviewStatus==='rejected').length} rejected</td></tr>
        {/each}
      </tbody></table></div>
      <div class="daily-report-expense-note"><b>Linked expense records: {money(dailyCashReportTotals.pettyCash)}</b><span>*Recorded linked expense totals, not proof of paid cash. Paid petty is shown in saved counter checks. Do not subtract these expense records again from cash ledger comparisons.</span></div>
      <div class="daily-report-signatures"><span>Prepared by: ____________________</span><span>Cashier: ____________________</span><span>Manager / Accounts: ____________________</span></div>
    {:else}<p class="empty">No cashier shifts were found for {dailyCashReportDate}. Choose another business date.</p>{/if}
    <p class="hint">Report scope: Store shifts whose closing date (or opening date if still open) matches the selected local date. Opening and physical counts are session records, not a single daily cash balance. Company Cash in Hand comparison includes all channels in each time window; it is not an independently attributed drawer amount. Unmatched or missing evidence is marked unavailable. This report is operational, not a bank or Paytm settlement statement. It uses the currently loaded Books records and does not modify data.</p>
  </section>
{:else if tab==='trial'}
  <section class="panel"><div class="panel-title"><div><h2>Trial Balance</h2><p>Closing balances as at {toDate?fmtDate(toDate):'latest available date'}; includes all earlier entries.</p></div><button class="secondary" onclick={exportTrial}>Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>Code</th><th>Account name</th><th>Type</th><th class="num">Debit balance</th><th class="num">Credit balance</th></tr></thead><tbody>{#each asOfAccountTotals.filter(a=>a.debitBalance>0.001||a.creditBalance>0.001) as a}<tr><td>{a.code}</td><td>{a.name}</td><td>{a.type}</td><td class="num">{a.debitBalance?money(a.debitBalance):'—'}</td><td class="num">{a.creditBalance?money(a.creditBalance):'—'}</td></tr>{/each}</tbody><tfoot><tr><td colspan="3">Total</td><td class="num">{money(tbDebit)}</td><td class="num">{money(tbCredit)}</td></tr></tfoot></table></div><p class="hint">The trial balance is cumulative through the selected To date. It is balanced when total debit balances equal total credit balances.</p></section>
{:else if tab==='pl'}
  <section class="panel report"><div class="report-title"><p class="eyebrow">WELLWITH OS</p><h2>Profit & Loss Statement</h2><p>{fromDate?fmtDate(fromDate):'All dates'} to {toDate?fmtDate(toDate):'Latest available'}</p></div><div class="report-row"><span>Sales revenue</span><b>{money(revenue)}</b></div><div class="report-row sub"><span>Less: sales returns and credit notes</span><b>({money(salesReturns)})</b></div><div class="report-row total"><span>Net revenue</span><b>{money(netRevenue)}</b></div><div class="report-row"><span>Cost of goods sold</span><b>{money(cogs)}</b></div><div class="report-row total"><span>Gross profit</span><b>{money(grossProfit)}</b></div><h3>Operating expenses</h3>{#each accountTotals.filter(a=>a.type==='Expense'&&a.code!=='5000'&&a.debitBalance>0.001) as a}<div class="report-row sub"><span>{a.name}</span><b>{money(a.debitBalance)}</b></div>{/each}<div class="report-row total"><span>Total operating expenses</span><b>{money(operatingExpenses)}</b></div><div class="report-row grand"><span>Net profit / (loss)</span><b>{money(netProfit)}</b></div></section>
{:else if tab==='balance'}
  <section class="panel report"><div class="report-title"><p class="eyebrow">WELLWITH OS</p><h2>Balance Sheet</h2><p>As at {toDate?fmtDate(toDate):'latest available date'} · cumulative balances from all earlier transactions</p></div><div class="bs-grid"><div><h3>Assets</h3>{#each asOfAccountTotals.filter(a=>a.type==='Asset'&&a.debitBalance>0.001) as a}<div class="report-row sub"><span>{a.name}</span><b>{money(a.debitBalance)}</b></div>{/each}{#if amountFor(asOfAccountTotals,'2000','debit')>0}<div class="report-row sub"><span>Supplier advances (debit payable)</span><b>{money(amountFor(asOfAccountTotals,'2000','debit'))}</b></div>{/if}<div class="report-row total"><span>Total assets</span><b>{money(assets)}</b></div></div><div><h3>Liabilities & Equity</h3>{#each asOfAccountTotals.filter(a=>a.type==='Liability'&&a.creditBalance>0.001) as a}<div class="report-row sub"><span>{a.name}</span><b>{money(a.creditBalance)}</b></div>{/each}<h3>Equity</h3>{#each asOfAccountTotals.filter(a=>a.type==='Equity'&&Math.abs(a.net)>0.001) as a}<div class="report-row sub"><span>{a.name}</span><b>{money(a.creditBalance-a.debitBalance)}</b></div>{/each}<div class="report-row sub"><span>Accumulated profit / (loss)</span><b>{money(asOfProfit)}</b></div><div class="report-row total"><span>Total liabilities & equity</span><b>{money(liabilities+capitalAndRetained)}</b></div></div></div><div class="report-row grand"><span>Balance sheet difference</span><b>{money(balanceDifference)}</b></div><p class="hint">This is an operational, transaction-derived balance sheet. Opening balances and historical assets/liabilities must be posted before relying on it as a statutory balance sheet. GST/ITC classifications and inventory valuation require review before statutory reporting.</p></section>
{:else if tab==='ledger'}
  <section class="panel"><div class="panel-title"><div><h2>General Ledger</h2><p>Account-wise debit, credit and running balance.</p></div><button class="secondary" onclick={exportLedger}>Export account CSV</button></div><label class="account-select">Account<select bind:value={selectedAccount}>{#each accounts as a}<option value={a.code}>{a.code} · {a.name}</option>{/each}</select></label><div class="table-wrap"><table><thead><tr><th>Date</th><th>Entry / Reference</th><th>Description</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Running balance</th></tr></thead><tbody>{#each selectedAccountEntries as item,i}<tr><td>{fmtDate(item.entry.date)}</td><td><b>{item.entry.entryNo}</b><small>{item.entry.reference}</small></td><td>{item.entry.description}</td><td class="num">{item.line.debit?money(item.line.debit):'—'}</td><td class="num">{item.line.credit?money(item.line.credit):'—'}</td><td class="num">{money(item.balance)}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No movements for this account.</td></tr>{/each}</tbody></table></div></section>
{:else if tab==='accounts'}
  <section class="panel"><div class="panel-title"><div><h2>Chart of Accounts</h2><p>Standard starter chart. Account codes are used by the journal and reports.</p></div></div><div class="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Normal balance</th><th>Description</th></tr></thead><tbody>{#each accounts as a}<tr><td><b>{a.code}</b></td><td>{a.name}</td><td>{a.type}</td><td>{a.normal}</td><td>{a.description}</td></tr>{/each}</tbody></table></div><p class="hint">The starter chart is fixed in V1. Opening balances can be recorded through balanced manual journals. A configurable account master and account groups are planned for a later release.</p></section>
{/if}
{/if}

{#if showJournalForm}
<div class="modal-backdrop" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget&&!pendingJournal&&!saving)showJournalForm=false;}}>
  <dialog class="journal-modal" open aria-label="Create manual journal">
    <div class="panel-title"><div><p class="eyebrow">MANUAL VOUCHER</p><h2>New Journal Entry</h2><p>Enter at least two lines. Total debits must equal total credits.</p></div><button class="text-button" disabled={!!pendingJournal||saving} onclick={()=>showJournalForm=false}>Close</button></div>
    {#if pendingJournal}<p>Journal awaiting confirmation. Retry the exact saved request, including after reloading this tab.</p><button class="primary" onclick={submitPendingJournal} disabled={saving}>{saving?'Posting…':'Retry same journal'}</button>{:else}
    {#if error}<div class="message error">{error}</div>{/if}
    <div class="journal-meta"><label>Date<input type="date" bind:value={journalDate}/></label><label>Reference<input bind:value={journalReference} placeholder="Optional ref / voucher no."/></label><label class="wide">Narration *<input bind:value={journalDescription} placeholder="Reason for this journal entry"/></label></div>
    <div class="manual-lines"><div class="manual-head"><span>Account</span><span>Debit (₹)</span><span>Credit (₹)</span><span>Memo</span><span></span></div>{#each draftLines as line,i}<div class="manual-row"><select bind:value={line.accountCode}>{#each accounts.filter(a=>a.code!=='1040') as a}<option value={a.code}>{a.code} · {a.name}</option>{/each}</select><input type="number" min="0" step="0.01" bind:value={line.debit} placeholder="0.00"/><input type="number" min="0" step="0.01" bind:value={line.credit} placeholder="0.00"/><input bind:value={line.memo} placeholder="Optional"/><button class="remove" onclick={()=>removeJournalLine(i)} disabled={draftLines.length<=2}>×</button></div>{/each}</div>
    <button class="text-button" onclick={addJournalLine}>＋ Add line</button>
    <div class="manual-totals"><span>Debits <b>{money(manualDebit)}</b></span><span>Credits <b>{money(manualCredit)}</b></span><strong class:balanced={Math.abs(manualDebit-manualCredit)<0.01} class:unbalanced={Math.abs(manualDebit-manualCredit)>=0.01}>{Math.abs(manualDebit-manualCredit)<0.01?'Balanced':'Difference '+money(Math.abs(manualDebit-manualCredit))}</strong></div>
    <div class="modal-actions"><button class="secondary" onclick={()=>showJournalForm=false}>Cancel</button><button class="primary" onclick={saveJournal} disabled={saving||Math.abs(manualDebit-manualCredit)>=0.01||manualDebit<=0}>{saving?'Posting…':'Post journal'}</button></div>
    {/if}
  </dialog>
</div>
{/if}
</div>
