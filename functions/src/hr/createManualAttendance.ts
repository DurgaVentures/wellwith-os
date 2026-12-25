import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','hr']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const statuses=new Set(['Present','Half day','Paid leave','Unpaid leave','Absent','Weekly off','Holiday']);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function dateOk(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const parsed=new Date(v+'T00:00:00Z');return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===v;
}
const timeOk=(v:unknown)=>typeof v==='string'&&(v===''||/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v));
// Existing new manual attendance entry only. Never overwrite a staff punch,
// existing attendance, employee, payroll review, salary or correction audit.
// Employee name/code and actor are server canonical; retries use a receipt.
export const createManualAttendance=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','HR management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='checkIn,checkOut,date,employeeId,remarks,requestId,status'||!idOk(d.employeeId)||!dateOk(d.date)||!statuses.has(d.status)||!timeOk(d.checkIn)||!timeOk(d.checkOut)||(d.checkIn&&d.checkOut&&d.checkOut<d.checkIn)||typeof d.remarks!=='string'||d.remarks.trim().length>2000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Select valid employee, attendance date, status and check-in/out times.');
 const id='att_'+d.employeeId+'_'+d.date.replaceAll('-',''),ref=db.collection('hrRecords').doc(id),employee=db.collection('hrRecords').doc(d.employeeId),receipt=db.collection('hrManualAttendanceRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 const remarks=d.remarks.trim(),digest=hash(JSON.stringify({employeeId:d.employeeId,date:d.date,status:d.status,checkIn:d.checkIn,checkOut:d.checkOut,remarks}));
 return db.runTransaction(async tx=>{
  const [profile,person,existing,prior]=await Promise.all([tx.get(actor),tx.get(employee),tx.get(ref),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','HR management access required.');
  if(prior.exists){
   const record=prior.data()!;
   if(record.uid!==uid||record.digest!==digest)throw new HttpsError('already-exists','Attendance request already used with different details.');
   return {id,replayed:true};
  }
  const e=person.data();
  if(!e||e.recordType!=='employee'||e.status!=='active'||typeof e.employeeCode!=='string'||typeof e.name!=='string'||!e.name)throw new HttpsError('failed-precondition','Existing employee details require review.');
  if(existing.exists)throw new HttpsError('failed-precondition','Attendance already exists. Refresh and use the existing correction workflow.');
  const month=d.date.slice(0,7);
  const [control,legacyReview,attendanceMatches,shiftMatches]=await Promise.all([
   tx.get(db.collection('hrRecords').doc('attendancePeriodControl_'+month)),
   tx.get(db.collection('hrRecords').where('recordType','==','attendancePeriodReview').where('month','==',month).limit(1)),
   tx.get(db.collection('hrRecords').where('employeeId','==',d.employeeId).where('date','==',d.date).where('recordType','==','attendance').limit(1)),
   tx.get(db.collection('staffShiftSessions').where('employeeId','==',d.employeeId).where('date','==',d.date).limit(1))
  ]);
  if((control.exists&&control.data()?.status!=='open')||(!control.exists&&!legacyReview.empty))throw new HttpsError('failed-precondition','Attendance period is locked. Reopen through the existing HR review workflow.');
  if(!attendanceMatches.empty||!shiftMatches.empty)throw new HttpsError('failed-precondition','Saved attendance or staff punch already exists. Refresh and review instead.');
  const stamp=FieldValue.serverTimestamp();
  tx.create(ref,{recordType:'attendance',employeeId:d.employeeId,employeeCode:e.employeeCode,employeeName:e.name,date:d.date,status:d.status,checkIn:d.checkIn,checkOut:d.checkOut,remarks,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,attendanceId:id,createdAt:stamp});
  return {id,replayed:false};
 });
});
