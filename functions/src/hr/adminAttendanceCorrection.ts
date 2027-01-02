import {createHash} from 'node:crypto';
import {FieldValue, Timestamp, type Firestore, type DocumentSnapshot, type QueryDocumentSnapshot, type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {requireStaffFeature} from '../administration/featureAccessPolicy.js';

const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message,{notApplied:true});};
const invalid=(message:string):never=>{throw new HttpsError('invalid-argument',message,{notApplied:true});};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const statuses=new Set(['Present','Half day','Paid leave','Unpaid leave','Absent','Weekly off','Holiday']);
const clock=(ms:number)=> {
 const d=new Date(ms+19800000).toISOString();
 return {date:d.slice(0,10),time:d.slice(11,16)};
};
const fields=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
const version=(snap:DocumentSnapshot|undefined)=>snap?.exists?[snap.id,snap.updateTime?.seconds,snap.updateTime?.nanoseconds]:null;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hhmm=(v:unknown):v is string=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const timeOrEmpty=(v:unknown):v is string=>v===''||hhmm(v);
const toStamp=(date:string,t:string)=>Timestamp.fromMillis(Date.parse(date+'T'+t+':00+05:30'));
function rawTime(v:unknown,date:string):string|null{
 if(v===null||v===undefined)return '';
 if(!(v instanceof Timestamp))return null;
 const parts=clock(v.toMillis());return parts.date===date?parts.time:null;
}
function single(docs:QueryDocumentSnapshot[],label:string){
 if(docs.length>1)fail('Multiple '+label+' records exist for this employee/date. Review duplicates first.');
 return docs[0];
}
function validateSession(row:DocumentSnapshot|undefined,employeeId:string,date:string){
 if(!row?.exists)return;
 const s=row.data()!;
 if(s.employeeId!==employeeId||s.date!==date||!id(s.staffUid)||row.id!==s.staffUid+'_'+date.replaceAll('-',''))fail('Session identity is inconsistent. Review the original record.');
}
async function readPeriod(tx:Transaction,db:Firestore,month:string){
 const hr=db.collection('hrRecords'),[control,lock,legacy,runs]=await Promise.all([
  tx.get(hr.doc('attendancePeriodControl_'+month)),tx.get(hr.doc('payrollMonthLock_'+month)),
  tx.get(hr.where('recordType','==','attendancePeriodReview').where('month','==',month).limit(101)),
  tx.get(hr.where('recordType','==','payrollRun').where('month','==',month).limit(101))
 ]);
 if(legacy.size>100||runs.size>100)fail('Attendance period history exceeds the review limit.');
 if(control.exists&&(control.get('recordType')!=='attendancePeriodControl'||control.get('month')!==month||control.get('status')!=='open'))fail('Attendance period is locked or requires review. Reopen it through the existing workflow.');
 if(!control.exists&&legacy.size)fail('A prior attendance sign-off exists. Reopen it through the existing workflow.');
 if(control.exists&&legacy.size){
  const auditId=control.get('lastReopenAuditId'),reviewId=control.get('currentReviewId');
  if(!id(auditId)||!id(reviewId)||!legacy.docs.some(d=>d.id===reviewId))return fail('Attendance reopening evidence is incomplete.');
  const audit=await tx.get(hr.doc(auditId));
  if(audit.get('recordType')!=='attendancePeriodReopen'||audit.get('month')!==month||audit.get('previousReviewId')!==reviewId||audit.get('newRevision')!==control.get('revision'))return fail('Attendance reopening evidence is incomplete.');
 }
 // Require an explicit valid void for every existing payroll run, including tests.
 for(const run of runs.docs){
  const prior=await tx.get(hr.doc('payrollVoid_'+run.id));
  if(!prior.exists||prior.get('recordType')!=='payrollVoid'||prior.get('runId')!==run.id||prior.get('month')!==month||prior.get('status')!=='voided')fail('Payroll already has an active or unverified run for this month.');
 }
 if(lock.exists){
  const runId=lock.get('runId');
  if(lock.get('recordType')!=='payrollMonthLock'||lock.get('month')!==month||!id(runId)||!runs.docs.some(d=>d.id===runId))fail('Payroll lock requires review.');
 }
 return [version(control),version(lock),legacy.docs.map(d=>version(d)),runs.docs.map(d=>version(d))];
}
/** A deliberate administrative correction of effective attendance and/or an existing lunch session.
 * Never writes raw staffShiftSessions (GPS, counter, punch receipt, status remain untouched),
 * staff allowance profiles, leave records, payroll or funds. The lunch correction preserves existing immutable audit.
 */
export async function adminAttendanceCorrection(db:Firestore,uid:string,claim:unknown,data:Record<string,unknown>,now:()=>number=Date.now){
 const action=data.action, historical=action==='reviewHistoricalAttendanceEntry'||action==='saveHistoricalAttendanceEntry',preview=action==='reviewAdminAttendanceCorrection'||action==='reviewHistoricalAttendanceEntry';
 if(claim!=='super_admin')throw new HttpsError('permission-denied','Only active Super Admin can correct staff attendance.');
 if(!fields(data,preview?['action','employeeId','date']:['action','employeeId','date','requestId','expected','attendance','lunch','reason'])||
  (!preview&&!historical&&action!=='saveAdminAttendanceCorrection')||!id(data.employeeId)||!day(data.date))return invalid('Choose employee and valid India work date.');
 const employeeId=data.employeeId,date=data.date,month=date.slice(0,7);
 if(date>clock(now()).date)return invalid('Future work dates cannot be corrected.');
 if(historical&&date>=clock(now()).date)return invalid('Historical entry requires an original work date before today.');
 const reason=preview?'':typeof data.reason==='string'?data.reason.trim():'';
 if(!preview&&(reason.length<8||reason.length>500||typeof data.requestId!=='string'||! /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.requestId)||typeof data.expected!=='string'||! /^[a-f0-9]{64}$/.test(data.expected)))return invalid('Provide the reviewed version, request ID and correction reason (8–500 characters).');
 let attendance:{status:string;checkIn:string;checkOut:string;remarks:string}|null=null,lunch:{startTime:string;endTime:string}|null=null;
 if(!preview){
  if(data.attendance!==null){
   if(!fields(data.attendance,['status','checkIn','checkOut','remarks'])||typeof data.attendance.status!=='string'||!statuses.has(data.attendance.status)||!timeOrEmpty(data.attendance.checkIn)||!timeOrEmpty(data.attendance.checkOut)||data.attendance.checkOut&&(!data.attendance.checkIn||data.attendance.checkOut<data.attendance.checkIn)||typeof data.attendance.remarks!=='string'||data.attendance.remarks.trim().length>500)return invalid('Choose a valid attendance status and same-day times. Overnight changes need HR review.');
   attendance={status:data.attendance.status,checkIn:data.attendance.checkIn,checkOut:data.attendance.checkOut,remarks:data.attendance.remarks.trim()};
  }
  if(data.lunch!==null){
   if(!fields(data.lunch,['startTime','endTime'])||!hhmm(data.lunch.startTime)||!timeOrEmpty(data.lunch.endTime)||data.lunch.endTime&&data.lunch.endTime<data.lunch.startTime)return invalid('Provide valid same-day lunch times.');
   lunch={startTime:data.lunch.startTime,endTime:data.lunch.endTime};
  }
  if(!attendance&&!lunch)return invalid('Choose at least one correction.');
 }
 const hr=db.collection('hrRecords'),actorRef=db.collection('users').doc(uid),employeeRef=hr.doc(employeeId);
 const requestId=preview?'':String(data.requestId),receipt=preview?null:db.collection('adminAttendanceCorrectionReceipts').doc(uid+'_'+requestId);
 const requestDigest=preview?'':digest(historical?[action,employeeId,date,data.expected,attendance,lunch,reason]:[employeeId,date,data.expected,attendance,lunch,reason]);
 return db.runTransaction(async tx=>{
  const actor=await tx.get(actorRef);
  if(actor.get('role')!=='super_admin'||actor.get('status')!=='active')throw new HttpsError('permission-denied','Only active Super Admin can correct staff attendance.');
  if(historical)await requireStaffFeature(uid,'lunchAdmin.historical_entry',tx);
  const prior=receipt?await tx.get(receipt):null;
  if(prior?.exists){
   if(prior.get('digest')!==requestDigest||prior.get('actorUid')!==uid)return fail('Request ID belongs to a different correction.');
   return {action:'corrected',requestId,replayed:true,attendanceAuditId:prior.get('attendanceAuditId')??null,lunchAuditId:prior.get('lunchAuditId')??null};
  }
  const employee=await tx.get(employeeRef),e=employee.data();
  if(e?.recordType!=='employee'||typeof e.name!=='string'||!e.name||typeof e.employeeCode!=='string'||!day(e.joiningDate)||date<e.joiningDate)return fail('Employee or work date requires review.');
  const historicalLunchId='historicalLunch_'+employeeId+'_'+date.replaceAll('-','');
  const [period,manualSnap,shiftSnap,lunchSnap,canonical,pendingRequests,overlaySnap,overlayCanonical]=await Promise.all([
   readPeriod(tx,db,month),
   tx.get(hr.where('recordType','==','attendance').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
   tx.get(db.collection('staffShiftSessions').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
   tx.get(db.collection('staffLunchSessions').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
   tx.get(hr.doc('att_'+employeeId+'_'+date.replaceAll('-',''))),
   tx.get(hr.where('recordType','==','attendanceCorrectionRequest').where('employeeId','==',employeeId).where('date','==',date).where('status','==','pending').limit(1)),
   tx.get(hr.where('recordType','==','historicalAttendanceLunch').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
   tx.get(hr.doc(historicalLunchId))
  ]);
  if(!pendingRequests.empty)return fail('A staff correction request is pending for this workday. Resolve it in Staff Portal → Punch corrections first.');
  const manual=single(manualSnap.docs,'attendance'),shift=single(shiftSnap.docs,'punch'),session=single(lunchSnap.docs,'lunch'),overlay=single(overlaySnap.docs,'historical lunch');
  if(overlayCanonical.exists&&overlayCanonical.id!==overlay?.id||overlay&&overlay.id!==historicalLunchId||overlay&&session)return fail('Historical and device lunch records conflict. Review the original records.');
  if(overlay&&(!hhmm(overlay.get('startTime'))||!hhmm(overlay.get('endTime'))||overlay.get('endTime')<=overlay.get('startTime')))return fail('Historical lunch record requires review.');
  validateSession(shift,employeeId,date);validateSession(session,employeeId,date);
  if(shift&&session&&shift.get('staffUid')!==session.get('staffUid'))return fail('Punch and lunch records have different staff identities.');
  if(canonical.exists&&canonical.id!==manual?.id)return fail('Canonical attendance ID is occupied by a conflicting record.');
  const rawIn=rawTime(shift?.get('checkInAt'),date),rawOut=rawTime(shift?.get('checkOutAt'),date);
  const storedStart=rawTime(session?.get('lunchStartedAt'),date),storedEnd=rawTime(session?.get('lunchEndedAt'),date);
  const effective=manual?{status:manual.get('status'),checkIn:manual.get('checkIn'),checkOut:manual.get('checkOut'),remarks:manual.get('remarks')??''}:shift?{status:'Present',checkIn:rawIn,checkOut:rawOut,remarks:'Staff self-service punch'}:null;
  const punchSupported=!!effective&&timeOrEmpty(effective.checkIn)&&timeOrEmpty(effective.checkOut)&&statuses.has(effective.status)&&typeof effective.remarks==='string'&&rawIn!==null&&rawOut!==null&&(!shift||['checked_in','completed'].includes(shift.get('status')))&&(!shift||!!rawIn&&(shift.get('status')==='completed'?!!rawOut:rawOut===''))&&(!effective.checkIn||!effective.checkOut||effective.checkOut>=effective.checkIn);
  const allowance=session?.get('allowanceMinutes');
  const lunchSupported=!!session&&!!storedStart&&storedEnd!==null&&['on_break','completed'].includes(session.get('status'))&&Number.isInteger(allowance)&&allowance>=0&&allowance<=1440&&(session.get('status')==='completed'?!!storedEnd&&storedEnd>=storedStart:storedEnd==='');
  const history=preview&&manual?await tx.get(hr.where('recordType','==','attendanceCorrection').where('attendanceId','==',manual.id).limit(101)):null;
  const matchingHistory=history?.docs.filter(d=>d.get('employeeId')===employeeId&&d.get('date')===date)??[];
  const auditSummary={attendanceCount:history&&history.size<=100&&matchingHistory.length===history.size?matchingHistory.length:history?null:0,lunchLastCorrectionId:typeof session?.get('lastCorrectionId')==='string'?session.get('lastCorrectionId'):null};
  const observed=digest([version(employee),version(manual),version(shift),version(session),version(canonical),period,version(overlay)]);
  const result={action:'review',employeeId,date,expected:observed,employeeName:e.name,employeeCode:e.employeeCode,auditSummary,rawPunch:shift?{checkIn:rawIn,checkOut:rawOut,status:shift.get('status')}:null,effectiveAttendance:effective,punchSupported,actualLunch:session?{startTime:storedStart,endTime:storedEnd,status:session.get('status'),allowanceMinutes:allowance}:null,lunchSupported,defaultAllowanceMinutes:Number.isInteger(e.lunchAllowanceMinutes)?e.lunchAllowanceMinutes:null,historicalEntry:historical,canCreateAttendance:historical&&!manual&&!shift,canEnterHistoricalLunch:historical&&!session, historicalLunch:overlay?{startTime:overlay.get('startTime'),endTime:overlay.get('endTime'),source:'historical_manual'}:null};
  if(preview)return result;
  if(data.expected!==observed)return fail('Attendance changed since review. Reload and review again.');
  if(!receipt)return fail('Correction receipt unavailable.');
  const t=now(),today=clock(t);
  if(date>today.date)return invalid('Future work dates cannot be corrected.');
  const validPast=(time:string)=>!time||toStamp(date,time).toMillis()<=t;
  if(attendance&&((!punchSupported||!effective)&&!(historical&&!manual&&!shift)||!validPast(attendance.checkIn)||!validPast(attendance.checkOut)))return fail('No safe same-day recorded attendance correction is available.');
  if(lunch&&((!lunchSupported||!session)&&!(historical&&!session)||!validPast(lunch.startTime)||!validPast(lunch.endTime)||session?.get('status')==='completed'&&!lunch.endTime))return fail('No safe same-day recorded lunch correction is available.');
  if(historical&&lunch&&session)return fail('Device lunch records must use the existing audited correction workflow.');
  // Historical entries use completed India-local workdays, not live punches. New lunch must fit an effective workday.
  if(historical||overlay){
   const effectiveNext=attendance??effective;
   const lunchNext=lunch??(overlay?{startTime:overlay.get('startTime'),endTime:overlay.get('endTime')}:session?{startTime:storedStart,endTime:storedEnd}:null);
   if(!effectiveNext)return fail('Record effective attendance before adding lunch.');
   if(['Present','Half day'].includes(effectiveNext.status)){
    if(!hhmm(effectiveNext.checkIn)||!hhmm(effectiveNext.checkOut)||effectiveNext.checkOut<=effectiveNext.checkIn)return invalid('Historical workdays require completed same-day attendance.');
   }else if(effectiveNext.checkIn||effectiveNext.checkOut||lunchNext)return invalid('Non-working attendance cannot contain work or lunch times.');
   if(lunchNext&&(!hhmm(lunchNext.startTime)||!hhmm(lunchNext.endTime)||lunchNext.endTime<=lunchNext.startTime||typeof effectiveNext.checkIn!=='string'||typeof effectiveNext.checkOut!=='string'||lunchNext.startTime<effectiveNext.checkIn||lunchNext.endTime>effectiveNext.checkOut))return invalid('Lunch must be a completed break within the effective workday.');
  }
  // Do not finish a current active shift or invent a physical GPS checkout. Effective HR records only.
  const attChanged=!!attendance&&(!effective||attendance.status!==effective.status||attendance.checkIn!==effective.checkIn||attendance.checkOut!==effective.checkOut||attendance.remarks!==effective.remarks);
  const lunchChanged=!!lunch&&(lunch.startTime!==(overlay?.get('startTime')??storedStart)||lunch.endTime!==(overlay?.get('endTime')??storedEnd));
  if(!attChanged&&!lunchChanged)return invalid('No correction was made.');
  const atId=attChanged?'adminAttendanceCorrection_'+uid+'_'+requestId:null,luId=lunchChanged?'adminLunchCorrection_'+uid+'_'+requestId:null,ts=FieldValue.serverTimestamp();
  if(attChanged&&attendance&&atId){
   const target=manual?.ref??canonical.ref;
   const payload={recordType:'attendance',employeeId,employeeCode:e.employeeCode,employeeName:e.name,date,status:attendance.status,checkIn:attendance.checkIn,checkOut:attendance.checkOut,remarks:attendance.remarks,updatedAt:ts,updatedBy:uid};
   if(manual)tx.update(target,payload);else tx.create(target,{...payload,source:shift?'hr_reviewed_from_staff_punch':'historical_manual',createdAt:ts,createdBy:uid});
   tx.create(hr.doc(atId),{recordType:'attendanceCorrection',attendanceId:target.id,employeeId,employeeCode:e.employeeCode,employeeName:e.name,date,oldStatus:effective?.status??null,newStatus:attendance.status,oldCheckIn:effective?.checkIn??null,newCheckIn:attendance.checkIn,oldCheckOut:effective?.checkOut??null,newCheckOut:attendance.checkOut,oldRemarks:effective?.remarks??null,newRemarks:attendance.remarks,reason,originalStaffShiftId:shift?.id??null,originalCheckInAt:shift?.get('checkInAt')??null,originalCheckOutAt:shift?.get('checkOutAt')??null,createdAt:ts,createdBy:uid});
  }
  if(lunchChanged&&lunch&&session&&luId){
   const start=toStamp(date,lunch.startTime),end=lunch.endTime?toStamp(date,lunch.endTime):null;
   tx.create(db.collection('staffLunchCorrections').doc(luId),{sessionId:session.id,staffUid:session.get('staffUid'),employeeId,employeeName:e.name,date,oldLunchStartedAt:session.get('lunchStartedAt')??null,oldLunchEndedAt:session.get('lunchEndedAt')??null,newLunchStartedAt:start,newLunchEndedAt:end,reason,correctedBy:uid,createdAt:ts});
   tx.update(session.ref,{lunchStartedAt:start,lunchEndedAt:end,status:end?'completed':'on_break',lastCorrectionId:luId,correctedAt:ts,correctedBy:uid});
  }
  if(lunchChanged&&lunch&&!session&&historical&&luId){
   const payload={recordType:'historicalAttendanceLunch',employeeId,date,startTime:lunch.startTime,endTime:lunch.endTime,source:'historical_manual',lastCorrectionId:luId,updatedAt:ts,updatedBy:uid};
   if(overlay)tx.update(overlay.ref,payload);else tx.create(overlayCanonical.ref,{...payload,createdAt:ts,createdBy:uid});
   tx.create(hr.doc(luId),{recordType:'historicalAttendanceLunchAudit',employeeId,date,lunchId:historicalLunchId,oldStartTime:overlay?.get('startTime')??null,oldEndTime:overlay?.get('endTime')??null,newStartTime:lunch.startTime,newEndTime:lunch.endTime,reason,createdAt:ts,createdBy:uid});
  }
  tx.create(receipt,{actorUid:uid,digest:requestDigest,attendanceAuditId:atId,lunchAuditId:luId,createdAt:ts});
  return {action:'corrected',requestId,replayed:false,attendanceAuditId:atId,lunchAuditId:luId};
 });
}
