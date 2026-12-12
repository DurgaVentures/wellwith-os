<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, where, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type EmployeeStatus = 'active' | 'inactive';
  type AttendanceStatus = 'Present' | 'Half day' | 'Paid leave' | 'Unpaid leave' | 'Absent' | 'Weekly off' | 'Holiday';
  type Employee = {
    id: string; recordType: 'employee'; employeeCode: string; name: string; mobile: string; email: string; linkedAuthUid: string; linkedAuthName: string; linkedAuthEmail: string;
    department: string; designation: string; employmentType: string; joiningDate: string; status: EmployeeStatus;
    basicSalary: number; hra: number; fixedAllowance: number; otherAllowance: number; lunchAllowanceMinutes: number; gpsRequired: boolean; createdAt?: unknown;
  };
  type Attendance = {
    id: string; recordType: 'attendance'; employeeId: string; employeeCode: string; employeeName: string;
    date: string; status: AttendanceStatus; checkIn: string; checkOut: string; remarks: string; source?: 'staffShift'; createdAt?: unknown;
  };
  type LunchSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; allowanceMinutes:number; lunchStartedAt?:any; lunchEndedAt?:any; status:'on_break'|'completed'; lastCorrectionId?:string } ;
  type PayrollRun = {
    id: string; recordType: 'payrollRun'; runNo: string; month: string; monthDays: number;
    employeeCount: number; totalGross: number; totalDeductions: number; totalNet: number;
    status: string; approvalStatus?: string; attendanceExceptionCount?: number; attendanceReviewNote?: string; attendanceReviewedBy?: string; approvedBy?: string; approvalNote?: string; approvedAt?: unknown; createdBy?: string; paidAmount: number; balanceDue: number; paymentStatus: string; testMode?: boolean; lastSalaryPaymentId?: string; createdAt?: unknown;
  };
  type PayrollEntry = {
    id: string; recordType: 'payrollEntry'; runId: string; runNo: string; month: string; employeeId: string;
    employeeCode: string; employeeName: string; designation: string; department: string; joiningDate: string;
    basicSalary: number; hra: number; fixedAllowance: number; otherAllowance: number; monthlyGross: number;
    monthDays: number; paidDays: number; payableGross: number; deductions: number; netPayable: number;
    paymentStatus: string; paidAmount: number; balanceDue: number; testMode?: boolean; lastPaymentId?: string; createdAt?: unknown;
  };
  type PayrollVoid = {
    id: string; recordType: 'payrollVoid'; runId: string; runNo: string; month: string; reason: string; status: 'voided';
    entryCount: number; totalGross: number; totalDeductions: number; totalNet: number; createdAt?: unknown;
  };
  type SalaryPayment = {
    id: string; recordType: 'salaryPayment'; payrollEntryId: string; runId: string; runNo: string; month: string;
    employeeId: string; employeeCode: string; employeeName: string; amount: number; paymentDate: string; testMode?: boolean;
    paymentMode: 'Bank transfer' | 'UPI' | 'Cash' | 'Cheque'; reference: string; notes: string; createdAt?: unknown;
  };
  type SalaryPaymentForm = { payrollEntryId: string; amount: string; paymentDate: string; paymentMode: 'Bank transfer' | 'UPI' | 'Cash' | 'Cheque'; reference: string; notes: string };
  type SalaryPaymentReversal = { id:string; recordType:'salaryPaymentReversal'; paymentId:string; payrollEntryId:string; runId:string; employeeName:string; amount:number; reason:string; reversedAt?:unknown; reversedBy:string };
  type StatementLine = { id:string; recordType:'salaryStatementLine'; batchId:string; transactionDate:string; reference:string; referenceNormalized:string; amount:number; description:string; reconciliationStatus:'matched'|'amount_mismatch'|'date_mismatch'|'duplicate_statement'|'duplicate_internal'|'unmatched'; matchedPaymentId:string; matchedEmployeeName:string; createdAt?:unknown };
  type StatementImport = { id:string; recordType:'salaryStatementImport'; fileName:string; rowCount:number; matchedCount:number; mismatchCount:number; duplicateCount:number; unmatchedCount:number; createdAt?:unknown };
  type ParsedStatementRow = { transactionDate:string; reference:string; referenceNormalized:string; amount:number; description:string; reconciliationStatus:StatementLine['reconciliationStatus']; matchedPaymentId:string; matchedEmployeeName:string };
  type EmployeeForm = {
    name: string; mobile: string; email: string; department: string; designation: string;
    employmentType: string; joiningDate: string; status: EmployeeStatus;
    basicSalary: string; hra: string; fixedAllowance: string; otherAllowance: string; lunchAllowanceMinutes: string; gpsRequired: boolean;
  };
  type AttendanceForm = { employeeId: string; date: string; status: AttendanceStatus; checkIn: string; checkOut: string; remarks: string };
  type PayrollPreview = { employee: Employee; attendanceCount: number; attendancePaidDays: number; paidDays: number; deductions: number; eligibleCalendarDays: number; missingAttendanceDays: number; periodStart: string; periodEnd: string };

  const attendanceStatuses: AttendanceStatus[] = ['Present', 'Half day', 'Paid leave', 'Unpaid leave', 'Absent', 'Weekly off', 'Holiday'];
  const departments = ['Store Operations', 'Sales', 'Inventory', 'Dispatch', 'Accounts', 'Marketing', 'Management', 'Other'];
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const monthNow = () => today().slice(0,7);
  const money = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  const num = (v:unknown) => Number(v ?? 0) || 0;
  const round = (n:number) => Math.round((Number(n)||0)*100)/100;
  const daysInMonth = (month:string) => { const [y,m]=month.split('-').map(Number); return y&&m ? new Date(y,m,0).getDate() : 30; };
  const fmtDate = (v:string) => { if(!v)return '—'; const [y,m,d]=v.split('-').map(Number); return new Date(y,m-1,d).toLocaleDateString('en-IN'); };
  const calendarDaysBetween = (start:string,end:string) => { if(!start||!end||start>end)return 0; const [sy,sm,sd]=start.split('-').map(Number); const [ey,em,ed]=end.split('-').map(Number); return Math.floor((Date.UTC(ey,em-1,ed)-Date.UTC(sy,sm-1,sd))/86400000)+1; };
  const timestamp = (v:unknown) => v && typeof (v as {toMillis?:()=>number}).toMillis === 'function' ? (v as {toMillis:()=>number}).toMillis() : 0;
  const emptyEmployee = ():EmployeeForm => ({name:'',mobile:'',email:'',department:'Store Operations',designation:'',employmentType:'Full-time',joiningDate:today(),status:'active',basicSalary:'',hra:'0',fixedAllowance:'0',otherAllowance:'0',lunchAllowanceMinutes:'60',gpsRequired:true});
  const emptyAttendance = ():AttendanceForm => ({employeeId:'',date:today(),status:'Present',checkIn:'09:00',checkOut:'18:00',remarks:''});
  const emptySalaryPayment = ():SalaryPaymentForm => ({payrollEntryId:'',amount:'',paymentDate:today(),paymentMode:'Bank transfer',reference:'',notes:''});

  let employees = $state<Employee[]>([]);
  type CrmTelecallerAccount = { uid:string; displayName:string; email:string; mobile:string; role:string };
  let crmTelecallerAccounts = $state<CrmTelecallerAccount[]>([]);
  let employeeLinkDrafts = $state<Record<string,string>>({});
  let savingEmployeeLink = $state('');
  let importingAuthUid = $state('');
  const unlinkedStaffAccounts = $derived(crmTelecallerAccounts.filter(a=>!employees.some(e=>e.linkedAuthUid===a.uid)));
  let attendance = $state<Attendance[]>([]);
  let rowsForAttendanceSignoff = $state<Record<string,any>[]>([]);
  let attendanceCorrectionCounts = $state<Record<string,number>>({});
  let lunchSessions = $state<LunchSession[]>([]);
  let geoLatitude = $state(''); let geoLongitude = $state(''); let geoRadius = $state('150'); let savingGeofence = $state(false);
  let locatingStore = $state(false); let geoLocationMessage = $state(''); let geoLocationAccuracy = $state<number|null>(null);
  let payrollRuns = $state<PayrollRun[]>([]);
  let payrollEntries = $state<PayrollEntry[]>([]);
  let payrollVoids = $state<PayrollVoid[]>([]);
  let salaryPayments = $state<SalaryPayment[]>([]);
  let salaryPaymentReversals = $state<SalaryPaymentReversal[]>([]);
  let statementLines = $state<StatementLine[]>([]);
  let statementImports = $state<StatementImport[]>([]);
  let statementDraft = $state<ParsedStatementRow[]>([]);
  let attendanceReviewAcknowledged = $state(false);
  let attendanceReviewNote = $state('');
  let statementFileName = $state('');
  let statementImportBusy = $state(false);
  let currentRole = $state('');
  let reversalTarget = $state<SalaryPayment|null>(null);
  let reversalReason = $state('');
  let loading = $state(true);
  let authorized = $state(false);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let activeTab = $state<'dashboard'|'employees'|'attendance'|'payroll'|'salaryPayments'|'reconciliation'|'payslips'>('dashboard');
  let employeeSearch = $state('');
  let showEmployeeForm = $state(false);
  let editingEmployeeId = $state('');
  let employeeForm = $state<EmployeeForm>(emptyEmployee());
  let attendanceForm = $state<AttendanceForm>(emptyAttendance());
  let salaryPaymentForm = $state<SalaryPaymentForm>(emptySalaryPayment());
  let selectedAttendanceId = $state('');
  let payrollMonth = $state(monthNow());
  let testPayrollMode = $state(true);
  let payrollPreview = $state<PayrollPreview[]>([]);
  let selectedRunId = $state('');
  let selectedPayslipId = $state('');
  let selectedPayslip = $derived(payrollEntries.find(p=>p.id===selectedPayslipId) ?? null);
  let searchPayslips = $state('');
  let salaryPaymentSearch = $state('');

  const activeEmployees = $derived(employees.filter(e=>e.status==='active'));
  let employeeStatusFilter = $state<'all'|'active'|'inactive'>('all');
  const filteredEmployees = $derived(employees.filter(e=>(employeeStatusFilter==='all'||e.status===employeeStatusFilter)&&(!employeeSearch.trim() || `${e.employeeCode} ${e.name} ${e.mobile} ${e.email} ${e.designation} ${e.department}`.toLowerCase().includes(employeeSearch.trim().toLowerCase()))));
  const employeeDirectoryStats = $derived({total:employees.length,active:employees.filter(e=>e.status==='active').length,inactive:employees.filter(e=>e.status==='inactive').length,linked:employees.filter(e=>!!e.linkedAuthUid).length});
  const todayAttendance = $derived(attendance.filter(a=>a.date===today()));
  const todayPresentCount = $derived(todayAttendance.filter(a=>a.status==='Present').length);
  const todayExceptionCount = $derived(todayAttendance.filter(a=>['Absent','Unpaid leave','Half day'].includes(a.status)).length);
  const todayAttendanceCoverage = $derived(activeEmployees.length?Math.min(100,Math.round(todayAttendance.length/activeEmployees.length*100)):0);
  const openLunchSessionsToday = $derived(lunchSessions.filter(s=>s.date===today()&&s.status==='on_break'));
  const recentTodayAttendance = $derived(todayAttendance.slice(0,6));
  const attendanceForMonth = $derived(attendance.filter(a=>a.date.slice(0,7)===payrollMonth).sort((a,b)=>a.date.localeCompare(b.date)));
  const lunchSessionsForMonth = $derived(lunchSessions.filter(s=>s.date.slice(0,7)===payrollMonth).sort((a,b)=>b.date.localeCompare(a.date)||a.employeeName.localeCompare(b.employeeName)));
  const lunchDate = (v:unknown):Date|null => v && typeof (v as {toDate?:()=>Date}).toDate==='function' ? (v as {toDate:()=>Date}).toDate() : null;
  const lunchDuration = (s:LunchSession) => { const start=lunchDate(s.lunchStartedAt); if(!start)return null; const end=lunchDate(s.lunchEndedAt)??(s.status==='on_break'?new Date():null); return end?Math.max(0,Math.floor((end.getTime()-start.getTime())/60000)):null; };
  const lunchClock = (v:unknown) => lunchDate(v)?.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})??'—';
  const lunchExceptionsForMonth = $derived(lunchSessionsForMonth.filter(session=>{const duration=lunchDuration(session);return session.status==='on_break'||(duration!==null&&duration>session.allowanceMinutes);}));
  const previewMonthDays = $derived(daysInMonth(payrollMonth));
  const previewTotalGross = $derived(round(payrollPreview.reduce((s,r)=>s+payableGross(r),0)));
  const previewTotalDeductions = $derived(round(payrollPreview.reduce((s,r)=>s+Math.max(0,num(r.deductions)),0)));
  const previewTotalNet = $derived(round(previewTotalGross-previewTotalDeductions));
  const filteredPayslips = $derived(payrollEntries.filter(p=>!searchPayslips.trim() || `${p.employeeCode} ${p.employeeName} ${p.runNo} ${p.month}`.toLowerCase().includes(searchPayslips.trim().toLowerCase())));
  const voidedRunIds = $derived(new Set(payrollVoids.map(v=>v.runId)));
  const activePayrollRuns = $derived(payrollRuns.filter(r=>!voidedRunIds.has(r.id)));
  const pendingPayrollApprovals = $derived(activePayrollRuns.filter(r=>r.status==='pending_review'||r.approvalStatus==='pending_review'));
  const pendingPayrollApprovalRunIds = $derived(new Set(pendingPayrollApprovals.map(r=>r.id)));
  const pendingPayrollApprovalValue = $derived(round(payrollEntries.filter(p=>pendingPayrollApprovalRunIds.has(p.runId)).reduce((sum,p)=>sum+num(p.netPayable),0)));
  const unpaidPayrollBalance = $derived(round(payrollEntries.filter(p=>!p.testMode&&!voidedRunIds.has(p.runId)).reduce((s,p)=>s+Math.max(0,num(p.balanceDue ?? (p.netPayable-num(p.paidAmount)))),0)));
  const totalSalaryDisbursed = $derived(round(salaryPayments.filter(p=>!p.testMode&&!voidedRunIds.has(p.runId)).reduce((sum,p)=>sum+(salaryPaymentReversals.some(r=>r.paymentId===p.id)?0:p.amount),0)));
  const outstandingPayrollEntries = $derived(payrollEntries.filter(p=>!p.testMode&&!voidedRunIds.has(p.runId)&&payrollRuns.some(r=>r.id===p.runId&&r.status==='processed_unpaid')&&num(p.balanceDue ?? (p.netPayable-num(p.paidAmount)))>0.009).sort((a,b)=>a.month.localeCompare(b.month)||a.employeeName.localeCompare(b.employeeName)));
  const filteredSalaryPayments = $derived(salaryPayments.filter(p=>!salaryPaymentSearch.trim()||`${p.runNo} ${p.month} ${p.employeeCode} ${p.employeeName} ${p.paymentMode} ${p.reference}`.toLowerCase().includes(salaryPaymentSearch.trim().toLowerCase())));
  const selectedPaymentEntry = $derived(payrollEntries.find(p=>p.id===salaryPaymentForm.payrollEntryId) ?? null);
  const selectedPaymentDue = $derived(selectedPaymentEntry ? Math.max(0,num(selectedPaymentEntry.balanceDue ?? (selectedPaymentEntry.netPayable-num(selectedPaymentEntry.paidAmount)))) : 0);
  const previewMissingAttendance = $derived(payrollPreview.reduce((s,r)=>s+r.missingAttendanceDays,0));
  const previewAttendanceExceptions = $derived(attendanceForMonth.filter(a=>['Absent','Unpaid leave','Half day'].includes(a.status)||(a.status==='Present'&&(!a.checkIn||!a.checkOut))).length + lunchSessionsForMonth.filter(s=>s.status==='on_break'||(lunchDuration(s)!==null&&num(lunchDuration(s))>s.allowanceMinutes)).length);
  const canApprovePayroll = $derived(['super_admin','owner','hr'].includes(currentRole));
  const previewReady = $derived(payrollPreview.length>0 && previewMissingAttendance===0 && (payrollMonth<monthNow() || (testPayrollMode && payrollMonth===monthNow())));
  const selectedRun = $derived(payrollRuns.find(r=>r.id===selectedRunId) ?? null);
  const selectedRunEntries = $derived(payrollEntries.filter(p=>p.runId===selectedRunId));
  const selectedRunVoid = $derived(payrollVoids.find(v=>v.runId===selectedRunId) ?? null);
  const currentMonthAttendanceCount = $derived(attendanceForMonth.length);
  const attendancePeriodControl = $derived(rowsForAttendanceSignoff.find(r=>r.recordType==='attendancePeriodControl'&&r.month===payrollMonth)??null);
  const attendancePeriodSignoff = $derived(attendancePeriodControl?.status==='locked' ? rowsForAttendanceSignoff.find(r=>r.recordType==='attendancePeriodReview'&&r.id===attendancePeriodControl.currentReviewId&&r.month===payrollMonth&&r.status==='signed_off')??null : null);

  function monthlyGross(e:Employee) { return round(e.basicSalary+e.hra+e.fixedAllowance+e.otherAllowance); }
  function payableGross(row:PayrollPreview) { return round(monthlyGross(row.employee)*Math.max(0,Math.min(previewMonthDays,row.eligibleCalendarDays,num(row.paidDays)))/previewMonthDays); }
  function attendanceUnits(status:AttendanceStatus) { return status==='Present'||status==='Paid leave'||status==='Weekly off'||status==='Holiday' ? 1 : status==='Half day' ? 0.5 : 0; }
  function employeeCodeNext() { const max=employees.reduce((m,e)=>Math.max(m,Number(e.employeeCode.match(/(\d+)$/)?.[1]??0)),0); return `EMP-${String(max+1).padStart(4,'0')}`; }
  function attendanceDocId(employeeId:string,date:string) { return `att_${employeeId}_${date.replace(/-/g,'')}`; }
  function isRunVoided(runId:string) { return voidedRunIds.has(runId); }
  function runPaidTotal(runId:string) { return round(payrollEntries.filter(p=>p.runId===runId).reduce((s,p)=>s+num(p.paidAmount),0)); }
  function runBalanceTotal(runId:string) { return round(payrollEntries.filter(p=>p.runId===runId).reduce((s,p)=>s+Math.max(0,num(p.balanceDue ?? (p.netPayable-num(p.paidAmount)))),0)); }
  function runPaymentStatus(runId:string) { const entries=payrollEntries.filter(p=>p.runId===runId); if(!entries.length)return 'No entries'; const paid=runPaidTotal(runId); const due=runBalanceTotal(runId); return due<=0.009?'Paid':paid>0.009?'Partially paid':'Unpaid'; }
  function openNewEmployee() { employeeForm=emptyEmployee();editingEmployeeId='';importingAuthUid='';showEmployeeForm=true;error='';notice=''; }
  function openImportEmployee(account:CrmTelecallerAccount) {
    if(employees.some(e=>e.linkedAuthUid===account.uid)) { error='This login is already linked to an HR employee.';return; }
    employeeForm={...emptyEmployee(),name:account.displayName,mobile:account.mobile,email:account.email,designation:account.role.replaceAll('_',' ')};
    editingEmployeeId='';importingAuthUid=account.uid;showEmployeeForm=true;error='';notice='';
  }
  function openEditEmployee(e:Employee) { employeeForm={name:e.name,mobile:e.mobile,email:e.email,department:e.department,designation:e.designation,employmentType:e.employmentType,joiningDate:e.joiningDate,status:e.status,basicSalary:String(e.basicSalary),hra:String(e.hra),fixedAllowance:String(e.fixedAllowance),otherAllowance:String(e.otherAllowance),lunchAllowanceMinutes:String(e.lunchAllowanceMinutes??60),gpsRequired:e.gpsRequired!==false};editingEmployeeId=e.id;showEmployeeForm=true;error='';notice=''; }
  function editAttendance(a:Attendance) { attendanceForm={employeeId:a.employeeId,date:a.date,status:a.status,checkIn:a.checkIn,checkOut:a.checkOut,remarks:a.remarks};selectedAttendanceId=a.id;error='';notice=''; }
  function clearMessages() { error='';notice=''; }

  async function load() {
    loading=true; error='';
    if(!db || !auth?.currentUser) { authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return; }
    try {
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'hr')||profile.data().status!=='active') throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      currentRole=String(profile.data().role??'');
      const snap=await getDocs(collection(db,'hrRecords'));
      const rows=snap.docs.map(d=>({id:d.id,...d.data()} as Record<string,any>));
      rowsForAttendanceSignoff=rows;
      employees=rows.filter(r=>r.recordType==='employee').map(r=>({
        id:r.id,recordType:'employee',employeeCode:String(r.employeeCode??''),name:String(r.name??''),mobile:String(r.mobile??''),email:String(r.email??''),
        department:String(r.department??'Other'),designation:String(r.designation??''),employmentType:String(r.employmentType??'Full-time'),joiningDate:String(r.joiningDate??''),status:(r.status??'active') as EmployeeStatus,
        basicSalary:num(r.basicSalary),hra:num(r.hra),fixedAllowance:num(r.fixedAllowance),otherAllowance:num(r.otherAllowance),lunchAllowanceMinutes:Math.min(1440,Math.max(0,num(r.lunchAllowanceMinutes??60))),gpsRequired:r.gpsRequired!==false,linkedAuthUid:String(r.linkedAuthUid??''),linkedAuthName:String(r.linkedAuthName??''),linkedAuthEmail:String(r.linkedAuthEmail??''),createdAt:r.createdAt
      } satisfies Employee)).sort((a,b)=>a.name.localeCompare(b.name));
      attendanceCorrectionCounts=rows.filter(r=>r.recordType==='attendanceCorrection').reduce((counts,r)=>{ const key=String(r.attendanceId??''); if(key) counts[key]=(counts[key]??0)+1; return counts; },{} as Record<string,number>);
      attendance=rows.filter(r=>r.recordType==='attendance').map(r=>({
        id:r.id,recordType:'attendance',employeeId:String(r.employeeId??''),employeeCode:String(r.employeeCode??''),employeeName:String(r.employeeName??''),date:String(r.date??''),status:(r.status??'Present') as AttendanceStatus,
        checkIn:String(r.checkIn??''),checkOut:String(r.checkOut??''),remarks:String(r.remarks??''),createdAt:r.createdAt
      } satisfies Attendance)).sort((a,b)=>b.date.localeCompare(a.date));
      const shiftSnap=await getDocs(collection(db,'staffShiftSessions'));
      const shiftAttendance:Attendance[]=shiftSnap.docs.map(d=>{const x=d.data();const toTime=(v:any)=>v?.toDate?v.toDate().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:false}):'';return {id:attendanceDocId(String(x.employeeId),String(x.date)),recordType:'attendance',employeeId:String(x.employeeId),employeeCode:String(employees.find(e=>e.id===String(x.employeeId))?.employeeCode??''),employeeName:String(x.employeeName??''),date:String(x.date),status:'Present',checkIn:toTime(x.checkInAt),checkOut:toTime(x.checkOutAt),remarks:'Staff self-service punch',source:'staffShift'};});
      const manualAttendance=rows.filter(r=>r.recordType==='attendance').map(r=>({id:r.id,recordType:'attendance',employeeId:String(r.employeeId??''),employeeCode:String(r.employeeCode??''),employeeName:String(r.employeeName??''),date:String(r.date??''),status:(r.status??'Present') as AttendanceStatus,checkIn:String(r.checkIn??''),checkOut:String(r.checkOut??''),remarks:String(r.remarks??''),createdAt:r.createdAt} satisfies Attendance));
      const manualKeys=new Set(manualAttendance.map(a=>`${a.employeeId}_${a.date}`));
      attendance=[...manualAttendance,...shiftAttendance.filter(a=>!manualKeys.has(`${a.employeeId}_${a.date}`))].sort((a,b)=>b.date.localeCompare(a.date));
      const geoSnap=await getDoc(doc(db,'attendanceSettings','store')); if(geoSnap.exists()){geoLatitude=String(geoSnap.data().latitude??'');geoLongitude=String(geoSnap.data().longitude??'');geoRadius=String(geoSnap.data().radiusMeters??150);}
      const lunchSnap=await getDocs(query(collection(db,'staffLunchSessions'),orderBy('date','desc'),limit(500)));
      lunchSessions=lunchSnap.docs.map(d=>({id:d.id,...d.data()} as LunchSession));
      payrollRuns=rows.filter(r=>r.recordType==='payrollRun').map(r=>({id:r.id,recordType:'payrollRun',runNo:String(r.runNo??r.id),month:String(r.month??''),monthDays:num(r.monthDays),employeeCount:num(r.employeeCount),totalGross:num(r.totalGross),totalDeductions:num(r.totalDeductions),totalNet:num(r.totalNet),status:String(r.status??'processed'),paidAmount:num(r.paidAmount),balanceDue:r.balanceDue===undefined?num(r.totalNet)-num(r.paidAmount):num(r.balanceDue),paymentStatus:String(r.paymentStatus??'unpaid'),lastSalaryPaymentId:String(r.lastSalaryPaymentId??''),approvalStatus:String(r.approvalStatus??(r.status==='processed_unpaid'?'approved':'pending_review')),attendanceExceptionCount:num(r.attendanceExceptionCount),attendanceReviewNote:String(r.attendanceReviewNote??''),attendanceReviewedBy:String(r.attendanceReviewedBy??''),approvedBy:String(r.approvedBy??''),approvalNote:String(r.approvalNote??''),approvedAt:r.approvedAt,createdBy:String(r.createdBy??''),createdAt:r.createdAt} satisfies PayrollRun)).sort((a,b)=>b.month.localeCompare(a.month)||timestamp(b.createdAt)-timestamp(a.createdAt));
      payrollVoids=rows.filter(r=>r.recordType==='payrollVoid').map(r=>({id:r.id,recordType:'payrollVoid',runId:String(r.runId??''),runNo:String(r.runNo??''),month:String(r.month??''),reason:String(r.reason??''),status:'voided',entryCount:num(r.entryCount),totalGross:num(r.totalGross),totalDeductions:num(r.totalDeductions),totalNet:num(r.totalNet),createdAt:r.createdAt} satisfies PayrollVoid)).sort((a,b)=>b.month.localeCompare(a.month)||timestamp(b.createdAt)-timestamp(a.createdAt));
      payrollEntries=rows.filter(r=>r.recordType==='payrollEntry').map(r=>({
        id:r.id,recordType:'payrollEntry',runId:String(r.runId??''),runNo:String(r.runNo??''),month:String(r.month??''),employeeId:String(r.employeeId??''),employeeCode:String(r.employeeCode??''),employeeName:String(r.employeeName??''),designation:String(r.designation??''),department:String(r.department??''),joiningDate:String(r.joiningDate??''),
        basicSalary:num(r.basicSalary),hra:num(r.hra),fixedAllowance:num(r.fixedAllowance),otherAllowance:num(r.otherAllowance),monthlyGross:num(r.monthlyGross),monthDays:num(r.monthDays),paidDays:num(r.paidDays),payableGross:num(r.payableGross),deductions:num(r.deductions),netPayable:num(r.netPayable),paymentStatus:String(r.paymentStatus??'unpaid'),paidAmount:num(r.paidAmount),balanceDue:r.balanceDue===undefined?round(num(r.netPayable)-num(r.paidAmount)):num(r.balanceDue),lastPaymentId:String(r.lastPaymentId??''),createdAt:r.createdAt
      } satisfies PayrollEntry)).sort((a,b)=>b.month.localeCompare(a.month)||a.employeeName.localeCompare(b.employeeName));
      salaryPayments=rows.filter(r=>r.recordType==='salaryPayment').map(r=>({id:r.id,recordType:'salaryPayment',payrollEntryId:String(r.payrollEntryId??''),runId:String(r.runId??''),runNo:String(r.runNo??''),month:String(r.month??''),employeeId:String(r.employeeId??''),employeeCode:String(r.employeeCode??''),employeeName:String(r.employeeName??''),amount:num(r.amount),paymentDate:String(r.paymentDate??''),paymentMode:(r.paymentMode??'Bank transfer') as SalaryPayment['paymentMode'],reference:String(r.reference??''),notes:String(r.notes??''),createdAt:r.createdAt} satisfies SalaryPayment)).sort((a,b)=>b.paymentDate.localeCompare(a.paymentDate)||timestamp(b.createdAt)-timestamp(a.createdAt));
      salaryPaymentReversals=rows.filter(r=>r.recordType==='salaryPaymentReversal').map(r=>({id:r.id,recordType:'salaryPaymentReversal',paymentId:String(r.paymentId??''),payrollEntryId:String(r.payrollEntryId??''),runId:String(r.runId??''),employeeName:String(r.employeeName??''),amount:num(r.amount),reason:String(r.reason??''),reversedAt:r.reversedAt,reversedBy:String(r.reversedBy??'')} satisfies SalaryPaymentReversal));
      if(!attendanceForm.employeeId&&employees.length) attendanceForm.employeeId=employees.find(e=>e.status==='active')?.id??'';
      const staffRoles=['owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
      const database=db;
      if(!database) throw new Error('Firebase database is not configured.');
      const staffSnaps=await Promise.all(staffRoles.map(role=>getDocs(query(collection(database,'users'),where('role','==',role),where('status','==','active')))));
      crmTelecallerAccounts = staffSnaps.flatMap(snap=>snap.docs.map(d=>({uid:d.id,displayName:String(d.data().displayName??d.data().name??d.data().fullName??d.data().email??d.id),email:String(d.data().email??''),mobile:String(d.data().mobile??d.data().phone??d.data().phoneNumber??''),role:String(d.data().role??'')}))).sort((a,b)=>a.displayName.localeCompare(b.displayName));
      employeeLinkDrafts = Object.fromEntries(employees.map(e=>[e.id,e.linkedAuthUid]));
    } catch(e) { authorized=false;error=e instanceof Error?e.message:'Unable to load HR records.'; }
    finally { loading=false; }
  }

  async function saveEmployee() {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized) { error='An active WELLWITH OS profile with access to this module is required.';return; }
    const name=employeeForm.name.trim();const mobile=employeeForm.mobile.replace(/\D/g,'');
    if(!name||mobile.length<10) { error='Enter employee name and a valid mobile number.';return; }
    if(!Number.isInteger(num(employeeForm.lunchAllowanceMinutes))||num(employeeForm.lunchAllowanceMinutes)<0||num(employeeForm.lunchAllowanceMinutes)>1440) { error='Lunch allowance must be a whole number from 0 to 1,440 minutes.';return; }
    if(!employeeForm.joiningDate) { error='Select the joining date.';return; }
    if(!employeeForm.designation.trim()) { error='Enter the employee designation.';return; }
    const basic=num(employeeForm.basicSalary),hra=num(employeeForm.hra),fixed=num(employeeForm.fixedAllowance),other=num(employeeForm.otherAllowance);
    if(basic<0||hra<0||fixed<0||other<0||basic+hra+fixed+other<=0) { error='Enter valid salary components. Monthly gross must be greater than zero.';return; }
    if(employees.some(e=>e.mobile.replace(/\D/g,'')===mobile&&e.id!==editingEmployeeId)) { error='This mobile number is already used by another employee.';return; }
    saving=true;
    try {
      const payload={recordType:'employee',name,mobile,email:employeeForm.email.trim(),department:employeeForm.department,designation:employeeForm.designation.trim(),employmentType:employeeForm.employmentType,joiningDate:employeeForm.joiningDate,status:employeeForm.status,basicSalary:round(basic),hra:round(hra),fixedAllowance:round(fixed),otherAllowance:round(other),lunchAllowanceMinutes:Math.min(1440,Math.max(0,Math.floor(num(employeeForm.lunchAllowanceMinutes)))),gpsRequired:employeeForm.gpsRequired,monthlyGross:round(basic+hra+fixed+other),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid};
      if(editingEmployeeId) {
        const current=employees.find(e=>e.id===editingEmployeeId);
        const batch=writeBatch(db); batch.update(doc(db,'hrRecords',editingEmployeeId),payload);
        if(current?.linkedAuthUid) batch.set(doc(db,'staffAttendanceProfiles',current.linkedAuthUid),{employeeId:editingEmployeeId,employeeName:name,lunchAllowanceMinutes:payload.lunchAllowanceMinutes,gpsRequired:payload.gpsRequired,status:payload.status,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
        await batch.commit();
      } else if(importingAuthUid) {
        const account=crmTelecallerAccounts.find(a=>a.uid===importingAuthUid);
        if(!account||employees.some(e=>e.linkedAuthUid===importingAuthUid)) throw new Error('This staff login is no longer available to import or has already been linked. Refresh HR and try again.');
        const employeeRef=doc(collection(db,'hrRecords'));
        const batch=writeBatch(db);
        batch.set(employeeRef,{...payload,employeeCode:employeeCodeNext(),linkedAuthUid:account.uid,linkedAuthName:account.displayName,linkedAuthEmail:account.email,createdAt:serverTimestamp(),createdBy:auth.currentUser.uid});
        batch.set(doc(db,'staffAttendanceProfiles',account.uid),{employeeId:employeeRef.id,employeeName:name,lunchAllowanceMinutes:payload.lunchAllowanceMinutes,gpsRequired:payload.gpsRequired,status:payload.status,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
        await batch.commit();
      } else await addDoc(collection(db,'hrRecords'),{...payload,employeeCode:employeeCodeNext(),createdAt:serverTimestamp(),createdBy:auth.currentUser.uid});
      notice=editingEmployeeId?'Employee profile updated.':importingAuthUid?'Existing staff account imported and linked.':'Employee profile created.';showEmployeeForm=false;editingEmployeeId='';importingAuthUid='';payrollPreview=[];await load();
    } catch(e) { error=e instanceof Error?e.message:'Unable to save employee.'; }
    finally { saving=false; }
  }

  async function saveEmployeeCrmLink(employee:Employee) {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized||savingEmployeeLink) return;
    const linkedAuthUid=employeeLinkDrafts[employee.id]??'';
    if(linkedAuthUid && !crmTelecallerAccounts.some(a=>a.uid===linkedAuthUid)) { error='Select an active staff account from the list.';return; }
    if(linkedAuthUid && employees.some(e=>e.id!==employee.id&&e.linkedAuthUid===linkedAuthUid)) { error='This CRM account is already linked to another HR employee.';return; }
    const account=crmTelecallerAccounts.find(a=>a.uid===linkedAuthUid);
    savingEmployeeLink=employee.id;
    try {
      const batch=writeBatch(db);
      if(employee.linkedAuthUid && employee.linkedAuthUid!==linkedAuthUid) batch.delete(doc(db,'staffAttendanceProfiles',employee.linkedAuthUid));
      batch.update(doc(db,'hrRecords',employee.id),{
        linkedAuthUid, linkedAuthName:account?.displayName??'', linkedAuthEmail:account?.email??'',
        mappingUpdatedAt:serverTimestamp(), mappingUpdatedBy:auth.currentUser.uid,
        updatedAt:serverTimestamp(), updatedBy:auth.currentUser.uid
      });
      const profileRef=doc(db,'staffAttendanceProfiles',linkedAuthUid || employee.linkedAuthUid);
      if(linkedAuthUid) batch.set(profileRef,{employeeId:employee.id,employeeName:employee.name,lunchAllowanceMinutes:employee.lunchAllowanceMinutes,gpsRequired:employee.gpsRequired!==false,status:employee.status,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
      else if(employee.linkedAuthUid) batch.delete(doc(db,'staffAttendanceProfiles',employee.linkedAuthUid));
      await batch.commit();
      employees=employees.map(e=>e.id===employee.id?{...e,linkedAuthUid,linkedAuthName:account?.displayName??'',linkedAuthEmail:account?.email??''}:e);
      notice=linkedAuthUid?`CRM account linked to ${employee.name}.`:`CRM account unlinked from ${employee.name}.`;
    } catch(e) { error=e instanceof Error?e.message:'Unable to save employee-to-CRM account link.'; }
    finally { savingEmployeeLink=''; }
  }

  async function fetchCurrentStoreLocation() {
    geoLocationMessage=''; geoLocationAccuracy=null;
    if(!globalThis.navigator?.geolocation) { geoLocationMessage='Location is not available in this browser. Enable location services or enter coordinates manually.';return; }
    locatingStore=true;
    try {
      const position=await new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:20000,maximumAge:0}));
      geoLatitude=position.coords.latitude.toFixed(7);
      geoLongitude=position.coords.longitude.toFixed(7);
      geoLocationAccuracy=Math.round(position.coords.accuracy);
      geoLocationMessage=geoLocationAccuracy<=50?'Location fetched. Check the accuracy, then save the GPS area.':'Location fetched, but accuracy is low. Move to an open area and fetch again for a more reliable store pin.';
    } catch(e) {
      const code=(e as GeolocationPositionError)?.code;
      geoLocationMessage=code===1?'Location permission was denied. Allow location access in your browser settings and try again.':code===2?'Your current location could not be determined. Check device location services and try again.':'Location request timed out. Check GPS/location services and try again.';
    } finally { locatingStore=false; }
  }

  async function saveAttendanceGeofence() {
    clearMessages();
    const latitude=Number(geoLatitude),longitude=Number(geoLongitude),radiusMeters=Number(geoRadius);
    if(!db||!auth?.currentUser||!authorized||!['super_admin','owner','hr'].includes(currentRole)){error='Only HR, Owner or Super Admin can configure the attendance location.';return;}
    if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180||!Number.isFinite(radiusMeters)||radiusMeters<25||radiusMeters>2000){error='Enter valid coordinates and a radius between 25 and 2,000 metres.';return;}
    savingGeofence=true;
    try{await setDoc(doc(db,'attendanceSettings','store'),{latitude,longitude,radiusMeters,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});notice='Store attendance location saved.';}
    catch(e){error=e instanceof Error?e.message:'Unable to save attendance location.';}
    finally{savingGeofence=false;}
  }

  async function saveAttendance() {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized) { error='An active WELLWITH OS profile with access to this module is required.';return; }
    const employee=employees.find(e=>e.id===attendanceForm.employeeId);
    if(!employee) { error='Select an employee.';return; }
    if(!attendanceForm.date) { error='Select attendance date.';return; }
    if(attendanceForm.checkIn&&attendanceForm.checkOut&&attendanceForm.checkOut<attendanceForm.checkIn) { error='Check-out time cannot be earlier than check-in time.';return; }
    const id=attendanceDocId(employee.id,attendanceForm.date);
    const existing=attendance.find(a=>a.id===id);
    saving=true;
    try {
      const actorUid=auth.currentUser.uid;
      const payload={recordType:'attendance',employeeId:employee.id,employeeCode:employee.employeeCode,employeeName:employee.name,date:attendanceForm.date,status:attendanceForm.status,checkIn:attendanceForm.checkIn,checkOut:attendanceForm.checkOut,remarks:attendanceForm.remarks.trim(),updatedAt:serverTimestamp(),updatedBy:actorUid};
      if(existing?.source==='staffShift') {
        await setDoc(doc(db,'hrRecords',id),{...payload,createdAt:serverTimestamp(),createdBy:actorUid,source:'hr_reviewed_from_staff_punch'});
      } else if(existing) {
        const reason=window.prompt(`You are changing a saved attendance record for ${employee.name} on ${fmtDate(attendanceForm.date)}.

Enter the reason for this correction (minimum 8 characters):`,'Verified attendance correction');
        if(reason===null) return;
        if(reason.trim().length<8) throw new Error('Attendance correction reason must contain at least 8 characters.');
        const batch=writeBatch(db);
        const correctionRef=doc(collection(db,'hrRecords'));
        batch.update(doc(db,'hrRecords',id),payload);
        batch.set(correctionRef,{recordType:'attendanceCorrection',attendanceId:id,employeeId:employee.id,employeeCode:employee.employeeCode,employeeName:employee.name,date:attendanceForm.date,oldStatus:existing.status,newStatus:attendanceForm.status,oldCheckIn:existing.checkIn??'',newCheckIn:attendanceForm.checkIn,oldCheckOut:existing.checkOut??'',newCheckOut:attendanceForm.checkOut,oldRemarks:existing.remarks??'',newRemarks:attendanceForm.remarks.trim(),reason:reason.trim(),createdAt:serverTimestamp(),createdBy:actorUid});
        await batch.commit();
      } else await setDoc(doc(db,'hrRecords',id),{...payload,createdAt:serverTimestamp(),createdBy:actorUid});
      notice=`Attendance saved for ${employee.name} on ${fmtDate(attendanceForm.date)}.`;payrollPreview=[];selectedAttendanceId='';attendanceForm=emptyAttendance();attendanceForm.employeeId=employees.find(e=>e.status==='active')?.id??'';await load();
    } catch(e) { error=e instanceof Error?e.message:'Unable to save attendance.'; }
    finally { saving=false; }
  }

  function preparePayroll() {
    clearMessages();
    payrollPreview=[]; attendanceReviewAcknowledged=false; attendanceReviewNote='';
    if(!payrollMonth||!activeEmployees.length) { error='Select a payroll month and make sure active employees exist.';return; }
    if(payrollMonth>monthNow()) { error='Payroll cannot be prepared for a future month.';return; }
    const already=payrollRuns.find(r=>r.month===payrollMonth&&!voidedRunIds.has(r.id));
    if(already) { error=`Payroll for ${payrollMonth} has already been processed (${already.runNo}). Void that run before preparing a replacement.`;return; }
    const monthDays=daysInMonth(payrollMonth);
    const monthStart=`${payrollMonth}-01`;
    const monthLastDay=`${payrollMonth}-${String(monthDays).padStart(2,'0')}`;
    // For the currently open month, show the preview only through today.
    // Historical months use the complete calendar month.
    const periodEnd=payrollMonth===monthNow()&&today()<monthLastDay?today():monthLastDay;
    const eligible=activeEmployees.filter(e=>e.joiningDate<=periodEnd);
    if(!eligible.length) { error='No active employees were employed in this payroll period.';return; }
    payrollPreview=eligible.map(employee=>{
      const periodStart=employee.joiningDate>monthStart?employee.joiningDate:monthStart;
      const eligibleCalendarDays=calendarDaysBetween(periodStart,periodEnd);
      const records=attendance
        .filter(a=>a.employeeId===employee.id&&a.date>=periodStart&&a.date<=periodEnd)
        .reduce((byDate,a)=>byDate.set(a.date,a),new Map<string,Attendance>());
      const employeeRecords=[...records.values()];
      const paid=round(employeeRecords.reduce((sum,a)=>sum+attendanceUnits(a.status),0));
      const missingAttendanceDays=Math.max(0,eligibleCalendarDays-employeeRecords.length);
      return {employee,attendanceCount:employeeRecords.length,attendancePaidDays:paid,paidDays:paid,deductions:0,eligibleCalendarDays,missingAttendanceDays,periodStart,periodEnd};
    });
    const missing=payrollPreview.reduce((sum,row)=>sum+row.missingAttendanceDays,0);
    if(missing>0) notice=`Preview only: ${missing} calendar date(s) have no attendance record. Unmarked dates count as 0 paid days. Complete attendance for every eligible date before processing payroll.`;
    else if(payrollMonth===monthNow() && testPayrollMode) notice='TEST MODE: Current-month payroll can be processed using attendance saved through today. This run and any payment records will be clearly marked TEST.';
    else if(payrollMonth===monthNow()) notice='Attendance is complete through today, but this calendar month is still open. Payroll can only be processed after the month ends.';
    else notice='Attendance coverage is complete. Review gross pay and deductions before processing.';
  }

  async function processPayroll() {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized) { error='An active WELLWITH OS profile with access to this module is required.';return; }
    if(!payrollPreview.length) { error='Prepare a payroll preview first.';return; }
    if(payrollMonth>monthNow()) { error='Payroll cannot be processed for a future month.';return; }
    if(payrollMonth===monthNow() && !testPayrollMode) { error='This payroll month is still open. Enable Development test mode only for test records, or process after month-end.';return; }
    if(!attendancePeriodSignoff) { error='A separate Attendance Period Review sign-off is required before payroll can be submitted. Complete it in the Attendance Period Review module.';return; }
    const requiredReviewThrough=payrollMonth===monthNow()?today():`${payrollMonth}-${String(daysInMonth(payrollMonth)).padStart(2,'0')}`;
    if(String(attendancePeriodSignoff.reviewedThrough??'')<requiredReviewThrough) { error=`The attendance sign-off covers only through ${String(attendancePeriodSignoff.reviewedThrough??'unknown')}. Review through ${requiredReviewThrough} before processing payroll.`;return; }
    if(!attendanceReviewAcknowledged) { error='Review the attendance and lunch exceptions for this payroll month and confirm the review before processing.';return; }
    if(previewAttendanceExceptions>0 && attendanceReviewNote.trim().length<8) { error='Enter an attendance review note of at least 8 characters to explain the reviewed exceptions.';return; }
    if(previewMissingAttendance>0) { error=`Payroll is blocked: ${previewMissingAttendance} eligible calendar date(s) have no attendance record. Mark each date as Present, Half day, Paid leave, Unpaid leave, Absent, Weekly off or Holiday.`;return; }
    if(payrollRuns.some(r=>r.month===payrollMonth&&!voidedRunIds.has(r.id))) { error='An active payroll run already exists for this month. Void it before creating a replacement.';return; }
    const monthDays=daysInMonth(payrollMonth);
    for(const row of payrollPreview){
      if(num(row.paidDays)<0||num(row.paidDays)>row.eligibleCalendarDays||num(row.deductions)<0) { error=`Check paid days and deductions for ${row.employee.name}.`;return; }
      if(row.missingAttendanceDays!==0) { error=`Attendance is incomplete for ${row.employee.name}.`;return; }
      if(round(payableGross(row)-num(row.deductions))<0) { error=`Deductions exceed gross payable for ${row.employee.name}.`;return; }
    }
    if(payrollPreview.length>450) { error='V1 supports up to 450 employees per payroll run.';return; }
    saving=true;
    try {
      const firestore=db;
      if(!firestore) throw new Error('Firebase database is not configured.');
      const runNo=`${testPayrollMode?'TEST-':''}PAY-${payrollMonth.replace('-','')}-${Math.random().toString(36).slice(2,6).toUpperCase()}`;
      const runRef=doc(collection(firestore,'hrRecords'));
      const monthLockRef=doc(firestore,'hrRecords',`payrollMonthLock_${payrollMonth}`);
      const attendanceControlRef=doc(firestore,'hrRecords',`attendancePeriodControl_${payrollMonth}`);
      const attendanceReviewRef=doc(firestore,'hrRecords',String(attendancePeriodSignoff?.id??''));
      const runGross=round(payrollPreview.reduce((sum,row)=>sum+payableGross(row),0));
      const runDeductions=round(payrollPreview.reduce((sum,row)=>sum+num(row.deductions),0));
      const runNet=round(runGross-runDeductions);
      const actorUid=auth.currentUser.uid;
      const entryWrites=payrollPreview.map(row=>{
        const entryRef=doc(collection(firestore,'hrRecords'));
        const e=row.employee; const gross=payableGross(row); const deductions=round(num(row.deductions));
        return {ref:entryRef,data:{recordType:'payrollEntry',runId:runRef.id,runNo,month:payrollMonth,testMode:testPayrollMode,employeeId:e.id,employeeCode:e.employeeCode,employeeName:e.name,designation:e.designation,department:e.department,joiningDate:e.joiningDate,basicSalary:e.basicSalary,hra:e.hra,fixedAllowance:e.fixedAllowance,otherAllowance:e.otherAllowance,monthlyGross:monthlyGross(e),monthDays,periodStart:row.periodStart,periodEnd:row.periodEnd,eligibleCalendarDays:row.eligibleCalendarDays,attendanceCount:row.attendanceCount,attendancePaidDays:row.attendancePaidDays,paidDays:round(num(row.paidDays)),payableGross:gross,deductions,netPayable:round(gross-deductions),paidAmount:0,balanceDue:round(gross-deductions),paymentStatus:'unpaid',createdAt:serverTimestamp(),createdBy:actorUid}};
      });
      await runTransaction(firestore,async transaction=>{
        const attendanceControlSnap=await transaction.get(attendanceControlRef);
        const attendanceReviewSnap=await transaction.get(attendanceReviewRef);
        if(!attendanceControlSnap.exists()||attendanceControlSnap.data().status!=='locked'||attendanceControlSnap.data().currentReviewId!==attendancePeriodSignoff?.id||!attendanceReviewSnap.exists()||attendanceReviewSnap.data().status!=='signed_off') throw new Error('Attendance period is not currently signed off and locked. Complete HR sign-off before creating payroll.');
        const lockSnap=await transaction.get(monthLockRef);
        if(lockSnap.exists()) {
          const previousRunId=String(lockSnap.data().runId??'');
          if(!previousRunId) throw new Error('Payroll month lock is invalid. Contact Super Admin before processing payroll.');
          const previousVoidSnap=await transaction.get(doc(firestore,'hrRecords',`payrollVoid_${previousRunId}`));
          if(!previousVoidSnap.exists()) throw new Error(`Payroll for ${payrollMonth} is already locked by ${String(lockSnap.data().runNo??previousRunId)}. Void that unpaid run before replacement.`);
          transaction.update(monthLockRef,{runId:runRef.id,runNo,lastVoidRecordId:'',updatedBy:actorUid,updatedAt:serverTimestamp()});
        } else {
          const legacyActiveRun=payrollRuns.find(run=>run.month===payrollMonth&&!voidedRunIds.has(run.id));
          if(legacyActiveRun) throw new Error(`An existing payroll run (${legacyActiveRun.runNo}) predates month locking. Void or reconcile it before processing a replacement.`);
          transaction.set(monthLockRef,{recordType:'payrollMonthLock',month:payrollMonth,runId:runRef.id,runNo,lastVoidRecordId:'',createdBy:actorUid,createdAt:serverTimestamp(),updatedBy:actorUid,updatedAt:serverTimestamp()});
        }
        transaction.set(runRef,{recordType:'payrollRun',runNo,month:payrollMonth,monthDays,employeeCount:payrollPreview.length,totalGross:runGross,totalDeductions:runDeductions,totalNet:runNet,paidAmount:0,balanceDue:runNet,paymentStatus:'unpaid',status:'pending_review',approvalStatus:'pending_review',attendanceExceptionCount:previewAttendanceExceptions,attendancePeriodReviewId:String(attendancePeriodSignoff.id),attendancePeriodReviewedThrough:String(attendancePeriodSignoff.reviewedThrough??''),attendancePeriodReviewedAt:attendancePeriodSignoff.createdAt??null,attendanceReviewStatus:'reviewed',attendanceReviewNote:attendanceReviewNote.trim(),attendanceReviewedBy:actorUid,attendanceReviewedAt:serverTimestamp(),employeeIds:payrollPreview.map(row=>row.employee.id),testMode:testPayrollMode,createdAt:serverTimestamp(),createdBy:actorUid});
        for(const entry of entryWrites) transaction.set(entry.ref,entry.data);
      });
      notice=`${testPayrollMode?'TEST payroll':'Payroll'} ${runNo} created and sent for approval. Salary payments remain locked until an authorised HR reviewer approves it.`;
      payrollPreview=[];selectedRunId=runRef.id;await load();activeTab='payroll';
    } catch(e) { error=e instanceof Error?e.message:'Unable to process payroll.'; }
    finally { saving=false; }
  }

  async function approvePayrollRun(run:PayrollRun) {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized||!canApprovePayroll) { error='Only Super Admin, Owner or HR can approve payroll.';return; }
    if(run.status!=='pending_review'||run.approvalStatus!=='pending_review'||voidedRunIds.has(run.id)) { error='This payroll run is not awaiting approval or has already been voided.';return; }
    if(run.createdBy===auth.currentUser.uid) { error='A different authorised user must approve this payroll. The preparer cannot approve their own run.';return; }
    const note=window.prompt(`Approve payroll ${run.runNo} for ${run.month}. Confirm that attendance, lunch exceptions and deductions have been reviewed.\n\nEnter approval note (minimum 8 characters):`,'Attendance and payroll figures reviewed');
    if(note===null)return;
    if(note.trim().length<8) { error='Enter an approval note of at least 8 characters.';return; }
    const firestore=db; const actorUid=auth.currentUser.uid; saving=true;
    try {
      const runRef=doc(firestore,'hrRecords',run.id);
      await runTransaction(firestore,async transaction=>{
        const snap=await transaction.get(runRef);
        if(!snap.exists()||snap.data().recordType!=='payrollRun') throw new Error('Payroll run was not found. Refresh and try again.');
        const current=snap.data();
        if(current.status!=='pending_review'||current.approvalStatus!=='pending_review') throw new Error('This payroll run has already been reviewed or is no longer awaiting approval.');
        if((await transaction.get(doc(firestore,'hrRecords',`payrollVoid_${run.id}`))).exists()) throw new Error('A voided payroll run cannot be approved.');
        if(current.createdBy===actorUid) throw new Error('A different authorised user must approve this payroll. The preparer cannot approve their own run.');
        if(current.attendanceReviewStatus!=='reviewed'||typeof current.attendanceReviewNote!=='string') throw new Error('Attendance review is incomplete. Recreate the payroll run after reviewing attendance.');
        transaction.update(runRef,{status:'processed_unpaid',approvalStatus:'approved',approvedBy:actorUid,approvedAt:serverTimestamp(),approvalNote:note.trim(),updatedBy:actorUid,updatedAt:serverTimestamp()});
      });
      notice=`Payroll ${run.runNo} approved. Salary payments can now be recorded against this run.`;
      await load(); activeTab='payroll';
    } catch(e) { error=e instanceof Error?e.message:'Unable to approve payroll.'; }
    finally { saving=false; }
  }

  async function voidPayrollRun(run:PayrollRun) {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized) { error='An active WELLWITH OS profile with access to this module is required.';return; }
    if(voidedRunIds.has(run.id)) { error='This payroll run is already voided.';return; }
    const reason=window.prompt(`Void payroll ${run.runNo} for ${run.month}. Original entries will remain in the audit history.

Enter the reason (minimum 8 characters):`,'Incorrect test payroll calculation');
    if(reason===null) return;
    if(reason.trim().length<8) { error='Enter a void reason of at least 8 characters.';return; }
    const firestore=db;
    const voidId=`payrollVoid_${run.id}`;
    const actorUid=auth.currentUser.uid;
    saving=true;
    try {
      const runRef=doc(firestore,'hrRecords',run.id);
      const voidRef=doc(firestore,'hrRecords',voidId);
      const runEntries=payrollEntries.filter(entry=>entry.runId===run.id);
      if(!runEntries.length) throw new Error('No payroll entry snapshots were found for this run. It cannot be safely voided.');
      if(runEntries.some(entry=>num(entry.paidAmount)>0.009)) throw new Error('This payroll run has salary payments recorded. Reverse or reconcile those payments before voiding the run.');
      await runTransaction(db,async transaction=>{
        const entryRefs=runEntries.map(entry=>doc(firestore,'hrRecords',entry.id));
        const monthLockRef=doc(firestore,'hrRecords',`payrollMonthLock_${run.month}`);
        const [runSnap,voidSnap,lockSnap,...entrySnaps]=await Promise.all([transaction.get(runRef),transaction.get(voidRef),transaction.get(monthLockRef),...entryRefs.map(ref=>transaction.get(ref))]);
        if(!runSnap.exists()||runSnap.data().recordType!=='payrollRun'||!['pending_review','processed_unpaid'].includes(String(runSnap.data().status??''))) {
          throw new Error('Only an existing unpaid payroll run can be voided.');
        }
        if(voidSnap.exists()) throw new Error('A void audit record already exists for this payroll run.');
        if(entrySnaps.some(snap=>!snap.exists()||num(snap.data().paidAmount)>0.009)) throw new Error('This payroll run has a recorded salary payment and cannot be voided.');
        const storedRun=runSnap.data();
        if(num(storedRun.paidAmount)>0.009) throw new Error('This payroll run has recorded salary disbursements and cannot be voided.');
        transaction.set(voidRef,{
          recordType:'payrollVoid',status:'voided',runId:run.id,runNo:run.runNo,month:run.month,reason:reason.trim(),
          entryCount:runEntries.length,employeeIds:runEntries.map(entry=>entry.employeeId),totalGross:num(storedRun.totalGross),totalDeductions:num(storedRun.totalDeductions),totalNet:num(storedRun.totalNet),
          createdAt:serverTimestamp(),createdBy:actorUid
        });
        if(lockSnap.exists()&&lockSnap.data().runId===run.id) {
          transaction.update(monthLockRef,{lastVoidRecordId:voidId,updatedAt:serverTimestamp(),updatedBy:actorUid});
        }
      });
      selectedRunId=selectedRunId===run.id?'':selectedRunId;
      payrollPreview=[];
      notice=`Payroll ${run.runNo} has been voided. Original payroll and payslip records remain preserved; unpaid payroll balance excludes this run.`;
      await load();
      activeTab='payroll';
    } catch(e) { error=e instanceof Error?e.message:'Unable to void payroll run.'; }
    finally { saving=false; }
  }

  async function recordSalaryPayment() {
    clearMessages();
    if(!db||!auth?.currentUser||!authorized) { error='An active WELLWITH OS profile with access to this module is required.';return; }
    const entry=payrollEntries.find(p=>p.id===salaryPaymentForm.payrollEntryId);
    if(!entry) { error='Select an unpaid payroll entry.';return; }
    if(voidedRunIds.has(entry.runId)) { error='Salary cannot be paid against a voided payroll run.';return; }
    if(entry.testMode) { error='Test payroll runs cannot receive real salary payments. Process an approved production payroll run first.';return; }
    const amount=round(num(salaryPaymentForm.amount));
    if(!salaryPaymentForm.paymentDate) { error='Select the actual salary payment date.';return; }
    if(salaryPaymentForm.paymentDate>today()) { error='A salary payment date cannot be in the future. Record it on or after the actual transfer date.';return; }
    if(!amount||amount<=0) { error='Enter a salary payment amount greater than zero.';return; }
    if(salaryPaymentForm.paymentMode!=='Cash'&&!salaryPaymentForm.reference.trim()) { error='Enter the UTR, bank reference, UPI transaction ID or cheque number.';return; }
    if(salaryPaymentForm.paymentMode!=='Cash'&&!normalizeReference(salaryPaymentForm.reference)) { error='The payment reference must contain at least one letter or number.';return; }
    if(salaryPaymentForm.reference.trim().length>120) { error='Payment reference cannot exceed 120 characters.';return; }
    if(amount>selectedPaymentDue+0.01) { error=`Payment exceeds the remaining salary balance of ${money(selectedPaymentDue)}.`;return; }
    const firestore=db;
    const paymentRef=doc(collection(firestore,'hrRecords'));
    const referenceNormalized=normalizeReference(salaryPaymentForm.reference);
    const referenceIndexId=salaryPaymentForm.paymentMode==='Cash'?'':referenceNormalized;
    const referenceIndexRef=referenceIndexId?doc(firestore,'salaryPaymentReferences',referenceIndexId):null;
    if(referenceIndexId&&salaryPayments.some(p=>!p.testMode&&normalizeReference(p.reference)===referenceNormalized)){error='This UTR / transaction reference is already recorded. Verify the statement and use the original transaction record instead of duplicating it.';return;}
    const entryRef=doc(firestore,'hrRecords',entry.id);
    const runRef=doc(firestore,'hrRecords',entry.runId);
    const voidRef=doc(firestore,'hrRecords',`payrollVoid_${entry.runId}`);
    const actorUid=auth.currentUser.uid;
    saving=true;
    try {
      await runTransaction(db,async transaction=>{
        const [entrySnap,runSnap,voidSnap]=await Promise.all([transaction.get(entryRef),transaction.get(runRef),transaction.get(voidRef)]);
        const referenceIndexSnap=referenceIndexRef?await transaction.get(referenceIndexRef):null;
        if(!entrySnap.exists()||entrySnap.data().recordType!=='payrollEntry') throw new Error('Payroll entry was not found. Refresh and try again.');
        if(!runSnap.exists()||runSnap.data().recordType!=='payrollRun'||runSnap.data().status!=='processed_unpaid') throw new Error('Only an approved payroll run can receive salary payments.');
        if(voidSnap.exists()) throw new Error('This payroll run has been voided. No payment can be recorded against it.');
        if(referenceIndexRef&&referenceIndexSnap?.exists()) throw new Error('This UTR / transaction reference is already used by another salary payment.');
        const current=entrySnap.data();
        const netPayable=round(num(current.netPayable));
        const oldPaid=round(num(current.paidAmount));
        const oldDue=round(current.balanceDue===undefined?netPayable-oldPaid:num(current.balanceDue));
        const runData=runSnap.data();
        const oldRunPaid=round(num(runData.paidAmount));
        const runNet=round(num(runData.totalNet));
        if(amount>oldDue+0.01) throw new Error(`The remaining employee balance is ${money(oldDue)}. The requested payment is higher.`);
        if(oldRunPaid+amount>runNet+0.01) throw new Error('This payment would exceed the payroll run net payable. Refresh and reconcile the run first.');
        const nextPaid=round(oldPaid+amount);
        const nextDue=round(Math.max(0,netPayable-nextPaid));
        const nextStatus=nextDue<=0.009?'paid':'partial';
        const nextRunPaid=round(oldRunPaid+amount);
        const nextRunDue=round(Math.max(0,runNet-nextRunPaid));
        transaction.update(entryRef,{
          paidAmount:nextPaid,
          balanceDue:nextDue,
          paymentStatus:nextStatus,
          lastPaymentId:paymentRef.id,
          updatedAt:serverTimestamp(),
          updatedBy:actorUid
        });
        transaction.update(runRef,{
          paidAmount:nextRunPaid,
          balanceDue:nextRunDue,
          paymentStatus:nextRunDue<=0.009?'paid':'partial',
          lastSalaryPaymentId:paymentRef.id,
          updatedAt:serverTimestamp(),
          updatedBy:actorUid
        });
        transaction.set(paymentRef,{
          recordType:'salaryPayment',
          payrollEntryId:entry.id,
          runId:entry.runId,
          runNo:entry.runNo,
          month:entry.month,
          employeeId:entry.employeeId,
          employeeCode:entry.employeeCode,
          employeeName:entry.employeeName,
          amount,
          paymentDate:salaryPaymentForm.paymentDate,
          paymentMode:salaryPaymentForm.paymentMode,
          testMode:Boolean(entry.testMode),
          reference:salaryPaymentForm.reference.trim(),
          referenceNormalized,
          referenceIndexId,
          notes:salaryPaymentForm.notes.trim(),
          createdAt:serverTimestamp(),
          createdBy:actorUid
        });
        if(referenceIndexRef) transaction.set(referenceIndexRef,{recordType:'salaryPaymentReference',referenceIndexId,referenceNormalized,paymentId:paymentRef.id,createdAt:serverTimestamp(),createdBy:actorUid});
      });
      notice=`Salary payment of ${money(amount)} recorded for ${entry.employeeName}.`;
      salaryPaymentForm=emptySalaryPayment();
      await load();
      activeTab='salaryPayments';
    } catch(e) { error=e instanceof Error?e.message:'Unable to record salary payment.'; }
    finally { saving=false; }
  }

  function selectSalaryPaymentEntry(id:string) {
    salaryPaymentForm={...salaryPaymentForm,payrollEntryId:id,amount:''};
  }

  async function reverseSalaryPayment(payment:SalaryPayment) {
    clearMessages();
    if(!db||!auth?.currentUser||!['super_admin','owner','hr'].includes(currentRole)) { error='Only Super Admin, Owner or HR can reverse a salary payment.';return; }
    const reason=reversalReason.trim();
    if(reason.length<8) { error='Enter a clear reversal reason of at least 8 characters.';return; }
    const firestore=db;
    const reversalRef=doc(firestore,'hrRecords',`salaryPaymentReversal_${payment.id}`);
    const paymentRef=doc(firestore,'hrRecords',payment.id);
    const entryRef=doc(firestore,'hrRecords',payment.payrollEntryId);
    const runRef=doc(firestore,'hrRecords',payment.runId);
    const actorUid=auth.currentUser.uid;
    saving=true;
    try {
      await runTransaction(firestore,async transaction=>{
        const [paymentSnap,reversalSnap,entrySnap,runSnap,voidSnap]=await Promise.all([transaction.get(paymentRef),transaction.get(reversalRef),transaction.get(entryRef),transaction.get(runRef),transaction.get(doc(firestore,'hrRecords',`payrollVoid_${payment.runId}`))]);
        if(!paymentSnap.exists()||paymentSnap.data().recordType!=='salaryPayment') throw new Error('Original salary payment was not found.');
        if(reversalSnap.exists()) throw new Error('This salary payment has already been reversed.');
        if(!entrySnap.exists()||!runSnap.exists()||entrySnap.data().recordType!=='payrollEntry'||runSnap.data().recordType!=='payrollRun') throw new Error('Linked payroll records are missing.');
        if(voidSnap.exists()) throw new Error('This payroll run is already voided.');
        const original=paymentSnap.data();
        const entry=entrySnap.data();
        const run=runSnap.data();
        const amount=round(num(original.amount));
        const entryPaid=round(num(entry.paidAmount));
        const runPaid=round(num(run.paidAmount));
        if(amount<=0||entryPaid+0.01<amount||runPaid+0.01<amount) throw new Error('The payment totals no longer match the payroll balances. Refresh and reconcile before reversing.');
        const nextEntryPaid=round(Math.max(0,entryPaid-amount));
        const nextRunPaid=round(Math.max(0,runPaid-amount));
        const entryDue=round(Math.max(0,num(entry.netPayable)-nextEntryPaid));
        const runDue=round(Math.max(0,num(run.totalNet)-nextRunPaid));
        transaction.update(entryRef,{paidAmount:nextEntryPaid,balanceDue:entryDue,paymentStatus:nextEntryPaid<=0.009?'unpaid':entryDue<=0.009?'paid':'partial',lastPaymentReversalId:reversalRef.id,updatedAt:serverTimestamp(),updatedBy:actorUid});
        transaction.update(runRef,{paidAmount:nextRunPaid,balanceDue:runDue,paymentStatus:nextRunPaid<=0.009?'unpaid':runDue<=0.009?'paid':'partial',lastPaymentReversalId:reversalRef.id,updatedAt:serverTimestamp(),updatedBy:actorUid});
        transaction.set(reversalRef,{recordType:'salaryPaymentReversal',paymentId:payment.id,payrollEntryId:payment.payrollEntryId,runId:payment.runId,runNo:payment.runNo,month:payment.month,employeeId:payment.employeeId,employeeCode:payment.employeeCode,employeeName:payment.employeeName,amount,reason,reversedAt:serverTimestamp(),reversedBy:actorUid,createdAt:serverTimestamp(),createdBy:actorUid});
      });
      reversalTarget=null;reversalReason='';notice=`Salary payment ${payment.id} reversed in WELLWITH OS. Original payment remains preserved. Verify the actual bank/UPI/cash refund separately.`;
      await load();activeTab='salaryPayments';
    } catch(e) { error=e instanceof Error?e.message:'Unable to reverse salary payment.'; }
    finally { saving=false; }
  }

  function exportSalaryPayments() {
    const rows=[['Payment date','Payroll month','Run','Employee ID','Employee','Amount','Mode','Reference','Notes','Status'],...salaryPayments.filter(p=>!voidedRunIds.has(p.runId)).map(p=>[p.paymentDate,p.month,p.runNo,p.employeeCode,p.employeeName,p.amount,p.paymentMode,p.reference,p.notes,salaryPaymentReversals.some(r=>r.paymentId===p.id)?'Reversed':'Recorded'])];
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`wellwith-salary-payments-${today()}.csv`;a.click();URL.revokeObjectURL(url);
  }

  function exportPayroll() {
    const rows=[['Month','Run','Employee ID','Employee','Department','Monthly gross','Paid days','Payable gross','Deductions','Net payable','Payment status'],...payrollEntries.map(p=>[p.month,p.runNo,p.employeeCode,p.employeeName,p.department,p.monthlyGross,p.paidDays,p.payableGross,p.deductions,p.netPayable,voidedRunIds.has(p.runId)?'voided':p.paymentStatus])];
    const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`wellwith-payroll-${today()}.csv`;a.click();URL.revokeObjectURL(url);
  }

  function printPayslip() { if(!selectedPayslip)return; if(voidedRunIds.has(selectedPayslip.runId)){error='This payslip belongs to a voided payroll run and cannot be printed as a valid payslip.';return;} window.print(); }
  if(auth) observeComponentAuth(auth,()=>void load());
  else { loading=false;error='Firebase Authentication is not configured.'; }
  async function loadReconciliationData() {
    if(!db||!authorized)return;
    try {
      const importsSnap=await getDocs(query(collection(db,'salaryStatementImports'),orderBy('createdAt','desc'),limit(10)));
      statementImports=importsSnap.docs.map(d=>({id:d.id,...d.data()} as StatementImport));
      const latest=statementImports[0];
      if(!latest){statementLines=[];return;}
      const rowsSnap=await getDocs(query(collection(db,'salaryStatementImports',latest.id,'rows'),orderBy('transactionDate','desc'),limit(100)));
      statementLines=rowsSnap.docs.map(d=>({id:d.id,...d.data()} as StatementLine));
    } catch(e) { error=e instanceof Error?e.message:'Unable to load salary reconciliation history.'; }
  }

  const normalizeReference = (value:string) => value.toUpperCase().replace(/[^A-Z0-9]/g,'');
  function parseStatementCsv(text:string):string[][] {
    const rows:string[][]=[];let row:string[]=[];let cell='';let quoted=false;
    for(let i=0;i<text.length;i++) { const ch=text[i]; if(ch==='"') { if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted; } else if(ch===','&&!quoted){row.push(cell.trim());cell='';} else if((ch==='\n'||ch==='\r')&&!quoted){ if(ch==='\r'&&text[i+1]==='\n')i++;row.push(cell.trim());cell='';if(row.some(v=>v!==''))rows.push(row);row=[];} else cell+=ch; }
    if(cell.length||row.length){row.push(cell.trim());if(row.some(v=>v!==''))rows.push(row);} return rows;
  }
  function parseStatementDate(raw:string):string {
    const v=raw.trim(); if(/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const m=v.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/); if(m) return `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;
    const d=new Date(v); return Number.isNaN(d.getTime())?'':`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  async function prepareStatementImport(event:Event) {
    clearMessages();statementDraft=[];statementFileName='';
    const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];if(!file)return;
    if(!file.name.toLowerCase().endsWith('.csv')){error='Please upload a CSV bank/UPI statement.';input.value='';return;}
    try {
      const raw=parseStatementCsv(await file.text());if(raw.length<2)throw new Error('The CSV has no transaction rows.');
      const headers=raw[0].map(h=>h.toLowerCase().replace(/[^a-z0-9]/g,''));
      const find=(names:string[])=>headers.findIndex(h=>names.includes(h));
      const dateCol=find(['date','transactiondate','valuedate','txndate']);
      const refCol=find(['utr','utrno','transactionid','transactionreference','reference','refno','bankreference','upiid']);
      let amountCol=find(['debit','debitamount','withdrawal','withdrawalamount']);if(amountCol<0)amountCol=find(['amount','transactionamount']);
      const descCol=find(['description','narration','remarks','particulars','details']);
      const directionCol=find(['drcr','debitcredit','debitcreditindicator']);
      if(dateCol<0||refCol<0||amountCol<0)throw new Error('Required CSV columns not detected. Include Date, UTR/Reference and Amount headers.');
      const source=raw.slice(1).filter(r=>r.some(v=>v.trim()));if(source.length>400)throw new Error('Maximum 400 transaction rows per import. Split larger statements into separate CSV files.');
      const candidates=source.map((r,index)=>({r,index})).filter(({r})=>(directionCol<0||/^(dr|debit|withdrawal)$/.test((r[directionCol]??'').toLowerCase().replace(/[^a-z]/g,'')))&&(r[amountCol]??'').trim()!==''&&(Number((r[amountCol]??'').replace(/[₹,\s]/g,'').replace(/[()]/g,''))||0)!==0).map(({r,index})=>{const reference=(r[refCol]??'').trim();const referenceNormalized=normalizeReference(reference);const amountText=(r[amountCol]??'').replace(/[₹,\s]/g,'').replace(/[()]/g,'');const amount=Number(amountText);const transactionDate=parseStatementDate(r[dateCol]??'');if(!referenceNormalized||reference.length>120||!transactionDate||!Number.isFinite(amount)||amount===0)throw new Error(`Invalid date, reference or amount on CSV row ${index+2}. Reference must be 1–120 characters.`);return {transactionDate,reference,referenceNormalized,amount:round(Math.abs(amount)),description:descCol>=0?(r[descCol]??'').slice(0,300):''};});
      if(!candidates.length)throw new Error('No non-zero debit transactions were found in the selected amount column.');
      const counts=new Map<string,number>();for(const r of candidates)counts.set(r.referenceNormalized,(counts.get(r.referenceNormalized)??0)+1);
      const paymentMap=new Map<string,SalaryPayment[]>();for(const p of salaryPayments.filter(p=>!p.testMode&&!voidedRunIds.has(p.runId)&&!salaryPaymentReversals.some(x=>x.paymentId===p.id)&&p.paymentMode!=='Cash')){const key=normalizeReference(p.reference);if(!key)continue;paymentMap.set(key,[...(paymentMap.get(key)??[]),p]);}
      const drafts:ParsedStatementRow[]=candidates.map(r=>{const internal=paymentMap.get(r.referenceNormalized)??[];let reconciliationStatus:ParsedStatementRow['reconciliationStatus']='unmatched';let matchedPaymentId='';let matchedEmployeeName='';if((counts.get(r.referenceNormalized)??0)>1)reconciliationStatus='duplicate_statement';else if(internal.length>1)reconciliationStatus='duplicate_internal';else if(internal.length===1){const p=internal[0];matchedPaymentId=p.id;matchedEmployeeName=p.employeeName;if(Math.abs(p.amount-r.amount)>0.01)reconciliationStatus='amount_mismatch';else{const diff=Math.abs(Date.parse(`${p.paymentDate}T00:00:00Z`)-Date.parse(`${r.transactionDate}T00:00:00Z`))/86400000;reconciliationStatus=diff>3?'date_mismatch':'matched';}}return {...r,reconciliationStatus,matchedPaymentId,matchedEmployeeName};});
      statementDraft=drafts;statementFileName=file.name;notice=`Prepared ${drafts.length} statement rows. Review the match summary before saving.`;
    } catch(e){error=e instanceof Error?e.message:'Unable to read this statement CSV.';} finally{input.value='';}
  }
  const statementDraftSummary = $derived({matched:statementDraft.filter(r=>r.reconciliationStatus==='matched').length,mismatch:statementDraft.filter(r=>['amount_mismatch','date_mismatch'].includes(r.reconciliationStatus)).length,duplicates:statementDraft.filter(r=>['duplicate_statement','duplicate_internal'].includes(r.reconciliationStatus)).length,unmatched:statementDraft.filter(r=>r.reconciliationStatus==='unmatched').length});
  async function saveStatementImport() {
    clearMessages();if(!db||!auth?.currentUser||!authorized||!['super_admin','owner','hr'].includes(currentRole)){error='Only HR, Owner and Super Admin can import salary statements.';return;}if(!statementDraft.length){error='Prepare a CSV statement before saving.';return;}
    statementImportBusy=true;
    try {const batchRef=doc(collection(db,'salaryStatementImports'));const actorUid=auth.currentUser.uid;const wb=writeBatch(db);wb.set(batchRef,{recordType:'salaryStatementImport',fileName:statementFileName.slice(0,200),rowCount:statementDraft.length,matchedCount:statementDraftSummary.matched,mismatchCount:statementDraftSummary.mismatch,duplicateCount:statementDraftSummary.duplicates,unmatchedCount:statementDraftSummary.unmatched,createdAt:serverTimestamp(),createdBy:actorUid});for(const r of statementDraft){const lineRef=doc(collection(db,'salaryStatementImports',batchRef.id,'rows'));wb.set(lineRef,{recordType:'salaryStatementLine',batchId:batchRef.id,transactionDate:r.transactionDate,reference:r.reference.slice(0,120),referenceNormalized:r.referenceNormalized,amount:r.amount,description:r.description,reconciliationStatus:r.reconciliationStatus,matchedPaymentId:r.matchedPaymentId,matchedEmployeeName:r.matchedEmployeeName,createdAt:serverTimestamp(),createdBy:actorUid});}await wb.commit();notice=`Imported ${statementDraft.length} statement rows. Matched ${statementDraftSummary.matched}; mismatches ${statementDraftSummary.mismatch}; duplicates ${statementDraftSummary.duplicates}; unmatched ${statementDraftSummary.unmatched}.`;statementDraft=[];statementFileName='';await loadReconciliationData();activeTab='reconciliation';}
    catch(e){error=e instanceof Error?e.message:'Unable to save statement import.';}finally{statementImportBusy=false;}
  }

  import './HrPayroll.css';
</script>
<svelte:head><title>HR & Payroll · WELLWITH OS</title></svelte:head>
<div class="hr-payroll-module">
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>HR & Payroll</h1><p class="muted">Employee records, attendance, monthly payroll and printable payslips.</p></div><div class="head-actions"><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button><button class="primary" onclick={openNewEmployee}>＋ Add employee</button></div></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading employee and payroll records…</div>{:else if !authorized}<div class="panel empty">HR & Payroll access unavailable. Check your assigned role and Firestore permissions.</div>{:else}
{#if activeTab!=='dashboard'}
<div class="stats">
  <div class="stat"><span>Active employees</span><strong>{activeEmployees.length}</strong></div>
  <div class="stat"><span>Attendance records · {payrollMonth}</span><strong>{currentMonthAttendanceCount}</strong></div>
  <div class="stat"><span>Active payroll runs</span><strong>{activePayrollRuns.length}</strong></div>
  <div class="stat"><span>Salary balance payable</span><strong>{money(unpaidPayrollBalance)}</strong></div>
</div>
{/if}
<div class="tabs">
  <button class:active={activeTab==='dashboard'} onclick={()=>{activeTab='dashboard';clearMessages();}}>Overview</button>
  <button class:active={activeTab==='employees'} onclick={()=>{activeTab='employees';clearMessages();}}>Employees</button>
  <button class:active={activeTab==='attendance'} onclick={()=>{activeTab='attendance';clearMessages();}}>Attendance</button>
  <button class:active={activeTab==='payroll'} onclick={()=>{activeTab='payroll';clearMessages();}}>Payroll</button>
  <button class:active={activeTab==='salaryPayments'} onclick={()=>{activeTab='salaryPayments';clearMessages();}}>Salary payments</button>
  <button class:active={activeTab==='reconciliation'} onclick={()=>{activeTab='reconciliation';clearMessages();void loadReconciliationData();}}>Bank reconciliation</button>
  <button class:active={activeTab==='payslips'} onclick={()=>{activeTab='payslips';clearMessages();}}>Payslips</button>
</div>


{#if activeTab==='dashboard'}
  <section class="hr-overview-hero">
    <div class="hr-overview-copy">
      <span class="hr-overview-kicker">PEOPLE OPERATIONS</span>
      <h2>Your team, at a glance.</h2>
      <p>Monitor attendance, keep employee records current and stay ahead of payroll actions.</p>
      <div class="hr-overview-date">Today · {new Date().toLocaleDateString('en-IN',{weekday:'long',day:'2-digit',month:'long',year:'numeric'})}</div>
    </div>
    <div class="hr-overview-mark" aria-hidden="true"><span>W</span><small>PEOPLE</small></div>
  </section>
  <section class="hr-overview-grid" aria-label="Today's workforce summary">
    <article class="hr-overview-card hr-overview-card-primary">
      <div class="hr-overview-card-top"><span>Attendance marked today</span><span class="hr-overview-icon">◷</span></div>
      <strong>{todayAttendance.length}<small> / {activeEmployees.length}</small></strong>
      <div class="hr-progress"><span style="width: {todayAttendanceCoverage}%"></span></div>
      <p>{todayAttendanceCoverage}% of active team records captured</p>
    </article>
    <article class="hr-overview-card">
      <div class="hr-overview-card-top"><span>Present today</span><span class="hr-overview-icon">✓</span></div>
      <strong>{todayPresentCount}</strong><p>Employees marked present</p>
    </article>
    <article class="hr-overview-card">
      <div class="hr-overview-card-top"><span>Attendance exceptions</span><span class="hr-overview-icon">!</span></div>
      <strong>{todayExceptionCount}</strong><p>Absent, half-day or unpaid leave</p>
    </article>
    <article class="hr-overview-card">
      <div class="hr-overview-card-top"><span>Payroll awaiting review</span><span class="hr-overview-icon">₹</span></div>
      <strong>{pendingPayrollApprovals.length}</strong><p>{money(pendingPayrollApprovalValue)} pending approval</p>
    </article>
  </section>
  <div class="hr-overview-columns">
    <section class="hr-overview-panel">
      <div class="hr-overview-section-head">
        <div><span class="hr-overview-eyebrow">LIVE ACTIVITY</span><h2>Today's attendance</h2><p>Latest attendance records for {fmtDate(today())}.</p></div>
        <button class="hr-overview-link" onclick={()=>activeTab='attendance'}>View attendance →</button>
      </div>
      {#if recentTodayAttendance.length}
        <div class="hr-activity-list">
          {#each recentTodayAttendance as a (a.id)}
            <div class="hr-activity-row">
              <span class="hr-avatar">{a.employeeName.trim().split(/\s+/).slice(0,2).map(n=>n[0]??'').join('').toUpperCase()||'—'}</span>
              <div class="hr-activity-person"><b>{a.employeeName}</b><small>{a.employeeCode} · {a.checkIn||'No check-in'}{a.checkOut?' – '+a.checkOut:''}</small></div>
              <span class:hr-status-warning={['Absent','Unpaid leave','Half day'].includes(a.status)} class="hr-activity-status">{a.status}</span>
            </div>
          {/each}
        </div>
      {:else}
        <div class="hr-overview-empty"><span>◷</span><b>No attendance records yet today</b><small>Records from staff punches and HR entries will appear here.</small><button onclick={()=>activeTab='attendance'}>Open attendance</button></div>
      {/if}
    </section>
    <section class="hr-overview-panel">
      <div class="hr-overview-section-head"><div><span class="hr-overview-eyebrow">ACTION CENTRE</span><h2>Needs your attention</h2><p>Items that may need an HR follow-up.</p></div></div>
      <div class="hr-attention-list">
        {#if pendingPayrollApprovals.length}
          <button class="hr-attention-item" onclick={()=>activeTab='payroll'}><span class="hr-attention-symbol">₹</span><span><b>{pendingPayrollApprovals.length} payroll run(s) awaiting approval</b><small>{money(pendingPayrollApprovalValue)} total net payroll</small></span><span class="hr-attention-arrow">→</span></button>
        {/if}
        {#if openLunchSessionsToday.length}
          <button class="hr-attention-item" onclick={()=>activeTab='attendance'}><span class="hr-attention-symbol">◷</span><span><b>{openLunchSessionsToday.length} open lunch break(s)</b><small>Review today's unfinished staff break sessions</small></span><span class="hr-attention-arrow">→</span></button>
        {/if}
        {#if unlinkedStaffAccounts.length}
          <button class="hr-attention-item" onclick={()=>activeTab='employees'}><span class="hr-attention-symbol">＋</span><span><b>{unlinkedStaffAccounts.length} staff login(s) not linked</b><small>Complete employee setup and account mapping</small></span><span class="hr-attention-arrow">→</span></button>
        {/if}
        {#if !pendingPayrollApprovals.length&&!openLunchSessionsToday.length&&!unlinkedStaffAccounts.length}
          <div class="hr-overview-empty hr-overview-empty-compact"><span>✓</span><b>You're all caught up</b><small>No pending HR actions were detected in the loaded records.</small></div>
        {/if}
      </div>
    </section>
  </div>
  <section class="hr-overview-panel hr-overview-quick-panel">
    <div class="hr-overview-section-head"><div><span class="hr-overview-eyebrow">WORKSPACE</span><h2>Quick actions</h2><p>Jump directly to the task you need.</p></div></div>
    <div class="hr-quick-actions">
      <button class="hr-quick-action" onclick={openNewEmployee}><span class="hr-quick-icon">＋</span><b>Add employee</b><small>Create an employee profile</small><span class="hr-quick-arrow">↗</span></button>
      <button class="hr-quick-action" onclick={()=>activeTab='attendance'}><span class="hr-quick-icon">◷</span><b>Manage attendance</b><small>Review punches and exceptions</small><span class="hr-quick-arrow">↗</span></button>
      <button class="hr-quick-action" onclick={()=>activeTab='payroll'}><span class="hr-quick-icon">₹</span><b>Open payroll</b><small>Prepare and review salary runs</small><span class="hr-quick-arrow">↗</span></button>
      <button class="hr-quick-action" onclick={()=>activeTab='payslips'}><span class="hr-quick-icon">▤</span><b>View payslips</b><small>Find and print salary slips</small><span class="hr-quick-arrow">↗</span></button>
    </div>
  </section>
{:else if activeTab==='employees'}
  {#if showEmployeeForm}
    <section class="panel form-panel">
      <div class="panel-title"><div><h2>{editingEmployeeId?'Edit employee':importingAuthUid?'Import existing staff account':'Add employee'}</h2><p>{importingAuthUid?'Complete the HR details. The existing login will be linked without creating another account.':'Maintain the employee master and fixed monthly salary components.'}</p></div><button class="text-button" onclick={()=>showEmployeeForm=false}>Close</button></div>
      <div class="form-grid">
        <label>Employee name *<input bind:value={employeeForm.name} placeholder="Full name"/></label>
        <label>Mobile number *<input bind:value={employeeForm.mobile} placeholder="10-digit mobile" maxlength="15"/></label>
        <label>Email<input type="email" bind:value={employeeForm.email} placeholder="Optional"/></label>
        <label>Designation *<input bind:value={employeeForm.designation} placeholder="Store executive / manager"/></label>
        <label>Department<select bind:value={employeeForm.department}>{#each departments as d}<option>{d}</option>{/each}</select></label>
        <label>Employment type<select bind:value={employeeForm.employmentType}><option>Full-time</option><option>Part-time</option><option>Contract</option><option>Intern</option></select></label>
        <label>Joining date *<input type="date" bind:value={employeeForm.joiningDate}/></label>
        <label>Status<select bind:value={employeeForm.status}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>
      <h3 class="subhead">Fixed monthly salary components (₹)</h3>
      <div class="form-grid salary-grid">
        <label>Basic salary *<input type="number" min="0" step="0.01" bind:value={employeeForm.basicSalary}/></label>
        <label>HRA<input type="number" min="0" step="0.01" bind:value={employeeForm.hra}/></label>
        <label>Fixed allowance<input type="number" min="0" step="0.01" bind:value={employeeForm.fixedAllowance}/></label>
        <label>Other allowance<input type="number" min="0" step="0.01" bind:value={employeeForm.otherAllowance}/></label>
        <label>Lunch allowance (minutes)<input type="number" min="0" max="1440" step="1" bind:value={employeeForm.lunchAllowanceMinutes}/><small>Enter any duration in minutes. Example: 180 = 3 hours.</small></label>
         <label class="check-label"><input type="checkbox" bind:checked={employeeForm.gpsRequired}/> GPS required for check-in and check-out<small>Turn off for exhibition staff who can punch in from any location.</small></label>
      </div>
      <div class="salary-preview"><span>Monthly gross salary</span><strong>{money(num(employeeForm.basicSalary)+num(employeeForm.hra)+num(employeeForm.fixedAllowance)+num(employeeForm.otherAllowance))}</strong></div>
      <div class="form-actions"><button class="secondary" onclick={()=>showEmployeeForm=false}>Cancel</button><button class="primary" onclick={saveEmployee} disabled={saving}>{saving?'Saving…':'Save employee'}</button></div>
    </section>
  {/if}
  {#if !showEmployeeForm && unlinkedStaffAccounts.length>0}
    <section class="panel import-panel">
      <div class="panel-title"><div><h2>Existing staff accounts</h2><p>Import a registered login into HR. This does not create or change the user's login.</p></div><span class="counter">{unlinkedStaffAccounts.length} available</span></div>
      {#each unlinkedStaffAccounts as account (account.uid)}
        <div class="import-row"><div><b>{account.displayName}</b><small>{account.email||'No email'} · {account.mobile||'Mobile not set'} · {account.role.replaceAll('_',' ')}</small></div><button class="text-button" onclick={()=>openImportEmployee(account)}>Set up HR record</button></div>
      {/each}
    </section>
  {/if}
  <section class="employee-directory">
     <div class="employee-directory-heading">
       <div><span class="employee-kicker">PEOPLE DIRECTORY</span><h2>Employee management</h2><p>Employee profiles, employment details and staff account access in one place.</p></div>
       <button class="primary" onclick={openNewEmployee}>＋ Add employee</button>
     </div>
     <div class="employee-summary">
       <article><span>Total employees</span><strong>{employeeDirectoryStats.total}</strong><small>All employee records</small></article>
       <article><span>Active</span><strong>{employeeDirectoryStats.active}</strong><small>Included in active workforce</small></article>
       <article><span>Inactive</span><strong>{employeeDirectoryStats.inactive}</strong><small>Historical employee records</small></article>
       <article><span>Login linked</span><strong>{employeeDirectoryStats.linked}</strong><small>{Math.max(0,employeeDirectoryStats.total-employeeDirectoryStats.linked)} without linked login</small></article>
     </div>
     <div class="employee-directory-tools">
       <label class="employee-search"><span>⌕</span><input bind:value={employeeSearch} placeholder="Search name, employee ID, mobile, email or role…"/></label>
       <label class="employee-filter"><span>Status</span><select bind:value={employeeStatusFilter}><option value="all">All employees</option><option value="active">Active only</option><option value="inactive">Inactive only</option></select></label>
       <span class="employee-result-count">Showing {filteredEmployees.length} of {employees.length}</span>
     </div>
     {#if filteredEmployees.length}
       <div class="employee-card-grid">
         {#each filteredEmployees as e (e.id)}
           <article class="employee-profile-card">
             <div class="employee-profile-top">
               <div class="employee-identity">
                 <span class="employee-avatar">{e.name.trim().split(/\s+/).slice(0,2).map(n=>n[0]??'').join('').toUpperCase()||'—'}</span>
                 <div><span class="employee-code">{e.employeeCode||'Employee'}</span><h3>{e.name}</h3><p>{e.designation||'Designation not set'} · {e.department}</p></div>
               </div>
               <span class:inactive={e.status==='inactive'} class="employee-status">{e.status==='active'?'Active':'Inactive'}</span>
             </div>
             <div class="employee-contact-grid">
               <div><small>Mobile</small><b>{e.mobile||'Not added'}</b></div>
               <div><small>Email</small><b>{e.email||'Not added'}</b></div>
               <div><small>Joined</small><b>{fmtDate(e.joiningDate)}</b></div>
               <div><small>Employment</small><b>{e.employmentType||'Not set'}</b></div>
             </div>
             <div class="employee-facts">
               <div><small>Monthly gross</small><b>{money(monthlyGross(e))}</b></div>
               <div><small>Lunch allowance</small><b>{e.lunchAllowanceMinutes} min</b></div>
               <div><small>GPS attendance</small><b>{e.gpsRequired===false?'Not required':'Required'}</b></div>
             </div>
             <div class="employee-account">
               <div class="employee-account-heading"><span>Staff login</span><b class:linked={!!e.linkedAuthUid}>{e.linkedAuthUid?'Linked':'Not linked'}</b></div>
               <div class="link-control">
                 <select aria-label={`Staff login for ${e.name}`} value={employeeLinkDrafts[e.id]??e.linkedAuthUid} onchange={(event)=>employeeLinkDrafts={...employeeLinkDrafts,[e.id]:event.currentTarget.value}}>
                   <option value="">Not linked</option>
                   {#if e.linkedAuthUid&&!crmTelecallerAccounts.some(a=>a.uid===e.linkedAuthUid)}<option value={e.linkedAuthUid} disabled>Previously linked account (inactive or role changed)</option>{/if}
                   {#each crmTelecallerAccounts as account (account.uid)}<option value={account.uid}>{account.displayName}{account.email?` · ${account.email}`:''} · {account.role}</option>{/each}
                 </select>
                 <button class="text-button" onclick={()=>saveEmployeeCrmLink(e)} disabled={savingEmployeeLink===e.id||(employeeLinkDrafts[e.id]??e.linkedAuthUid)===e.linkedAuthUid}>{savingEmployeeLink===e.id?'Saving…':'Save login link'}</button>
               </div>
               {#if e.linkedAuthUid}<small class="employee-uid">UID: {e.linkedAuthUid}</small>{:else}<small class="employee-uid">Link only after verifying the active staff login.</small>{/if}
             </div>
             <div class="employee-card-actions"><button class="secondary" onclick={()=>openEditEmployee(e)}>Edit employee profile</button></div>
           </article>
         {/each}
       </div>
     {:else}
       <div class="employee-directory-empty"><span>⌕</span><b>{employees.length?'No matching employees':'No employee records yet'}</b><p>{employees.length?'Try another search term or change the status filter.':'Add an employee or import an existing staff login to build the directory.'}</p>{#if !employees.length}<button class="primary" onclick={openNewEmployee}>＋ Add first employee</button>{/if}</div>
     {/if}
   </section>
{:else if activeTab==='attendance'}
  <section class="attendance-command">
    <div class="attendance-command-heading">
      <div><span class="attendance-kicker">WORKFORCE OPERATIONS</span><h2>Attendance management</h2><p>Daily attendance, punch records and lunch exceptions in one place.</p></div>
      <span class="attendance-date-chip">{new Date().toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</span>
    </div>
    <div class="attendance-summary-grid">
      <article><span>Active employees</span><strong>{activeEmployees.length}</strong><small>Current workforce</small></article>
      <article><span>Attendance marked</span><strong>{todayAttendance.length}</strong><small>Records for today</small></article>
      <article><span>Present today</span><strong>{todayPresentCount}</strong><small>Marked present</small></article>
      <article class="attention"><span>Attendance exceptions</span><strong>{todayExceptionCount}</strong><small>Absent, unpaid leave or half day</small></article>
      <article><span>Coverage</span><strong>{todayAttendanceCoverage}%</strong><small>Of active employees</small></article>
    </div>
    <div class="attendance-command-note"><span>i</span><p>Unmarked employees are not automatically treated as present. Review missing records before payroll sign-off.</p></div>
  </section>
  <section class="panel form-panel attendance-config-panel">
    <div class="panel-title"><div><h2>Store GPS attendance area</h2><p>Configure the store coordinates and permitted radius for employees whose profiles require GPS.</p></div><span class="attendance-config-badge">GPS SETTINGS</span></div>
    <div class="form-actions"><button class="secondary" onclick={fetchCurrentStoreLocation} disabled={locatingStore}>{locatingStore?'Fetching location…':'◎ Fetch current GPS coordinates'}</button></div>
    <div class="form-grid"><label>Latitude<input type="number" step="any" bind:value={geoLatitude} placeholder="e.g. 12.87"/></label><label>Longitude<input type="number" step="any" bind:value={geoLongitude} placeholder="e.g. 74.84"/></label><label>Allowed radius (metres)<input type="number" min="25" max="2000" bind:value={geoRadius}/></label></div>
    {#if geoLocationMessage}<p class="footnote" role="status">{geoLocationMessage}{#if geoLocationAccuracy!==null} GPS accuracy: approximately {geoLocationAccuracy} metres.{/if}</p>{/if}
    <div class="form-actions"><button class="primary" onclick={saveAttendanceGeofence} disabled={savingGeofence}>{savingGeofence?'Saving…':'Save GPS area'}</button></div>
    <p class="footnote">GPS is checked at punch time. Device-side distance checks can be spoofed; this is not tamper-proof location verification.</p>
  </section>
  <section class="panel form-panel">
    <div class="panel-title"><div><h2>Mark or correct attendance</h2><p>One record per employee per date. Saved-record changes require a reason and create an immutable audit entry.</p></div></div>
    <div class="form-grid">
      <label>Employee *<select bind:value={attendanceForm.employeeId}><option value="">Select employee</option>{#each activeEmployees as e}<option value={e.id}>{e.employeeCode} · {e.name}</option>{/each}</select></label>
      <label>Date *<input type="date" bind:value={attendanceForm.date}/></label>
      <label>Attendance status *<select bind:value={attendanceForm.status}>{#each attendanceStatuses as status}<option>{status}</option>{/each}</select></label>
      <label>Check-in<input type="time" bind:value={attendanceForm.checkIn}/></label>
      <label>Check-out<input type="time" bind:value={attendanceForm.checkOut}/></label>
      <label>Remarks<input bind:value={attendanceForm.remarks} placeholder="Optional note"/></label>
    </div>
    <div class="form-actions"><button class="secondary" onclick={()=>{attendanceForm=emptyAttendance();attendanceForm.employeeId=activeEmployees[0]?.id??'';selectedAttendanceId='';}}>Clear</button><button class="primary" onclick={saveAttendance} disabled={saving||!activeEmployees.length}>{saving?'Saving…':'Save attendance'}</button></div>
  </section>
  <section class="panel register-panel">
    <div class="panel-title"><div><h2>Attendance register</h2><p>Monthly employee attendance and punch-time history.</p></div><label class="inline-month">Month<input type="month" bind:value={payrollMonth} onchange={()=>{payrollPreview=[];attendanceReviewAcknowledged=false;attendanceReviewNote='';}}/></label></div>
    <div class="attendance-register-meta"><span>{attendanceForMonth.length} attendance record(s)</span><span>{new Set(attendanceForMonth.map(row=>row.employeeId)).size} employee(s) represented</span></div>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Employee</th><th>Status</th><th>Check-in</th><th>Check-out</th><th>Remarks / audit</th><th></th></tr></thead><tbody>
      {#each attendanceForMonth as a (a.id)}<tr><td>{fmtDate(a.date)}</td><td><b>{a.employeeName}</b><small>{a.employeeCode}</small></td><td><span class="status">{a.status}</span></td><td>{a.checkIn||'—'}</td><td>{a.checkOut||'—'}</td><td>{a.remarks||'—'}{#if attendanceCorrectionCounts[a.id]}<small>{attendanceCorrectionCounts[a.id]} audited correction(s)</small>{/if}</td><td><button class="text-button" onclick={()=>editAttendance(a)}>Edit</button></td></tr>
      {:else}<tr><td colspan="7" class="empty-cell">No attendance records for {payrollMonth}.</td></tr>{/each}
    </tbody></table></div>
  </section>
  <section class="panel register-panel">
    <div class="panel-title"><div><h2>Lunch reconciliation</h2><p>Review unfinished or over-allowance breaks before monthly payroll sign-off.</p></div><span class="counter">{lunchExceptionsForMonth.length} exception(s)</span></div>
    <div class="attendance-lunch-summary"><div><strong>{lunchSessionsForMonth.length}</strong><span>Total sessions</span></div><div><strong>{openLunchSessionsToday.length}</strong><span>Open today</span></div><div><strong>{lunchExceptionsForMonth.length}</strong><span>Needs review</span></div></div>
    <div class="callout warning">Lunch duration is an operational review signal only. It does not automatically change attendance status, paid days, salary or deductions. Use Lunch Corrections for timestamp amendments.</div>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Employee</th><th>Lunch start</th><th>Lunch end</th><th>Duration</th><th>Allowance</th><th>Review</th><th>Correction</th></tr></thead><tbody>
      {#each lunchSessionsForMonth as lunch (lunch.id)}
        {@const duration=lunchDuration(lunch)}
        <tr><td>{fmtDate(lunch.date)}</td><td><b>{lunch.employeeName}</b></td><td>{lunchClock(lunch.lunchStartedAt)}</td><td>{lunchClock(lunch.lunchEndedAt)}</td><td>{duration===null?'—':`${Math.floor(duration/60)}h ${duration%60}m`}</td><td>{lunch.allowanceMinutes} min</td><td><span class:inactive={lunch.status==='on_break'} class="status">{lunch.status==='on_break'?'Still open':duration!==null&&duration>lunch.allowanceMinutes?'Over allowance':'Within allowance'}</span></td><td>{lunch.lastCorrectionId?'Corrected':'—'}</td></tr>
      {:else}<tr><td colspan="8" class="empty-cell">No lunch sessions recorded for {payrollMonth}.</td></tr>{/each}
    </tbody></table></div>
  </section>
{:else if activeTab==='payroll'}
  <div class="payroll-command">
    <div class="payroll-command-heading"><div><span class="payroll-kicker">MONTH-END CONTROL CENTRE</span><h2>Payroll & salary processing</h2><p>Prepare, review, approve and track employee salary disbursements.</p></div><div class="payroll-period-chip">{payrollMonth}</div></div>
    <div class="payroll-summary-grid">
      <article><span>Awaiting approval</span><strong>{pendingPayrollApprovals.length}</strong><small>{money(pendingPayrollApprovalValue)} under review</small></article>
      <article><span>Active payroll runs</span><strong>{activePayrollRuns.length}</strong><small>Processed payroll periods</small></article>
      <article><span>Salary disbursed</span><strong>{money(totalSalaryDisbursed)}</strong><small>Recorded non-test payments</small></article>
      <article class="payroll-summary-attention"><span>Outstanding balance</span><strong>{money(unpaidPayrollBalance)}</strong><small>Approved salary still payable</small></article>
    </div>
  </div>
  <section class="panel form-panel payroll-setup-panel">
    <div class="panel-title"><div><h2>Prepare monthly payroll</h2><p>Calendar-day proration from joining date. Only explicit attendance records count as paid days.</p></div><label class="inline-month">Payroll month<input type="month" bind:value={payrollMonth} onchange={()=>{payrollPreview=[];attendanceReviewAcknowledged=false;attendanceReviewNote='';}}/></label></div>
    <label class="test-mode-toggle"><input type="checkbox" bind:checked={testPayrollMode} onchange={()=>{payrollPreview=[];attendanceReviewAcknowledged=false;attendanceReviewNote='';}}/><span><b>Development test mode</b><small>Allows a current open-month test run using attendance recorded through today. Run numbers and salary payment entries are marked TEST. Do not use for actual payroll.</small></span></label>
    <div class="callout warning"><b>Attendance period sign-off:</b> {#if attendancePeriodSignoff}Signed off through {attendancePeriodSignoff.reviewedThrough} for {payrollMonth}.{:else}Not signed off. Complete Attendance Period Review before submitting payroll.{/if}</div>
    <div class="callout warning"><b>Payroll control:</b> Present, paid leave, weekly off and holiday count as 1 paid day; half day counts as 0.5; unpaid leave and absence count as 0. Unmarked dates are not assumed present. {testPayrollMode?'Test mode permits a clearly labelled test payroll for the open month, using attendance saved only through today.':'Every eligible calendar date through month-end must have an attendance record, and payroll can be processed only after month close.'} PF, ESI, TDS and professional tax are not auto-calculated.</div>
    <div class="form-actions left-actions"><button class="primary" onclick={preparePayroll} disabled={!activeEmployees.length}>Calculate payroll preview</button></div>
  </section>
  {#if payrollPreview.length}
    <section class="panel register-panel payroll-preview-panel">
      <div class="panel-title"><div><h2>Payroll preview · {payrollMonth}</h2><p>{previewMonthDays} calendar days · {payrollPreview.length} active employee(s). Joining-date proration and attendance coverage are shown below.</p></div></div>
      <div class="table-wrap"><table class="pay-table"><thead><tr><th>Employee</th><th>Joining date</th><th>Eligible dates</th><th>Attendance coverage</th><th>Paid days</th><th>Payable gross</th><th>Other deductions (₹)</th><th>Net payable</th></tr></thead><tbody>
        {#each payrollPreview as row (row.employee.id)}<tr><td><b>{row.employee.name}</b><small>{row.employee.employeeCode}</small></td><td>{fmtDate(row.employee.joiningDate)}</td><td>{row.eligibleCalendarDays}<small>{fmtDate(row.periodStart)} – {fmtDate(row.periodEnd)}</small></td><td>{row.attendanceCount}/{row.eligibleCalendarDays}<small>{row.missingAttendanceDays} date(s) unmarked</small></td><td><b>{row.paidDays}</b><small>From saved attendance only</small></td><td>{money(payableGross(row))}</td><td><input class="small-number" type="number" min="0" step="0.01" bind:value={row.deductions}/></td><td class="amount">{money(payableGross(row)-num(row.deductions))}</td></tr>{/each}
      </tbody></table></div>
      {#if previewMissingAttendance>0}<div class="callout warning">Payroll blocked: {previewMissingAttendance} eligible calendar date(s) do not have attendance records. Unmarked dates receive 0 paid days. Record each date as Present, Half day, Paid leave, Unpaid leave, Absent, Weekly off or Holiday.</div>{:else if payrollMonth===monthNow() && testPayrollMode}<div class="callout warning"><b>TEST PAYROLL:</b> This is a provisional current-month run based only on attendance saved through today. It will be marked TEST in the payroll register and will not represent a completed monthly payroll.</div>{:else if payrollMonth>=monthNow()}<div class="callout warning">Attendance coverage is complete through the preview date, but {payrollMonth} is not closed. Payroll can only be processed after the last day of the month.</div>{:else}<div class="callout">Attendance coverage is complete for the eligible employment period. Review deductions before processing.</div>{/if}
      <section class="callout review-panel"><b>Mandatory attendance review</b><p>{previewAttendanceExceptions} attendance/lunch exception(s) detected for {payrollMonth}. Exceptions include absent, unpaid leave, half-day, missing check-in/out on present days, open lunch sessions and lunch over allowance. Missing attendance dates still block payroll and cannot be approved away.</p><label class="review-check"><input type="checkbox" bind:checked={attendanceReviewAcknowledged}/> I have reviewed the attendance register and lunch reconciliation for this payroll month.</label>{#if previewAttendanceExceptions>0}<label class="review-note">Review note *<textarea bind:value={attendanceReviewNote} rows="2" placeholder="Explain the reviewed exceptions and any follow-up…"></textarea></label>{/if}</section>
      <div class="payroll-total"><div><span>Gross payroll</span><b>{money(previewTotalGross)}</b></div><div><span>Deductions</span><b>{money(previewTotalDeductions)}</b></div><div class="net"><span>Net payroll</span><strong>{money(previewTotalNet)}</strong></div></div>
      <div class="callout warning">Processing creates an immutable, unpaid payroll run and employee payslip snapshots. It does not transfer money or mark salaries as paid. {testPayrollMode?'Test runs are visibly labelled TEST and should be voided after testing.':'A payroll month can only be processed once in V1.'}</div>
      <div class="form-actions"><button class="secondary" onclick={()=>payrollPreview=[]}>Discard preview</button><button class="primary" onclick={processPayroll} disabled={saving||!attendancePeriodSignoff||String(attendancePeriodSignoff.reviewedThrough??'')<(payrollMonth===monthNow()?today():`${payrollMonth}-${String(previewMonthDays).padStart(2,'0')}`)||previewTotalNet<0||!previewReady||!attendanceReviewAcknowledged||(previewAttendanceExceptions>0&&attendanceReviewNote.trim().length<8)}>{saving?'Submitting…':'Submit for HR approval'}</button></div>
    </section>
  {/if}
  <section class="panel register-panel payroll-runs-panel">
    <div class="panel-title"><div><h2>Payroll runs</h2><p>Approved payroll remains payable until the full net amount is disbursed.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Payroll run</th><th>Month</th><th>Employees</th><th>Gross</th><th>Deductions</th><th>Net payable</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></tr></thead><tbody>
      {#each payrollRuns as r (r.id)}<tr><td><b>{r.runNo}</b>{#if r.testMode}<small class="test-tag">TEST RUN</small>{/if}</td><td>{r.month}</td><td>{r.employeeCount}</td><td>{money(r.totalGross)}</td><td>{money(r.totalDeductions)}</td><td class="amount">{money(r.totalNet)}</td><td>{money(runPaidTotal(r.id))}</td><td>{money(runBalanceTotal(r.id))}</td><td><span class:inactive={isRunVoided(r.id)} class="status">{isRunVoided(r.id)?'Voided':r.status==='pending_review'?'Pending HR approval':`Approved · ${runPaymentStatus(r.id)}`}</span></td><td><button class="text-button" onclick={()=>selectedRunId=selectedRunId===r.id?'':r.id}>{selectedRunId===r.id?'Close':'View'}</button>{#if r.status==='pending_review'&&canApprovePayroll&&!isRunVoided(r.id)}<button class="text-button" onclick={()=>approvePayrollRun(r)} disabled={saving}>Review & approve</button>{/if}{#if !isRunVoided(r.id)&&runPaidTotal(r.id)<=0.009}<button class="text-button danger-button" onclick={()=>voidPayrollRun(r)} disabled={saving}>Void</button>{/if}</td></tr>
      {:else}<tr><td colspan="10" class="empty-cell">No payroll runs processed yet.</td></tr>{/each}
    </tbody></table></div>
    {#if selectedRun}<div class="run-detail"><div class="panel-title"><div><h3>{selectedRun.runNo} · {selectedRun.month}</h3><p>Employee payroll snapshots · {selectedRunVoid?'VOIDED':selectedRun.status==='pending_review'?'AWAITING HR APPROVAL':selectedRun.testMode?'TEST RUN · Approved unpaid':'Approved unpaid'}</p></div><button class="secondary" onclick={exportPayroll}>Export payroll CSV</button></div>{#if selectedRunVoid}<div class="callout warning"><b>Void audit:</b> {selectedRunVoid.reason}<br/>Voided on {selectedRunVoid.month}. Original run and payslip snapshots are preserved and excluded from unpaid payroll balances.</div>{/if}{#if selectedRun.approvalStatus==='approved'}<div class="callout"><b>Approval audit:</b> approved by {selectedRun.approvedBy||'—'} · {selectedRun.approvalNote||'No note'} · attendance review: {selectedRun.attendanceReviewNote||'—'}</div>{:else if selectedRun.status==='pending_review'}<div class="callout warning">This payroll is awaiting HR approval. No salary payments can be recorded until approval.</div>{/if}<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Paid days</th><th>Gross</th><th>Deductions</th><th>Net payable</th><th>Paid</th><th>Balance</th><th></th></tr></thead><tbody>{#each selectedRunEntries as p (p.id)}<tr><td>{p.employeeName}<small>{p.employeeCode}</small></td><td>{p.paidDays}/{p.monthDays}</td><td>{money(p.payableGross)}</td><td>{money(p.deductions)}</td><td class="amount">{money(p.netPayable)}</td><td>{money(p.paidAmount)}</td><td>{money(p.balanceDue)}</td><td><button class="text-button" onclick={()=>{selectedPayslipId=p.id;activeTab='payslips';}}>Payslip</button>{#if num(p.balanceDue)>0.009&&selectedRun.status==='processed_unpaid'&&!isRunVoided(selectedRun.id)}<button class="text-button" onclick={()=>{salaryPaymentForm={...emptySalaryPayment(),payrollEntryId:p.id,amount:String(p.balanceDue)};activeTab='salaryPayments';}}>Pay</button>{/if}</td></tr>{/each}</tbody></table></div></div>{/if}
  </section>
{:else if activeTab==='salaryPayments'}
  <div class="salary-disbursement-hero">
    <div class="salary-disbursement-copy">
      <span class="payroll-kicker">PAYROLL EXECUTION</span>
      <h2>Salary disbursement</h2>
      <p>Record actual employee salary payments, track outstanding balances and retain a clear transaction audit trail.</p>
    </div>
    <div class="salary-disbursement-period"><span>PAYROLL CONTROL</span><strong>{payrollRuns.filter(r=>r.status==='processed_unpaid'&&!voidedRunIds.has(r.id)).length}</strong><small>approved runs available</small></div>
  </div>
  <section class="salary-disbursement-metrics" aria-label="Salary disbursement summary">
    <article class="salary-disbursement-metric salary-disbursement-paid"><span>Total disbursed</span><strong>{money(totalSalaryDisbursed)}</strong><small>Recorded non-test payments, net of reversals</small></article>
    <article class="salary-disbursement-metric"><span>Outstanding payable</span><strong>{money(unpaidPayrollBalance)}</strong><small>Approved salary balances still due</small></article>
    <article class="salary-disbursement-metric"><span>Payment transactions</span><strong>{salaryPayments.filter(p=>!voidedRunIds.has(p.runId)).length}</strong><small>Including reversed records for audit</small></article>
    <article class="salary-disbursement-metric"><span>Employees with dues</span><strong>{new Set(outstandingPayrollEntries.map(p=>p.employeeId)).size}</strong><small>{outstandingPayrollEntries.length} unpaid payroll entries</small></article>
  </section>
  <section class="salary-disbursement-channel-strip" aria-label="Payment mode totals">
    <div><span>Bank transfer</span><strong>{money(salaryPayments.filter(p=>p.paymentMode==='Bank transfer'&&!p.testMode&&!voidedRunIds.has(p.runId)&&!salaryPaymentReversals.some(r=>r.paymentId===p.id)).reduce((sum,p)=>sum+p.amount,0))}</strong></div>
    <div><span>UPI</span><strong>{money(salaryPayments.filter(p=>p.paymentMode==='UPI'&&!p.testMode&&!voidedRunIds.has(p.runId)&&!salaryPaymentReversals.some(r=>r.paymentId===p.id)).reduce((sum,p)=>sum+p.amount,0))}</strong></div>
    <div><span>Cash</span><strong>{money(salaryPayments.filter(p=>p.paymentMode==='Cash'&&!p.testMode&&!voidedRunIds.has(p.runId)&&!salaryPaymentReversals.some(r=>r.paymentId===p.id)).reduce((sum,p)=>sum+p.amount,0))}</strong></div>
    <div><span>Cheque</span><strong>{money(salaryPayments.filter(p=>p.paymentMode==='Cheque'&&!p.testMode&&!voidedRunIds.has(p.runId)&&!salaryPaymentReversals.some(r=>r.paymentId===p.id)).reduce((sum,p)=>sum+p.amount,0))}</strong></div>
  </section>
  <section class="panel form-panel salary-disbursement-form">
    <div class="panel-title"><div><h2>Record salary disbursement</h2><p>Record an actual cash, UPI, bank or cheque payment against a processed payroll entry. Partial payments are supported.</p></div></div>
    {#if !outstandingPayrollEntries.length}
      <div class="callout">There are no unpaid salary balances available for payment.</div>
    {:else}
      <div class="form-grid">
        <label>Employee / payroll entry *
          <select value={salaryPaymentForm.payrollEntryId} onchange={(e)=>selectSalaryPaymentEntry(e.currentTarget.value)}>
            <option value="">Select unpaid salary</option>
            {#each outstandingPayrollEntries as p (p.id)}
              <option value={p.id}>{p.employeeCode} · {p.employeeName} · {p.month} · Due {money(p.balanceDue)}</option>
            {/each}
          </select>
        </label>
        <label>Payment date *<input type="date" bind:value={salaryPaymentForm.paymentDate}/></label>
        <label>Amount paid (₹) *<input type="number" min="0.01" max={selectedPaymentDue} step="0.01" bind:value={salaryPaymentForm.amount} placeholder="Enter actual amount"/></label>
        <label>Payment mode *<select bind:value={salaryPaymentForm.paymentMode}><option>Bank transfer</option><option>UPI</option><option>Cash</option><option>Cheque</option></select></label>
        <label>UTR / transaction reference {salaryPaymentForm.paymentMode==='Cash'?'':'*'}<input maxlength="120" bind:value={salaryPaymentForm.reference} placeholder={salaryPaymentForm.paymentMode==='Cash'?'Optional cash voucher reference':'Enter payment reference'}/></label>
        <label>Notes<input bind:value={salaryPaymentForm.notes} placeholder="Optional remarks"/></label>
      </div>
      {#if selectedPaymentEntry}
        <div class="salary-preview"><span>{selectedPaymentEntry.employeeName} · {selectedPaymentEntry.month}<br/><small>Net payable {money(selectedPaymentEntry.netPayable)} · Already paid {money(selectedPaymentEntry.paidAmount)}</small></span><strong>Balance due {money(selectedPaymentDue)}</strong></div>
      {/if}
      <div class="form-actions"><button class="secondary" onclick={()=>salaryPaymentForm=emptySalaryPayment()}>Clear</button><button class="primary" onclick={recordSalaryPayment} disabled={saving||!selectedPaymentEntry||num(salaryPaymentForm.amount)<=0||num(salaryPaymentForm.amount)>selectedPaymentDue+0.01}>{saving?'Recording…':'Record salary payment'}</button></div>
    {/if}
  </section>
  <section class="panel register-panel">
    <div class="panel-title"><div><h2>Salary payment register</h2><p>Original disbursements and reversal audit records are retained. Reversing a record does not itself move money back through the bank.</p></div><div class="head-actions"><button class="secondary" onclick={exportSalaryPayments} disabled={!salaryPayments.length}>Export CSV</button></div></div>
    <input class="search" bind:value={salaryPaymentSearch} placeholder="Search employee, run, month, mode or reference…"/>
    <div class="table-wrap"><table><thead><tr><th>Payment date</th><th>Employee</th><th>Payroll month / run</th><th>Mode</th><th>Reference</th><th>Amount paid</th><th>Status / action</th></tr></thead><tbody>
      {#each filteredSalaryPayments as p (p.id)}
        {#if !voidedRunIds.has(p.runId)}
          <tr><td>{fmtDate(p.paymentDate)}</td><td><b>{p.employeeName}</b><small>{p.employeeCode}</small></td><td>{p.month}<small>{p.runNo}</small></td><td>{p.paymentMode}</td><td>{p.reference||'—'}</td><td class="amount">{money(p.amount)}</td><td>{#if salaryPaymentReversals.some(r=>r.paymentId===p.id)}<span class="status inactive">Reversed</span><small>{salaryPaymentReversals.find(r=>r.paymentId===p.id)?.reason}</small>{:else}<span class="status">Recorded</span>{#if ['super_admin','owner','hr'].includes(currentRole)}<button class="text-button danger-button" onclick={()=>{reversalTarget=p;reversalReason='';}}>Reverse</button>{/if}{/if}</td></tr>
        {/if}
      {:else}<tr><td colspan="7" class="empty-cell">No salary payments recorded yet.</td></tr>{/each}
    </tbody></table></div>
  </section>
  {#if reversalTarget}
    <section class="panel form-panel">
      <div class="panel-title"><div><h2>Reverse salary payment</h2><p>{reversalTarget.employeeName} · {reversalTarget.month} · {money(reversalTarget.amount)}</p></div><button class="text-button" onclick={()=>reversalTarget=null}>Cancel</button></div>
      <div class="callout warning">This reverses the payment in WELLWITH OS and restores the payroll balance. It does not initiate a bank, UPI, cheque or cash refund. Verify the real-world fund return separately.</div>
      <label>Reason for reversal *<textarea rows="3" bind:value={reversalReason} placeholder="Explain why this recorded payment is being reversed (minimum 8 characters)"></textarea></label>
      <div class="form-actions"><button class="secondary" onclick={()=>reversalTarget=null}>Cancel</button><button class="primary danger-button" onclick={()=>reverseSalaryPayment(reversalTarget!)} disabled={saving||reversalReason.trim().length<8}>{saving?'Reversing…':'Confirm reversal'}</button></div>
    </section>
  {/if}
{:else if activeTab==='reconciliation'}
  <section class="panel form-panel">
    <div class="panel-title"><div><h2>Salary bank / UPI reconciliation</h2><p>Import a bank or UPI CSV statement and compare transaction references, amounts and dates with recorded salary disbursements.</p></div></div>
    <div class="callout warning">CSV reconciliation is a review aid, not a bank connection. It does not initiate transfers or mark payroll as paid. Verify statement account, date range and credit/debit direction before importing.</div>
    <label>Bank / UPI statement CSV<input type="file" accept=".csv,text/csv" onchange={prepareStatementImport}/></label>
    <small class="muted">Required headers: Date, UTR/Reference and Amount. Optional: Description/Narration. Maximum 400 rows per import. Credit and debit values are treated as positive amounts; import only the salary debit transactions.</small>
    {#if statementDraft.length}
      <div class="stats"><div class="stat"><span>Exact matches</span><strong>{statementDraftSummary.matched}</strong></div><div class="stat"><span>Amount / date mismatches</span><strong>{statementDraftSummary.mismatch}</strong></div><div class="stat"><span>Duplicate references</span><strong>{statementDraftSummary.duplicates}</strong></div><div class="stat"><span>Unmatched</span><strong>{statementDraftSummary.unmatched}</strong></div></div>
      <div class="panel-title"><div><h3>{statementFileName}</h3><p>Review the detected results before saving the immutable import record.</p></div><button class="primary" onclick={saveStatementImport} disabled={statementImportBusy}>{statementImportBusy?'Saving…':'Save reconciliation import'}</button></div>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Amount</th><th>Matched employee</th><th>Result</th></tr></thead><tbody>{#each statementDraft.slice(0,100) as r,i}<tr><td>{fmtDate(r.transactionDate)}</td><td>{r.reference}</td><td>{money(r.amount)}</td><td>{r.matchedEmployeeName||'—'}</td><td><span class="status" class:inactive={r.reconciliationStatus!=='matched'}>{r.reconciliationStatus.replaceAll('_',' ')}</span></td></tr>{/each}</tbody></table></div>
      {#if statementDraft.length>100}<small class="muted">Showing first 100 of {statementDraft.length} rows. All rows will be saved.</small>{/if}
    {/if}
  </section>
  <section class="panel register-panel">
    <div class="panel-title"><div><h2>Import history</h2><p>Statement imports are append-only and retained for audit.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Imported file</th><th>Rows</th><th>Matched</th><th>Mismatches</th><th>Duplicates</th><th>Unmatched</th></tr></thead><tbody>{#each statementImports as b (b.id)}<tr><td>{b.fileName}</td><td>{b.rowCount}</td><td>{b.matchedCount}</td><td>{b.mismatchCount}</td><td>{b.duplicateCount}</td><td>{b.unmatchedCount}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No bank statements imported yet.</td></tr>{/each}</tbody></table></div>
  </section>
  <section class="panel register-panel">
    <div class="panel-title"><div><h2>Reconciliation transaction history</h2><p>Exact reference, amount and date matches are identified at import time. Mismatches and unmatched transactions require manual review.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th>Amount</th><th>Employee</th><th>Result</th></tr></thead><tbody>{#each statementLines.slice(0,250) as r (r.id)}<tr><td>{fmtDate(r.transactionDate)}</td><td>{r.reference}</td><td>{r.description||'—'}</td><td>{money(r.amount)}</td><td>{r.matchedEmployeeName||'—'}</td><td><span class="status" class:inactive={r.reconciliationStatus!=='matched'}>{r.reconciliationStatus.replaceAll('_',' ')}</span></td></tr>{:else}<tr><td colspan="6" class="empty-cell">No reconciliation rows yet.</td></tr>{/each}</tbody></table></div>
  </section>
{:else if activeTab==='payslips'}
  <div class="payslip-command"><div><span class="payroll-kicker">EMPLOYEE COMPENSATION RECORDS</span><h2>Salary slips</h2><p>Search, review and print approved employee salary statements.</p></div><div class="payslip-count"><strong>{filteredPayslips.filter(p=>!voidedRunIds.has(p.runId)).length}</strong><span>Valid payslips</span></div></div>
  <section class="panel register-panel payslip-register">
    <div class="panel-title"><div><h2>Employee payslips</h2><p>Printable payroll statements with live recorded payment and balance details.</p></div><button class="secondary" onclick={exportPayroll} disabled={!payrollEntries.length}>Export payroll CSV</button></div>
    <input class="search" bind:value={searchPayslips} placeholder="Search employee, payroll run or month…"/>
    <div class="table-wrap"><table><thead><tr><th>Month</th><th>Employee</th><th>Run</th><th>Paid days</th><th>Gross</th><th>Deductions</th><th>Net payable</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></tr></thead><tbody>{#each filteredPayslips as p (p.id)}<tr><td>{p.month}</td><td><b>{p.employeeName}</b><small>{p.employeeCode}</small></td><td>{p.runNo}</td><td>{p.paidDays}/{p.monthDays}</td><td>{money(p.payableGross)}</td><td>{money(p.deductions)}</td><td class="amount">{money(p.netPayable)}</td><td>{money(p.paidAmount)}</td><td>{money(p.balanceDue)}</td><td><span class:inactive={voidedRunIds.has(p.runId)} class="status">{voidedRunIds.has(p.runId)?'Voided':p.paymentStatus==='paid'?'Paid':p.paymentStatus==='partial'?'Partial':'Unpaid'}</span></td><td><button class="text-button" onclick={()=>selectedPayslipId=p.id}>View</button></td></tr>{:else}<tr><td colspan="11" class="empty-cell">No payslips yet. Process a payroll run first.</td></tr>{/each}</tbody></table></div>
  </section>
  {#if selectedPayslip}
    <section class="panel payslip-panel">
      <div class="panel-title no-print"><div><h2>Payslip preview</h2><p>{selectedPayslip.employeeName} · {selectedPayslip.month}</p></div><div class="head-actions"><button class="secondary" onclick={()=>selectedPayslipId=''}>Close</button><button class="primary" onclick={printPayslip} disabled={voidedRunIds.has(selectedPayslip.runId)}>Print / Save PDF</button></div></div>
      <div class="payslip-paper">
        {#if voidedRunIds.has(selectedPayslip.runId)}<div class="callout warning"><b>VOIDED PAYROLL RECORD — NOT VALID FOR PAYMENT</b></div>{:else if selectedPayslip.testMode}<div class="callout warning"><b>TEST PAYSLIP — DEVELOPMENT ONLY · NOT VALID FOR ACTUAL SALARY PAYMENT</b></div>{/if}
        <div class="payslip-head"><div><h2>WELLWITH OS</h2><span>Salary statement</span></div><div class="payslip-month">PAYSLIP<br/><b>{selectedPayslip.month}</b></div></div>
        <div class="employee-meta"><div><small>Employee</small><b>{selectedPayslip.employeeName}</b></div><div><small>Employee ID</small><b>{selectedPayslip.employeeCode}</b></div><div><small>Designation</small><b>{selectedPayslip.designation}</b></div><div><small>Department</small><b>{selectedPayslip.department}</b></div><div><small>Joining date</small><b>{fmtDate(selectedPayslip.joiningDate)}</b></div><div><small>Paid days</small><b>{selectedPayslip.paidDays} / {selectedPayslip.monthDays}</b></div></div>
        <div class="salary-columns"><div><h3>Earnings</h3><div><span>Basic salary (prorated)</span><b>{money(selectedPayslip.basicSalary*selectedPayslip.paidDays/selectedPayslip.monthDays)}</b></div><div><span>HRA (prorated)</span><b>{money(selectedPayslip.hra*selectedPayslip.paidDays/selectedPayslip.monthDays)}</b></div><div><span>Fixed allowance</span><b>{money(selectedPayslip.fixedAllowance*selectedPayslip.paidDays/selectedPayslip.monthDays)}</b></div><div><span>Other allowance</span><b>{money(selectedPayslip.otherAllowance*selectedPayslip.paidDays/selectedPayslip.monthDays)}</b></div><div class="sum"><span>Gross payable</span><b>{money(selectedPayslip.payableGross)}</b></div></div><div><h3>Deductions</h3><div><span>Other deductions</span><b>{money(selectedPayslip.deductions)}</b></div><div class="sum"><span>Total deductions</span><b>{money(selectedPayslip.deductions)}</b></div><div class="net-pay"><span>Net payable</span><strong>{money(selectedPayslip.netPayable)}</strong></div></div></div>
        <p class="unpaid-note">Salary paid to date: {money(selectedPayslip.paidAmount)} · Remaining salary balance: {money(selectedPayslip.balanceDue)}. Payment history is available in the Salary payments tab.</p>
        <div class="signature-row"><span>Employee signature</span><span>For DURGA VENTURES · Authorised signatory</span></div>
      </div>
    </section>
  {/if}
{/if}
{/if}
</div>
