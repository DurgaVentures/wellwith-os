import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId=process.env.GCLOUD_PROJECT||'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST||='127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST||='127.0.0.1:8080';
const app=initializeApp({projectId},'payroll-payment-lifecycle-test');
const auth=getAuth(app),db=getFirestore(app);
const endpoint=`http://127.0.0.1:5001/${projectId}/asia-south1/managePayrollRecords`;
const suffix=Date.now(),createdUsers=[],createdDocs=[];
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
 const body=await response.json();assert.equal(response.ok,false,`${label}: ${JSON.stringify(body)}`);assert.ok(body.error?.status,`${label}: missing callable error status`);
}
function remember(collection,id){createdDocs.push([collection,id]);}
async function createRun(runId,entryId,employeeId,{paid=0,testMode=false,status='processed_unpaid'}={}){
 const month='2026-11';
 await db.collection('hrRecords').doc(runId).set({recordType:'payrollRun',runNo:`PAY-${runId}`,month,employeeCount:1,employeeIds:[employeeId],totalGross:1000,totalDeductions:0,totalNet:1000,paidAmount:paid,balanceDue:1000-paid,paymentStatus:paid?'partial':'unpaid',status,approvalStatus:status==='processed_unpaid'?'approved':'pending_review',testMode,createdBy:'another-hr'});
 await db.collection('hrRecords').doc(entryId).set({recordType:'payrollEntry',runId,runNo:`PAY-${runId}`,month,employeeId,employeeCode:employeeId,employeeName:'Payment Test Employee',netPayable:1000,paidAmount:paid,balanceDue:1000-paid,paymentStatus:paid?'partial':'unpaid',testMode});
 await db.collection('hrRecords').doc(`payrollMonthLock_${month}`).set({recordType:'payrollMonthLock',month,runId,runNo:`PAY-${runId}`,lastVoidRecordId:''});
 remember('hrRecords',runId);remember('hrRecords',entryId);remember('hrRecords',`payrollMonthLock_${month}`);
}
try{
 const hrToken=await token(`hr-payment-${suffix}`,'hr');
 const cashierToken=await token(`cashier-payment-${suffix}`,'cashier');
 const runId=`run-payment-${suffix}`,entryId=`entry-payment-${suffix}`,employeeId=`employee-payment-${suffix}`;
 await createRun(runId,entryId,employeeId);
 await rejected(await call(cashierToken,{action:'recordSalaryPayment',payrollEntryId:entryId,amount:100,paymentDate:'2026-12-16',paymentMode:'Cash',reference:'',notes:''}),'cashier payment');
 await rejected(await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:entryId,amount:100,paymentDate:'2026-02-30',paymentMode:'Cash',reference:'',notes:''}),'invalid payment date');
 await rejected(await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:entryId,amount:1001,paymentDate:'2026-12-16',paymentMode:'Cash',reference:'',notes:''}),'overpayment');
 const paymentResponse=await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:entryId,amount:250,paymentDate:'2026-12-16',paymentMode:'UPI',reference:`UTR-${suffix}`,notes:'First instalment'});
 const paymentBody=await paymentResponse.json();assert.equal(paymentResponse.ok,true,JSON.stringify(paymentBody));
 const paymentId=paymentBody.result?.id;assert.ok(paymentId);remember('hrRecords',paymentId);remember('salaryPaymentReferences',`UTR${suffix}`);
 let entry=(await db.collection('hrRecords').doc(entryId).get()).data();
 let run=(await db.collection('hrRecords').doc(runId).get()).data();
 assert.equal(entry.paidAmount,250);assert.equal(entry.balanceDue,750);assert.equal(run.paidAmount,250);
 const duplicateRun=`run-duplicate-${suffix}`,duplicateEntry=`entry-duplicate-${suffix}`;
 await createRun(duplicateRun,duplicateEntry,`employee-duplicate-${suffix}`,{month:'2026-10'});
 await rejected(await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:duplicateEntry,amount:100,paymentDate:'2026-12-16',paymentMode:'UPI',reference:`UTR-${suffix}`,notes:''}),'duplicate transaction reference');
 const reverse=await call(hrToken,{action:'reverseSalaryPayment',paymentId,reason:'Incorrect UPI payment recorded'});
 const reverseBody=await reverse.json();assert.equal(reverse.ok,true,JSON.stringify(reverseBody));
 const reversalId=`salaryPaymentReversal_${paymentId}`;remember('hrRecords',reversalId);
 entry=(await db.collection('hrRecords').doc(entryId).get()).data();run=(await db.collection('hrRecords').doc(runId).get()).data();
 assert.equal(entry.paidAmount,0);assert.equal(entry.balanceDue,1000);assert.equal(run.paidAmount,0);
 await rejected(await call(hrToken,{action:'reverseSalaryPayment',paymentId,reason:'Duplicate reversal request'}),'duplicate reversal');
 const voidResponse=await call(hrToken,{action:'voidPayrollRun',runId,reason:'Incorrect payroll run created'});
 const voidBody=await voidResponse.json();assert.equal(voidResponse.ok,true,JSON.stringify(voidBody));
 remember('hrRecords',`payrollVoid_${runId}`);
 const lock=(await db.collection('hrRecords').doc(`payrollMonthLock_2026-11`).get()).data();
 assert.equal(lock.lastVoidRecordId,`payrollVoid_${runId}`);
 await rejected(await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:entryId,amount:100,paymentDate:'2026-12-16',paymentMode:'Cash',reference:'',notes:''}),'payment after void');
 const paidRun=`run-paid-${suffix}`,paidEntry=`entry-paid-${suffix}`;
 await createRun(paidRun,paidEntry,`employee-paid-${suffix}`,{paid:100,month:'2026-09'});
 await rejected(await call(hrToken,{action:'voidPayrollRun',runId:paidRun,reason:'Try voiding a paid run'}),'void run with existing payment');
 const testRun=`run-test-${suffix}`,testEntry=`entry-test-${suffix}`;
 await createRun(testRun,testEntry,`employee-test-${suffix}`,{testMode:true,month:'2026-08'});
 await rejected(await call(hrToken,{action:'recordSalaryPayment',payrollEntryId:testEntry,amount:100,paymentDate:'2026-12-16',paymentMode:'Cash',reference:'',notes:''}),'test payroll payment');
 console.log('PASS: payment recording, duplicate-reference protection, overpayment checks, reversal audit, payroll voiding, and role/test-mode restrictions');
}catch(error){console.error(error);process.exitCode=1;}
finally{
 for(const [collection,id] of createdDocs){try{await db.collection(collection).doc(id).delete();}catch{}}
 for(const uid of createdUsers){try{await auth.deleteUser(uid);}catch{}}
 await app.delete();
}
