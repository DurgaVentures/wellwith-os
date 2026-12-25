import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-manual-attendance';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const localHandler=process.env.MANUAL_ATTENDANCE_LOCAL_HANDLER==='1';
if(!localHandler)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=localHandler?initializeApp({projectId}):initializeApp({projectId},'manual-attendance-transport');
const db=getFirestore(app),auth=getAuth(app);
async function token(role,uid,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 if(localHandler)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(localHandler){
  const {createManualAttendance}=await import('../lib/hr/createManualAttendance.js');
  try{return {ok:true,body:{result:await createManualAttendance.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/createManualAttendance',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
const employee={recordType:'employee',employeeCode:'SYN-001',name:'Synthetic staff',status:'active'};
const input=(date='2026-12-15',extra={})=>({employeeId:'synthetic-staff-record',date,status:'Present',checkIn:'09:00',checkOut:'17:00',remarks:' test ',requestId:randomUUID(),...extra});
try{
 const hr=await token('hr','synthetic-hr'),owner=await token('owner','synthetic-owner'),admin=await token('super_admin','synthetic-super-admin'),manager=await token('manager','synthetic-manager'),staff=await token('cashier','synthetic-cashier'),inactive=await token('hr','synthetic-inactive','inactive');
 await db.doc('hrRecords/synthetic-staff-record').set(employee);
 await db.doc('hrRecords/synthetic-inactive-staff').set({...employee,status:'inactive'});
 const d=input();
 deny(await call(d),'UNAUTHENTICATED');
 for(const t of [manager,staff,inactive])deny(await call(d,t),'PERMISSION_DENIED');
 for(const patch of [{date:'2026-02-30'},{date:'2026-13-01'},{status:'arbitrary'},{checkIn:'24:00'},{checkOut:'08:00'},{remarks:'x'.repeat(2001)},{requestId:'bad'},{employeeId:'/'},{employeeName:'Forged'}])deny(await call({...d,...patch},hr),'INVALID_ARGUMENT');
 deny(await call({...d,employeeId:'no-such-employee'},hr),'FAILED_PRECONDITION');
 deny(await call({...d,employeeId:'synthetic-inactive-staff'},hr),'FAILED_PRECONDITION');
 await db.doc('staffShiftSessions/synthetic-staff_20261216').set({employeeId:d.employeeId,date:'2026-12-16'});
 deny(await call(input('2026-12-16'),hr),'FAILED_PRECONDITION');
 await db.doc('hrRecords/legacy-id').set({recordType:'attendance',employeeId:d.employeeId,date:'2026-12-17',employeeName:'Legacy',status:'Half day'});
 deny(await call(input('2026-12-17'),hr),'FAILED_PRECONDITION');
 await db.doc('hrRecords/attendancePeriodControl_2026-10').set({recordType:'attendancePeriodControl',month:'2026-10',status:'locked'});
 deny(await call(input('2026-10-01'),hr),'FAILED_PRECONDITION');
 await db.doc('hrRecords/attendancePeriodReview_2026-11').set({recordType:'attendancePeriodReview',month:'2026-11',status:'signed_off'});
 deny(await call(input('2026-11-01'),hr),'FAILED_PRECONDITION');
 assert.equal((await db.collection('hrManualAttendanceRequests').get()).size,0);
 const results=await Promise.all([call(d,hr),call(d,hr)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results));assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const doc=db.doc('hrRecords/att_synthetic-staff-record_20261215'),created=(await doc.get()).data();
 assert.equal(created.employeeName,employee.name);assert.equal(created.employeeCode,employee.employeeCode);assert.equal(created.createdBy,'synthetic-hr');assert.equal(created.remarks,'test');assert.equal(created.status,'Present');
 deny(await call({...d,status:'Absent'},hr),'ALREADY_EXISTS');
 deny(await call({...d,requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 assert.deepEqual((await doc.get()).data(),created);
 await db.doc('hrRecords/attendancePeriodControl_2026-11').set({recordType:'attendancePeriodControl',month:'2026-11',status:'open'});
 assert.ok((await call(input('2026-11-01',{status:'Half day'}),owner)).ok);
 assert.ok((await call(input('2026-12-18',{status:'Weekly off',checkIn:'',checkOut:''}),admin)).ok);
 const race=await Promise.all([call(input('2026-12-19'),hr),call(input('2026-12-19'),owner)]);
 assert.equal(race.filter(x=>x.ok).length,1);deny(race.find(x=>!x.ok),'FAILED_PRECONDITION');
 assert.equal((await db.collection('hrManualAttendanceRequests').get()).size,4);
 assert.deepEqual((await db.doc('hrRecords/synthetic-staff-record').get()).data(),employee);
 assert.equal((await db.collection('hrRecords').where('recordType','==','payrollRun').get()).size,0);
 console.log('Manual attendance: authenticated role and canonical create, duplicate and staff-punch protection, period lock, reopened period, replay and concurrent race passed');
}finally{await db.terminate();}
