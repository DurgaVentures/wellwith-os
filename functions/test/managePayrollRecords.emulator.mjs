import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId=process.env.GCLOUD_PROJECT||'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST||='127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST||='127.0.0.1:8080';
const app=initializeApp({projectId},'payroll-emulator-test');
const auth=getAuth(app), db=getFirestore(app);
const endpoint=`http://127.0.0.1:5001/${projectId}/asia-south1/managePayrollRecords`;
const suffix=Date.now(), preparer=`payroll-hr-${suffix}`, approver=`payroll-owner-${suffix}`, staff=`payroll-staff-${suffix}`;
const createdUsers=[], createdDocs=[];
async function token(uid,role){
  await auth.createUser({uid,email:`${uid}@example.test`,password:'test-password-123'});createdUsers.push(uid);
  await db.collection('users').doc(uid).set({uid,role,status:'active'});createdDocs.push(['users',uid]);
  const custom=await auth.createCustomToken(uid);
  const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
  const body=await response.json();assert.equal(response.ok,true,JSON.stringify(body));return body.idToken;
}
async function call(idToken,data){
 return fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${idToken}`},body:JSON.stringify({data})});
}
async function rejected(response,label){
 const body=await response.json();assert.equal(response.ok,false,`${label}: ${JSON.stringify(body)}`);assert.ok(body.error?.status,`${label}: missing error status`);
}
try{
 const preparerToken=await token(preparer,'hr'), approverToken=await token(approver,'owner'), staffToken=await token(staff,'cashier');
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date());
 const year=Number(parts.find(p=>p.type==='year').value), month=Number(parts.find(p=>p.type==='month').value);
 const previous=new Date(Date.UTC(year,month-2,1)), period=`${previous.getUTCFullYear()}-${String(previous.getUTCMonth()+1).padStart(2,'0')}`;
 const monthDays=new Date(Date.UTC(previous.getUTCFullYear(),previous.getUTCMonth()+1,0)).getUTCDate();
 const employeeId=`EMP-PAY-${suffix}`, reviewId=`attendancePeriodReview_${period}`;
 const employee={recordType:'employee',employeeCode:employeeId,name:'Payroll Emulator Employee',status:'active',joiningDate:`${period}-01`,basicSalary:30000,hra:5000,fixedAllowance:1000,otherAllowance:0,department:'Testing',designation:'Tester'};
 await db.collection('hrRecords').doc(employeeId).set(employee);createdDocs.push(['hrRecords',employeeId]);
 for(let day=1;day<=monthDays;day++){
  const date=`${period}-${String(day).padStart(2,'0')}`, id=`att_${employeeId}_${date.replaceAll('-','')}`;
  await db.collection('hrRecords').doc(id).set({recordType:'attendance',employeeId,employeeCode:employee.employeeCode,employeeName:employee.name,date,status:'Present',checkIn:'09:00',checkOut:'18:00'});
  createdDocs.push(['hrRecords',id]);
 }
 await db.collection('hrRecords').doc(reviewId).set({recordType:'attendancePeriodReview',month:period,status:'signed_off',reviewedThrough:`${period}-${String(monthDays).padStart(2,'0')}`,createdBy:preparer});
 await db.collection('hrRecords').doc(`attendancePeriodControl_${period}`).set({recordType:'attendancePeriodControl',month:period,status:'locked',currentReviewId:reviewId});
 createdDocs.push(['hrRecords',reviewId],['hrRecords',`attendancePeriodControl_${period}`]);

 await rejected(await call(null,{action:'createPayrollRun',month:period}), 'unauthenticated payroll');
 await rejected(await call(staffToken,{action:'createPayrollRun',month:period}), 'cashier payroll creation');
 await rejected(await call(preparerToken,{action:'createPayrollRun',month:'2026-13',attendancePeriodReviewId:reviewId}), 'invalid payroll month');
 const create=await call(preparerToken,{action:'createPayrollRun',month:period,testMode:false,attendancePeriodReviewId:reviewId,deductions:{[employeeId]:500},attendanceReviewAcknowledged:true,attendanceReviewNote:'Reviewed all attendance entries'});
 const createBody=await create.json();assert.equal(create.ok,true,JSON.stringify(createBody));
 const runId=createBody.result?.id;assert.ok(runId);createdDocs.push(['hrRecords',runId],['hrRecords',`payrollMonthLock_${period}`]);
 const run=(await db.collection('hrRecords').doc(runId).get()).data();
 assert.equal(run.status,'pending_review');assert.equal(run.totalDeductions,500);assert.equal(run.totalNet,roundTest(36000-500));
 const entryQuery=await db.collection('hrRecords').where('recordType','==','payrollEntry').where('runId','==',runId).get();
 assert.equal(entryQuery.size,1);createdDocs.push(['hrRecords',entryQuery.docs[0].id]);
 await rejected(await call(preparerToken,{action:'approvePayrollRun',runId,note:'Self approval is not permitted'}),'preparer self-approval');
 await rejected(await call(staffToken,{action:'approvePayrollRun',runId,note:'Unauthorised approval'}),'cashier approval');
 const approve=await call(approverToken,{action:'approvePayrollRun',runId,note:'Reviewed and approved by a second HR authority'});
 assert.equal(approve.ok,true,JSON.stringify(await approve.json()));
 assert.equal((await db.collection('hrRecords').doc(runId).get()).data().status,'processed_unpaid');
 await rejected(await call(approverToken,{action:'approvePayrollRun',runId,note:'Duplicate approval attempt'}),'duplicate approval');
 await rejected(await call(preparerToken,{action:'createPayrollRun',month:period,testMode:false,attendancePeriodReviewId:reviewId,deductions:{[employeeId]:500},attendanceReviewAcknowledged:true,attendanceReviewNote:'Reviewed all attendance entries'}),'duplicate payroll run');
 console.log('PASS: payroll creation, server-side calculation, role checks, attendance lock, and independent approval');
}catch(error){console.error(error);process.exitCode=1;}
finally{
 for(const [collection,id] of createdDocs){try{await db.collection(collection).doc(id).delete();}catch{}}
 for(const uid of createdUsers){try{await auth.deleteUser(uid);}catch{}}
 await app.delete();
}
function roundTest(value){return Math.round((value+Number.EPSILON)*100)/100;}
