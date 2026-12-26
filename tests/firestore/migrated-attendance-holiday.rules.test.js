import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp} from 'firebase/firestore';
let env;const staff='staff',other='other',hr='hr',admin='admin',date='2026-12-24',day='20261224';
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const [uid,role] of [[staff,'cashier'],[other,'cashier'],[hr,'hr'],[admin,'super_admin']])await setDoc(doc(db,'users',uid),{role,status:'active'});
  await setDoc(doc(db,'staffAttendanceProfiles',staff),{employeeId:'emp',employeeName:'Synthetic staff',lunchAllowanceMinutes:60,gpsRequired:false,status:'active'});
  await setDoc(doc(db,'staffShiftSessions',staff+'_'+day),{staffUid:staff,employeeId:'emp',status:'checked_in',date,checkInAt:new Date()});
  await setDoc(doc(db,'staffLunchSessions',staff+'_'+day),{staffUid:staff,employeeId:'emp',status:'on_break',date,lunchStartedAt:new Date()});
  await setDoc(doc(db,'staffLunchCorrections','audit'),{staffUid:staff,employeeId:'emp'});
  await setDoc(doc(db,'hrRecords','correction'),{recordType:'attendanceCorrectionRequest',staffUid:staff,employeeId:'emp',status:'pending'});
  await setDoc(doc(db,'hrRecords','emp'),{recordType:'employee',employeeId:'emp',employeeCode:'E1',name:'Synthetic employee',status:'active'});
 });
});
after(async()=>env?.cleanup());
describe('retired staff punch, lunch and request writes remain private callable-only',()=>{
 it('preserves own shift/lunch and HR reads, including missing own session',async()=>{
  const a=env.authenticatedContext(staff).firestore(),b=env.authenticatedContext(other).firestore(),h=env.authenticatedContext(hr).firestore();
  for(const c of ['staffShiftSessions','staffLunchSessions']){
   await assertSucceeds(getDoc(doc(a,c,staff+'_'+day)));await assertSucceeds(getDoc(doc(a,c,staff+'_20261225')));
   await assertFails(getDoc(doc(b,c,staff+'_'+day)));await assertSucceeds(getDoc(doc(h,c,staff+'_'+day)));
  }
  await assertFails(getDoc(doc(a,'staffLunchCorrections','audit')));await assertSucceeds(getDoc(doc(h,'staffLunchCorrections','audit')));
  await assertSucceeds(getDoc(doc(a,'hrRecords','correction')));await assertFails(getDoc(doc(b,'hrRecords','correction')));await assertSucceeds(getDoc(doc(h,'hrRecords','correction')));
 });
 it('denies formerly valid self check-in/out, lunch start/end and HR correction decisions',async()=>{
  const a=env.authenticatedContext(staff).firestore(),h=env.authenticatedContext(hr).firestore();
  await assertFails(setDoc(doc(a,'staffShiftSessions',staff+'_20261225'),{employeeId:'emp',staffUid:staff,employeeName:'Synthetic staff',date:'2026-12-25',status:'checked_in',checkInAt:serverTimestamp(),createdAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(a,'staffShiftSessions',staff+'_'+day),{status:'completed',checkOutAt:serverTimestamp()}));
  await assertFails(setDoc(doc(a,'staffLunchSessions',staff+'_20261225'),{staffUid:staff,employeeId:'emp',employeeName:'Synthetic staff',date:'2026-12-25',status:'on_break',allowanceMinutes:60,startedBy:staff,lunchStartedAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(a,'staffLunchSessions',staff+'_'+day),{status:'completed',endedBy:staff,lunchEndedAt:serverTimestamp()}));
  await assertFails(setDoc(doc(a,'hrRecords','attendanceCorrectionRequest_'+staff+'_20261224'),{recordType:'attendanceCorrectionRequest',staffUid:staff,employeeId:'emp',employeeName:'Synthetic staff',employeeCode:'E1',date,status:'pending',requestedStatus:'Present',requestedCheckIn:'09:00',requestedCheckOut:'17:00',reason:'Synthetic correction',createdBy:staff}));
  await assertFails(updateDoc(doc(h,'hrRecords','correction'),{status:'approved',decisionNote:'Synthetic approval',decidedBy:hr,decidedAt:serverTimestamp(),updatedAt:serverTimestamp()}));
  const root=env.authenticatedContext(admin).firestore();
  await assertFails(updateDoc(doc(root,'staffLunchSessions',staff+'_'+day),{status:'completed',correctedBy:admin,correctedAt:serverTimestamp()}));
  await assertFails(setDoc(doc(root,'staffLunchCorrections','new'),{sessionId:staff+'_'+day,staffUid:staff,employeeId:'emp',date,reason:'Synthetic correction',correctedBy:admin,createdAt:serverTimestamp(),newLunchStartedAt:new Date(),newLunchEndedAt:new Date()}));
  await assertFails(deleteDoc(doc(root,'staffLunchSessions',staff+'_'+day)));
 });
 it('preserves legacy HR attendance creation still used by HrPayroll',async()=>{
  const h=env.authenticatedContext(hr).firestore();
  await assertSucceeds(setDoc(doc(h,'hrRecords','attendance'),{recordType:'attendance',employeeId:'emp',employeeCode:'E1',employeeName:'Synthetic employee',date,status:'Present',createdBy:hr}));
 });
});
