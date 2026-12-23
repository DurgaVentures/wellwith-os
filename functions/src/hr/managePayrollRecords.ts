import { randomUUID } from 'node:crypto';
import { FieldValue, getFirestore, type Transaction, type DocumentData, type DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const HR_ROLES = new Set(['super_admin', 'owner', 'hr']);
const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
type Payload = Record<string, unknown>;
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
function monthValue(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new HttpsError('invalid-argument', 'Choose a valid payroll month.');
  return v;
}
function indiaToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function daysInMonth(month: string): number { const [y,m] = month.split('-').map(Number); return new Date(Date.UTC(y,m,0)).getUTCDate(); }
function daysBetween(a: string,b: string): number {
  const [ay,am,ad]=a.split('-').map(Number), [by,bm,bd]=b.split('-').map(Number);
  return Math.floor((Date.UTC(by,bm-1,bd)-Date.UTC(ay,am-1,ad))/86400000)+1;
}
function paidUnits(status: string): number {
  return ['Present','Paid leave','Weekly off','Holiday'].includes(status) ? 1 : status === 'Half day' ? 0.5 : 0;
}
function lunchMinutes(row: DocumentData): number | null {
  const start = row.lunchStartedAt?.toDate?.(), end = row.lunchEndedAt?.toDate?.();
  return start instanceof Date && end instanceof Date ? Math.max(0,Math.floor((end.getTime()-start.getTime())/60000)) : null;
}

export const managePayrollRecords = onCall({ cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated','Sign in to WELLWITH OS first.');
  const data = (request.data ?? {}) as Payload;
  const db = getFirestore();
  const profile = (await db.collection('users').doc(uid).get()).data();
  if (profile?.status !== 'active' || !HR_ROLES.has(String(profile.role ?? ''))) throw new HttpsError('permission-denied','Only active HR, Owner or Super Admin accounts can manage payroll.');

  if (data.action === 'createPayrollRun') {
    const month = monthValue(data.month), today = indiaToday(), currentMonth = today.slice(0,7);
    if (month > currentMonth) throw new HttpsError('failed-precondition','Payroll cannot be prepared for a future month.');
    const testMode = data.testMode === true;
    if (month === currentMonth && !testMode) throw new HttpsError('failed-precondition','The current payroll month is still open. Use development test mode or process after month-end.');
    const note = typeof data.attendanceReviewNote === 'string' ? data.attendanceReviewNote.trim() : '';
    const acknowledged = data.attendanceReviewAcknowledged === true;
    const deductions = (data.deductions ?? {}) as Record<string, unknown>;
    if (!deductions || typeof deductions !== 'object' || Array.isArray(deductions)) throw new HttpsError('invalid-argument','Invalid payroll deductions.');
    const monthDays = daysInMonth(month), monthStart = month+'-01', monthLast = month+'-'+String(monthDays).padStart(2,'0');
    const periodEnd = month === currentMonth && today < monthLast ? today : monthLast;
    const [employeeRows,attendanceRows,lunchRows,runRows] = await Promise.all([
      db.collection('hrRecords').where('recordType','==','employee').get(),
      db.collection('hrRecords').where('recordType','==','attendance').get(),
      db.collection('staffLunchSessions').where('date','>=',monthStart).where('date','<=',periodEnd).get(),
      db.collection('hrRecords').where('recordType','==','payrollRun').get()
    ]);
    const employees = employeeRows.docs.filter(d => d.data().status === 'active' && typeof d.data().joiningDate === 'string' && d.data().joiningDate <= periodEnd);
    if (!employees.length) throw new HttpsError('failed-precondition','No active employees were employed in this payroll period.');
    if (employees.length > 450) throw new HttpsError('failed-precondition','V1 supports up to 450 employees per payroll run.');
    const employeeIds = new Set(employees.map(d=>d.id));
    if (Object.keys(deductions).some(id=>!employeeIds.has(id))) throw new HttpsError('invalid-argument','Deductions include an employee outside this payroll period.');
    const attendance = attendanceRows.docs.map(d=>d.data()).filter(r=>typeof r.date==='string'&&r.date>=monthStart&&r.date<=periodEnd&&employeeIds.has(String(r.employeeId??'')));
    const lunches = lunchRows.docs.map(d=>d.data());
    const exceptionCount = attendance.filter(r=>['Absent','Unpaid leave','Half day'].includes(String(r.status))||(r.status==='Present'&&(!r.checkIn||!r.checkOut))).length
      + lunches.filter(r=>r.status==='on_break'||(lunchMinutes(r)!==null&&Number(lunchMinutes(r))>Number(r.allowanceMinutes))).length;
    if (exceptionCount && (!acknowledged || note.length<8)) throw new HttpsError('failed-precondition','Review attendance and lunch exceptions and provide an acknowledgement note of at least 8 characters.');

    const entryDocs: Array<{ref: DocumentReference; data: DocumentData}> = [];
    let totalGross=0,totalDeductions=0;
    for (const employeeDoc of employees) {
      const e=employeeDoc.data(), employeeId=employeeDoc.id;
      const periodStart=String(e.joiningDate)>monthStart?String(e.joiningDate):monthStart;
      const eligibleDays=daysBetween(periodStart,periodEnd);
      const byDate=new Map<string,DocumentData>();
      for (const row of attendance) if(row.employeeId===employeeId&&row.date>=periodStart&&row.date<=periodEnd) byDate.set(String(row.date),row);
      const records=[...byDate.values()], missing=Math.max(0,eligibleDays-records.length);
      if(missing) throw new HttpsError('failed-precondition',`Payroll is blocked: ${missing} attendance date(s) are missing for ${String(e.name??employeeId)}.`);
      const paidDays=round(records.reduce((sum,r)=>sum+paidUnits(String(r.status??'')),0));
      const salary=[e.basicSalary,e.hra,e.fixedAllowance,e.otherAllowance].map(v=>Number(v??0));
      if(!salary.every(v=>Number.isFinite(v)&&v>=0)) throw new HttpsError('failed-precondition',`Invalid salary components for ${String(e.name??employeeId)}.`);
      const [basic,hra,fixed,other]=salary, monthlyGross=round(basic+hra+fixed+other);
      const gross=round(monthlyGross*Math.max(0,Math.min(monthDays,eligibleDays,paidDays))/monthDays);
      const deductionValue=deductions[employeeId]===undefined?0:Number(deductions[employeeId]);
      if(!Number.isFinite(deductionValue)||deductionValue<0) throw new HttpsError('invalid-argument',`Invalid deduction for ${String(e.name??employeeId)}.`);
      const deduction=round(deductionValue);
      if(gross-deduction<0) throw new HttpsError('invalid-argument',`Deductions exceed gross payable for ${String(e.name??employeeId)}.`);
      totalGross=round(totalGross+gross); totalDeductions=round(totalDeductions+deduction);
      entryDocs.push({ref:db.collection('hrRecords').doc(),data:{recordType:'payrollEntry',month,testMode,employeeId,employeeCode:String(e.employeeCode??''),employeeName:String(e.name??''),designation:String(e.designation??''),department:String(e.department??''),joiningDate:String(e.joiningDate),basicSalary:basic,hra,fixedAllowance:fixed,otherAllowance:other,monthlyGross,monthDays,periodStart,periodEnd,eligibleCalendarDays:eligibleDays,attendanceCount:records.length,attendancePaidDays:paidDays,paidDays,payableGross:gross,deductions:deduction,netPayable:round(gross-deduction),paidAmount:0,balanceDue:round(gross-deduction),paymentStatus:'unpaid'}});
    }
    const totalNet=round(totalGross-totalDeductions), runRef=db.collection('hrRecords').doc(), runId=runRef.id;
    const runNo=`${testMode?'TEST-':''}PAY-${month.replace('-','')}-${randomUUID().slice(0,4).toUpperCase()}`;
    for(const entry of entryDocs){entry.data.runId=runId;entry.data.runNo=runNo;}
    const controlRef=db.collection('hrRecords').doc(`attendancePeriodControl_${month}`);
    const reviewId=typeof data.attendancePeriodReviewId==='string'?data.attendancePeriodReviewId:'';
    const reviewRef=db.collection('hrRecords').doc(reviewId);
    const lockRef=db.collection('hrRecords').doc(`payrollMonthLock_${month}`);
    const existingRun=runRows.docs.find(d=>d.data().month===month);
    await db.runTransaction(async tx=>{
      const [control,review,lock]=await Promise.all([tx.get(controlRef),tx.get(reviewRef),tx.get(lockRef)]);
      if(!control.exists||control.data()?.status!=='locked'||control.data()?.currentReviewId!==reviewId||!reviewId||!review.exists||review.data()?.status!=='signed_off'||review.data()?.month!==month)
        throw new HttpsError('failed-precondition','Attendance period is not currently signed off and locked. Complete HR sign-off before creating payroll.');
      const requiredThrough=month===currentMonth?today:monthLast;
      if(String(review.data()?.reviewedThrough??'')<requiredThrough) throw new HttpsError('failed-precondition',`Attendance sign-off must cover through ${requiredThrough}.`);
      if(existingRun){const oldVoid=await tx.get(db.collection('hrRecords').doc(`payrollVoid_${existingRun.id}`));if(!oldVoid.exists)throw new HttpsError('already-exists',`Payroll for ${month} already has an active run.`);}
      if(lock.exists){
        const oldRunId=String(lock.data()?.runId??''); if(!oldRunId)throw new HttpsError('failed-precondition','Payroll month lock is invalid.');
        const oldVoid=await tx.get(db.collection('hrRecords').doc(`payrollVoid_${oldRunId}`)); if(!oldVoid.exists)throw new HttpsError('already-exists',`Payroll for ${month} is already locked by ${String(lock.data()?.runNo??oldRunId)}.`);
        tx.update(lockRef,{runId,runNo,lastVoidRecordId:'',updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
      } else tx.create(lockRef,{recordType:'payrollMonthLock',month,runId,runNo,lastVoidRecordId:'',createdBy:uid,createdAt:FieldValue.serverTimestamp(),updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
      tx.create(runRef,{recordType:'payrollRun',runNo,month,monthDays,employeeCount:entryDocs.length,totalGross,totalDeductions,totalNet,paidAmount:0,balanceDue:totalNet,paymentStatus:'unpaid',status:'pending_review',approvalStatus:'pending_review',attendanceExceptionCount:exceptionCount,attendancePeriodReviewId:reviewId,attendancePeriodReviewedThrough:String(review.data()?.reviewedThrough??''),attendancePeriodReviewedAt:review.data()?.createdAt??null,attendanceReviewStatus:'reviewed',attendanceReviewNote:note,attendanceReviewedBy:uid,attendanceReviewedAt:FieldValue.serverTimestamp(),employeeIds:employees.map(d=>d.id),testMode,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
      for(const entry of entryDocs)tx.create(entry.ref,{...entry.data,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
    });
    return {id:runId,runNo,month,employeeCount:entryDocs.length,totalGross,totalDeductions,totalNet,status:'pending_review'};
  }

  if(data.action==='approvePayrollRun'){
    const runId=typeof data.runId==='string'?data.runId.trim():'', note=typeof data.note==='string'?data.note.trim():'';
    if(!runId||runId.includes('/')||runId.length>160)throw new HttpsError('invalid-argument','Invalid payroll run identifier.');
    if(note.length<8||note.length>500)throw new HttpsError('invalid-argument','Enter an approval note of 8-500 characters.');
    const runRef=db.collection('hrRecords').doc(runId);
    await db.runTransaction(async tx=>{
      const runSnap=await tx.get(runRef);
      if(!runSnap.exists||runSnap.data()?.recordType!=='payrollRun')throw new HttpsError('not-found','Payroll run was not found.');
      const run=runSnap.data()!;
      if(run.status!=='pending_review'||run.approvalStatus!=='pending_review')throw new HttpsError('failed-precondition','This payroll run is not awaiting approval.');
      if(run.createdBy===uid)throw new HttpsError('permission-denied','A different authorised user must approve this payroll. The preparer cannot approve their own run.');
      const voidSnap=await tx.get(db.collection('hrRecords').doc(`payrollVoid_${runId}`));
      if(voidSnap.exists)throw new HttpsError('failed-precondition','A voided payroll run cannot be approved.');
      if(run.attendanceReviewStatus!=='reviewed'||typeof run.attendanceReviewNote!=='string')throw new HttpsError('failed-precondition','Attendance review is incomplete.');
      tx.update(runRef,{status:'processed_unpaid',approvalStatus:'approved',approvedBy:uid,approvedAt:FieldValue.serverTimestamp(),approvalNote:note,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
    });
    return {id:runId,action:'approved'};
  }

  function consistent(ok: unknown): asserts ok {
    if (!ok) throw new HttpsError('failed-precondition', 'Conflicting payroll records. Reconcile before continuing.');
  }

  function linkedId(value: unknown): string {
    consistent(typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value));
    return value;
  }

  function paise(value: unknown, input = false): number {
    const n = typeof value === 'number' ? Math.round(value * 100) : NaN;
    if (!Number.isSafeInteger(n) || n < 0 || n / 100 !== value)
      throw new HttpsError(input ? 'invalid-argument' : 'failed-precondition', 'Invalid payroll amount.');
    return n;
  }

  // Reconcile the complete run inside the same transaction as the mutation.
  async function verifyLedger(tx: Transaction, runId: string, run: DocumentData) {
    const records = db.collection('hrRecords');
    const monthLockRef = records.doc('payrollMonthLock_' + monthValue(run.month));
    const [lock, rows, actor] = await Promise.all([
      tx.get(monthLockRef), tx.get(records.where('runId', '==', runId).limit(4001)), tx.get(db.collection('users').doc(uid!))
    ]);
    if (actor.get('status') !== 'active' || !HR_ROLES.has(actor.get('role')))
      throw new HttpsError('permission-denied', 'Payroll access required.');
    consistent(lock.get('recordType') === 'payrollMonthLock' && lock.get('runId') === runId &&
      lock.get('month') === run.month && !lock.get('lastVoidRecordId'));
    if (rows.size > 4000) throw new HttpsError('failed-precondition', 'Payroll ledger exceeds the safe transaction review limit. No changes were made; reconciliation is required.');
    const ofType = (type: string) => rows.docs.filter(d => d.get('recordType') === type);
    const entries = ofType('payrollEntry');
    consistent(Array.isArray(run.employeeIds));
    const employees = new Set<string>(run.employeeIds);
    consistent(entries.length && entries.length === run.employeeCount &&
      employees.size === entries.length && employees.size === run.employeeIds.length);
    const byId = new Map(entries.map(e => [e.id, e.data()]));
    const payments = new Map(ofType('salaryPayment').map(p => [p.id, p.data()]));
    for (const reversal of ofType('salaryPaymentReversal')) {
      const r = reversal.data(), original = payments.get(r.paymentId);
      consistent(original && reversal.id === 'salaryPaymentReversal_' + r.paymentId &&
        r.amount === original.amount && r.employeeId === original.employeeId &&
        r.payrollEntryId === original.payrollEntryId);
      payments.delete(r.paymentId);
    }
    const outstanding = new Map<string, number>();
    for (const payment of payments.values()) {
      const id = payment.payrollEntryId;
      consistent(byId.get(id)?.employeeId === payment.employeeId && payment.month === run.month &&
        payment.runNo === run.runNo && !payment.testMode && paise(payment.amount) > 0);
      outstanding.set(id, (outstanding.get(id) || 0) + paise(payment.amount));
    }
    let paid = 0, net = 0;
    for (const [id, e] of byId) {
      consistent(employees.delete(linkedId(e.employeeId)) && e.month === run.month && e.runNo === run.runNo &&
        e.testMode === run.testMode && paise(e.paidAmount) === (outstanding.get(id) || 0) &&
        paise(e.netPayable) === paise(e.paidAmount) + paise(e.balanceDue));
      paid += paise(e.paidAmount);
      net += paise(e.netPayable);
    }
    consistent(net === paise(run.totalNet) && paid === paise(run.paidAmount) &&
      net - paid === paise(run.balanceDue) && net === paise(run.totalGross) - paise(run.totalDeductions));
    return { entries, monthLockRef };
  }

  if (data.action === 'voidPayrollRun') {
    const runId = typeof data.runId === 'string' ? data.runId.trim() : '';
    const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
    if (!runId || runId.includes('/') || runId.length > 160) throw new HttpsError('invalid-argument', 'Invalid payroll run identifier.');
    if (reason.length < 8 || reason.length > 500) throw new HttpsError('invalid-argument', 'Enter a void reason of 8-500 characters.');
    const runRef = db.collection('hrRecords').doc(runId);
    const voidId = `payrollVoid_${runId}`;
    const voidRef = db.collection('hrRecords').doc(voidId);
    await db.runTransaction(async tx => {
      const [currentRun, currentVoid] = await Promise.all([tx.get(runRef), tx.get(voidRef)]);
      if (!currentRun.exists || currentRun.data()?.recordType !== 'payrollRun' || !['pending_review', 'processed_unpaid'].includes(String(currentRun.data()?.status ?? ''))) {
        throw new HttpsError('failed-precondition', 'Only an existing unpaid payroll run can be voided.');
      }
      if (currentVoid.exists) throw new HttpsError('already-exists', 'This payroll run is already voided.');
      const stored = currentRun.data()!;
      const { entries, monthLockRef } = await verifyLedger(tx, runId, stored);
      if (stored.paidAmount !== 0) throw new HttpsError('failed-precondition', 'Reverse outstanding payments before voiding.');
      tx.create(voidRef, {
        recordType: 'payrollVoid', status: 'voided', runId, runNo: String(stored.runNo ?? ''),
        month: String(stored.month ?? ''), reason, entryCount: entries.length,
        employeeIds: entries.map(s => String(s.data()?.employeeId ?? '')),
        totalGross: Number(stored.totalGross ?? 0), totalDeductions: Number(stored.totalDeductions ?? 0),
        totalNet: Number(stored.totalNet ?? 0), createdAt: FieldValue.serverTimestamp(), createdBy: uid
      });
      tx.update(monthLockRef, { lastVoidRecordId: voidId, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
    });
    return { id: runId, action: 'voided', voidId };
  }

  if (data.action === 'recordSalaryPayment') {
    const entryId = typeof data.payrollEntryId === 'string' ? data.payrollEntryId.trim() : '';
    const cents = paise(data.amount, true), amount = cents / 100;
    if (typeof data.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(data.requestId) ||
        typeof data.paymentMode !== 'string' || typeof data.reference !== 'string' || typeof data.notes !== 'string')
      throw new HttpsError('invalid-argument', 'Invalid payment request.');
    const paymentDate = typeof data.paymentDate === 'string' ? data.paymentDate : '';
    const paymentMode = data.paymentMode;
    const reference = typeof data.reference === 'string' ? data.reference.trim() : '';
    const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
    const normalized = reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!entryId || entryId.includes('/') || entryId.length > 160) throw new HttpsError('invalid-argument', 'Select a valid payroll entry.');
    if (!Number.isFinite(amount) || amount <= 0) throw new HttpsError('invalid-argument', 'Enter a payment amount greater than zero.');
    const parsedPaymentDate = new Date(`${paymentDate}T00:00:00.000Z`);
    const validPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
      && Number.isFinite(parsedPaymentDate.getTime())
      && parsedPaymentDate.toISOString().slice(0, 10) === paymentDate;
    if (!validPaymentDate || paymentDate > indiaToday()) throw new HttpsError('invalid-argument', 'Enter a valid actual payment date that is not in the future.');
    if (!['Bank transfer', 'UPI', 'Cash', 'Cheque'].includes(String(paymentMode))) throw new HttpsError('invalid-argument', 'Choose a valid salary payment mode.');
    if (reference.length > 120 || notes.length > 500) throw new HttpsError('invalid-argument', 'Payment reference or notes exceed the allowed length.');
    if (paymentMode !== 'Cash' && (!reference || !normalized)) throw new HttpsError('invalid-argument', 'Enter a valid UTR, bank reference, UPI transaction ID or cheque number.');
    const entryRef = db.collection('hrRecords').doc(entryId);
    const paymentRef = db.collection('hrRecords').doc('salaryPayment_' + data.requestId);
    const referenceRef = paymentMode !== 'Cash' ? db.collection('salaryPaymentReferences').doc(normalized) : null;
    await db.runTransaction(async tx => {
      const [entrySnap, referenceSnap] = await Promise.all([
        tx.get(entryRef), referenceRef ? tx.get(referenceRef) : Promise.resolve(null)
      ]);
      if (!entrySnap.exists || entrySnap.data()?.recordType !== 'payrollEntry') throw new HttpsError('not-found', 'Payroll entry was not found.');
      const entry = entrySnap.data()!;
      const runRef = db.collection('hrRecords').doc(linkedId(entry.runId));
      const voidRef = db.collection('hrRecords').doc(`payrollVoid_${linkedId(entry.runId)}`);
      const [runSnap, voidSnap] = await Promise.all([tx.get(runRef), tx.get(voidRef)]);
      if (!runSnap.exists || runSnap.data()?.recordType !== 'payrollRun' || runSnap.data()?.status !== 'processed_unpaid' || runSnap.data()?.approvalStatus !== 'approved') {
        throw new HttpsError('failed-precondition', 'Only an independently approved payroll run can receive salary payments.');
      }
      if (voidSnap.exists) throw new HttpsError('failed-precondition', 'This payroll run has been voided.');
      if (entry.testMode !== false || runSnap.data()?.testMode !== false) throw new HttpsError('failed-precondition', 'Test payroll runs cannot receive real salary payments.');
      if (referenceRef && referenceSnap?.exists) throw new HttpsError('already-exists', 'This UTR / transaction reference is already used by another salary payment.');
      const run = runSnap.data()!;
      consistent(typeof run.approvedBy === 'string' && run.approvedBy && run.createdBy && run.approvedBy !== run.createdBy);
      await verifyLedger(tx, runRef.id, run);
      if ((await tx.get(paymentRef)).exists) throw new HttpsError('already-exists', 'Payment already recorded.');
      if (referenceRef) {
        const prior = await tx.get(db.collection('hrRecords').where('referenceNormalized', '==', normalized));
        if (prior.docs.some(d => d.get('recordType') === 'salaryPayment' && !d.get('testMode')))
          throw new HttpsError('already-exists', 'Reference already recorded.');
      }
      if (cents > paise(entry.balanceDue) || cents > paise(run.balanceDue))
        throw new HttpsError('failed-precondition', 'Payment exceeds salary balance.');
      const nextPaid = (paise(entry.paidAmount) + cents) / 100, nextDue = (paise(entry.balanceDue) - cents) / 100;
      const nextRunPaid = (paise(run.paidAmount) + cents) / 100, nextRunDue = (paise(run.balanceDue) - cents) / 100;
      tx.update(entryRef, { paidAmount: nextPaid, balanceDue: nextDue, paymentStatus: nextDue <= 0.009 ? 'paid' : 'partial', lastPaymentId: paymentRef.id, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
      tx.update(runRef, { paidAmount: nextRunPaid, balanceDue: nextRunDue, paymentStatus: nextRunDue <= 0.009 ? 'paid' : 'partial', lastSalaryPaymentId: paymentRef.id, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
      tx.create(paymentRef, {
        recordType: 'salaryPayment', payrollEntryId: entryId, runId: String(entry.runId), runNo: String(entry.runNo ?? ''),
        month: String(entry.month ?? ''), employeeId: String(entry.employeeId ?? ''), employeeCode: String(entry.employeeCode ?? ''),
        employeeName: String(entry.employeeName ?? ''), amount, paymentDate, paymentMode, testMode: false,
        reference, referenceNormalized: normalized, referenceIndexId: referenceRef ? normalized : '',
        notes, createdAt: FieldValue.serverTimestamp(), createdBy: uid
      });
      if (referenceRef) tx.create(referenceRef, { recordType: 'salaryPaymentReference', referenceIndexId: normalized, referenceNormalized: normalized, paymentId: paymentRef.id, createdAt: FieldValue.serverTimestamp(), createdBy: uid });
    });
    return { id: paymentRef.id, action: 'recorded', amount };
  }

  if (data.action === 'reverseSalaryPayment') {
    const paymentId = typeof data.paymentId === 'string' ? data.paymentId.trim() : '';
    const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
    if (!paymentId || paymentId.includes('/') || paymentId.length > 160) throw new HttpsError('invalid-argument', 'Invalid salary payment identifier.');
    if (reason.length < 8 || reason.length > 500) throw new HttpsError('invalid-argument', 'Enter a reversal reason of 8-500 characters.');
    const paymentRef = db.collection('hrRecords').doc(paymentId);
    const reversalRef = db.collection('hrRecords').doc(`salaryPaymentReversal_${paymentId}`);
    await db.runTransaction(async tx => {
      const [paymentSnap, reversalSnap] = await Promise.all([tx.get(paymentRef), tx.get(reversalRef)]);
      if (!paymentSnap.exists || paymentSnap.data()?.recordType !== 'salaryPayment') throw new HttpsError('not-found', 'Original salary payment was not found.');
      if (reversalSnap.exists) throw new HttpsError('already-exists', 'This salary payment has already been reversed.');
      const payment = paymentSnap.data()!;
      const entryRef = db.collection('hrRecords').doc(linkedId(payment.payrollEntryId));
      const runRef = db.collection('hrRecords').doc(linkedId(payment.runId));
      const voidRef = db.collection('hrRecords').doc(`payrollVoid_${linkedId(payment.runId)}`);
      const [entrySnap, runSnap, voidSnap] = await Promise.all([tx.get(entryRef), tx.get(runRef), tx.get(voidRef)]);
      if (!entrySnap.exists || !runSnap.exists || entrySnap.data()?.recordType !== 'payrollEntry' || runSnap.data()?.recordType !== 'payrollRun') {
        throw new HttpsError('failed-precondition', 'Linked payroll records are missing.');
      }
      if (voidSnap.exists) throw new HttpsError('failed-precondition', 'This payroll run is already voided.');
      const entry = entrySnap.data()!, run = runSnap.data()!;
      consistent(entry.runId === runRef.id && payment.employeeId === entry.employeeId &&
        run.status === 'processed_unpaid' && run.approvalStatus === 'approved' && !run.testMode);
      await verifyLedger(tx, runRef.id, run);
      if (payment.paymentMode !== 'Cash') {
        const key = linkedId(payment.referenceIndexId);
        consistent(key === payment.referenceNormalized && typeof payment.reference === 'string' &&
          key === payment.reference.toUpperCase().replace(/[^A-Z0-9]/g, ''));
        const index = await tx.get(db.collection('salaryPaymentReferences').doc(key));
        consistent(index.get('recordType') === 'salaryPaymentReference' && index.get('paymentId') === paymentId);
      }
      const amount = payment.amount, cents = paise(amount);
      consistent(cents > 0 && paise(entry.paidAmount) >= cents && paise(run.paidAmount) >= cents);
      const nextEntryPaid = (paise(entry.paidAmount) - cents) / 100, nextRunPaid = (paise(run.paidAmount) - cents) / 100;
      const entryDue = (paise(entry.balanceDue) + cents) / 100, runDue = (paise(run.balanceDue) + cents) / 100;
      tx.update(entryRef, { paidAmount: nextEntryPaid, balanceDue: entryDue, paymentStatus: nextEntryPaid <= 0.009 ? 'unpaid' : entryDue <= 0.009 ? 'paid' : 'partial', lastPaymentReversalId: reversalRef.id, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
      tx.update(runRef, { paidAmount: nextRunPaid, balanceDue: runDue, paymentStatus: nextRunPaid <= 0.009 ? 'unpaid' : runDue <= 0.009 ? 'paid' : 'partial', lastPaymentReversalId: reversalRef.id, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
      tx.create(reversalRef, { recordType: 'salaryPaymentReversal', paymentId, payrollEntryId: String(payment.payrollEntryId), runId: String(payment.runId), runNo: String(payment.runNo ?? ''), month: String(payment.month ?? ''), employeeId: String(payment.employeeId ?? ''), employeeCode: String(payment.employeeCode ?? ''), employeeName: String(payment.employeeName ?? ''), amount, reason, reversedAt: FieldValue.serverTimestamp(), reversedBy: uid, createdAt: FieldValue.serverTimestamp(), createdBy: uid });
    });
    return { id: paymentId, action: 'reversed' };
  }

  throw new HttpsError('invalid-argument','Unsupported payroll operation.');
});
