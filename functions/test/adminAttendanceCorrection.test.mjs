import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {manageHrRecords} from '../lib/hr/manageHrRecords.js';
const project='demo-admin-attendance-correction';
if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST??'')||process.env.GCLOUD_PROJECT!==project)throw Error('Isolated demo emulator required.');
const app=initializeApp({projectId:project});const db=getFirestore(app);
const actor='synthetic-admin',staff='synthetic-staff';
const date='2026-11-12',month='2026-11';
const ts=(x)=>Timestamp.fromDate(new Date(date+'T'+x+':00+05:30'));
const att=(id)=>'att_'+id+'_'+date.replaceAll('-','');
const what=(id)=>db.doc('staffShiftSessions/'+staff+'-'+id+'_'+date.replaceAll('-',''));
const lunchRef=(id)=>db.doc('staffLunchSessions/'+staff+'-'+id+'_'+date.replaceAll('-',''));
const call=(data,role='super_admin',uid=actor)=>manageHrRecords.run({data,auth:{uid,token:{role}}});
const review=(id)=>call({action:'reviewAdminAttendanceCorrection',employeeId:id,date});
const req=(id,expected,requestId,change={})=>({action:'saveAdminAttendanceCorrection',employeeId:id,date,requestId,expected,attendance:{status:'Half day',checkIn:'09:15',checkOut:'17:15',remarks:'Synthetic verified correction'},lunch:{startTime:'13:05',endTime:'13:40'},reason:'Synthetic admin audit reason',...change});
const rid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
async function seed(id,changes={}){
 await db.doc('users/'+actor).set({role:'super_admin',status:'active'});
 await db.doc('hrRecords/'+id).set({recordType:'employee',employeeCode:'DEMO',name:'Synthetic employee',joiningDate:'2026-01-01',status:'active',lunchAllowanceMinutes:90});
 await what(id).set({employeeId:id,staffUid:staff+'-'+id,employeeName:'Synthetic employee',date,status:'completed',checkInAt:ts('09:00'),checkOutAt:ts('17:00'),checkInLocation:{latitude:1,longitude:1},checkOutSite:{siteId:'synthetic-site'},...changes});
 await lunchRef(id).set({employeeId:id,employeeName:'Synthetic employee',staffUid:staff+'-'+id,date,allowanceMinutes:60,lunchStartedAt:ts('13:00'),lunchEndedAt:ts('13:30'),status:'completed'});
}
test('combined effective status, punch, remarks and lunch correction preserves original GPS/source, allowance and replay',async()=>{
 await seed('first');const before=(await what('first').get()).data();const p=await review('first');
 assert.equal(p.rawPunch.checkIn,'09:00');assert.equal(p.effectiveAttendance.status,'Present');assert.equal(p.actualLunch.allowanceMinutes,60);assert.equal(p.defaultAllowanceMinutes,90);
 const data=req('first',p.expected,rid(1));const r=await call(data);assert.equal(r.action,'corrected');assert.equal(r.replayed,false);
 assert.deepEqual((await what('first').get()).data(),before);
 const record=(await db.doc('hrRecords/'+att('first')).get()).data();assert.equal(record.status,'Half day');assert.equal(record.checkIn,'09:15');assert.equal(record.checkOut,'17:15');assert.equal(record.remarks,'Synthetic verified correction');
 const audit=(await db.doc('hrRecords/'+r.attendanceAuditId).get()).data();assert.equal(audit.oldStatus,'Present');assert.equal(audit.newStatus,'Half day');assert.equal(audit.oldCheckIn,'09:00');assert.equal(audit.newCheckOut,'17:15');assert.equal(audit.reason,data.reason);assert.equal(audit.createdBy,actor);
 const corrected=(await lunchRef('first').get()).data();assert.equal(corrected.allowanceMinutes,60);assert.equal(corrected.lunchStartedAt.toMillis(),ts('13:05').toMillis());
 const lunchAudit=(await db.doc('staffLunchCorrections/'+r.lunchAuditId).get()).data();assert.equal(lunchAudit.oldLunchStartedAt.toMillis(),ts('13:00').toMillis());assert.equal(lunchAudit.newLunchEndedAt.toMillis(),ts('13:40').toMillis());
 assert.equal((await call(data)).replayed,true);await assert.rejects(call({...data,reason:'Different valid reason'}),/different correction/);
 assert.equal((await db.collection('hrRecords').where('recordType','==','payrollRun').get()).size,0);
 assert.equal((await db.collection('cashierShifts').get()).size,0);
});
test('authorization: role claims and fresh active profile required; denied cannot preview or replay',async()=>{
 for(const [claim,uid,role,status] of [['owner','owner','owner','active'],['super_admin','stale','cashier','active'],['super_admin','inactive','super_admin','inactive']]){
  await db.doc('users/'+uid).set({role,status});await assert.rejects(call({action:'reviewAdminAttendanceCorrection',employeeId:'first',date},claim,uid),e=>e.code==='permission-denied');
 }
 await assert.rejects(manageHrRecords.run({data:{action:'reviewAdminAttendanceCorrection',employeeId:'first',date}}),/Sign in/);
});
test('stale preview and conflicting duplicate, cross-midnight raw time blocked without rewriting source',async()=>{
 await seed('stale');const p=await review('stale');await what('stale').update({checkInAt:ts('09:05')});
 await assert.rejects(call(req('stale',p.expected,rid(2))),/changed since review/);
 assert.equal((await db.doc('hrRecords/'+att('stale')).get()).exists,false);
 await seed('duplicate');await db.doc('hrRecords/duplicate-manual-1').set({recordType:'attendance',employeeId:'duplicate',date});await db.doc('hrRecords/duplicate-manual-2').set({recordType:'attendance',employeeId:'duplicate',date});
 await assert.rejects(review('duplicate'),/Multiple attendance/);
 await seed('overnight',{checkOutAt:Timestamp.fromDate(new Date('2026-11-13T01:00:00+05:30'))});
 const o=await review('overnight');assert.equal(o.punchSupported,false);assert.equal(o.rawPunch.checkOut,null);
 await assert.rejects(call(req('overnight',o.expected,rid(3))),/No safe same-day/);
});
test('locked month, legacy review and active payroll block correction; void+reopen permits existing workflow',async()=>{
 await seed('protected');const p=await review('protected');const hr=db.collection('hrRecords');
 const control=hr.doc('attendancePeriodControl_'+month),legacy=hr.doc('legacy-signoff'),run=hr.doc('synthetic-run'),lock=hr.doc('payrollMonthLock_'+month);
 await control.set({recordType:'attendancePeriodControl',month,status:'locked'});await assert.rejects(call(req('protected',p.expected,rid(4))),/locked/);await control.delete();
 await legacy.set({recordType:'attendancePeriodReview',month,status:'signed_off'});await assert.rejects(review('protected'),/prior attendance sign-off/);
 await hr.doc('demo-reopen').set({recordType:'attendancePeriodReopen',month,previousReviewId:legacy.id,newRevision:2});
 await control.set({recordType:'attendancePeriodControl',month,status:'open',revision:2,lastReopenAuditId:'demo-reopen',currentReviewId:legacy.id});
 await run.set({recordType:'payrollRun',month,status:'processed_unpaid'});await lock.set({recordType:'payrollMonthLock',month,runId:run.id});
 await assert.rejects(review('protected'),/active or unverified run/);await hr.doc('payrollVoid_'+run.id).set({recordType:'payrollVoid',runId:run.id,month,status:'voided'});
 const q=await review('protected');assert.equal(q.punchSupported,true);assert.equal((await db.doc('hrRecords/'+att('protected')).get()).exists,false);
 await Promise.all([control.delete(),legacy.delete(),run.delete(),lock.delete(),hr.doc('payrollVoid_'+run.id).delete(),hr.doc('demo-reopen').delete()]);
});
test('missing source, no-op, invalid future and cross-midnight proposed values, completed lunch cannot reopen',async()=>{
 await seed('limits');const p=await review('limits');
 await assert.rejects(call(req('limits',p.expected,rid(5),{attendance:null,lunch:{startTime:'13:00',endTime:'13:30'}})),/No correction/);
 await assert.rejects(call(req('limits',p.expected,rid(6),{attendance:null,lunch:{startTime:'13:00',endTime:''}})),/No safe same-day/);
 await assert.rejects(call(req('limits',p.expected,rid(7),{attendance:{status:'Present',checkIn:'22:00',checkOut:'01:00',remarks:''}})),/valid attendance status/);
 await assert.rejects(call({action:'reviewAdminAttendanceCorrection',employeeId:'limits',date:'2099-01-01'}),/Future/);
 await what('limits').delete();await lunchRef('limits').delete();const q=await review('limits');assert.equal(q.punchSupported,false);assert.equal(q.lunchSupported,false);await assert.rejects(call(req('limits',q.expected,rid(8))),/No safe same-day/);
});
test('pending staff requests block admin review and invalidate an already reviewed correction',async()=>{
 await seed('pending');const p=await review('pending');
 const request=db.doc('hrRecords/pending-staff-request');
 await request.set({recordType:'attendanceCorrectionRequest',employeeId:'pending',date,status:'pending',staffUid:staff+'-pending'});
 await assert.rejects(review('pending'),/staff correction request is pending/);
 await assert.rejects(call(req('pending',p.expected,rid(9))),/staff correction request is pending/);
 assert.equal((await db.doc('hrRecords/'+att('pending')).get()).exists,false);
 await request.update({status:'rejected'});assert.equal((await review('pending')).punchSupported,true);
});
test.after(async()=>deleteApp(app));
