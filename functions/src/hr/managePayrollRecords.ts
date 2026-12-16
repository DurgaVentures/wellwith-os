import { randomUUID } from 'node:crypto';
import { FieldValue, getFirestore, type DocumentData, type DocumentReference } from 'firebase-admin/firestore';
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
  throw new HttpsError('invalid-argument','Unsupported payroll operation.');
});
