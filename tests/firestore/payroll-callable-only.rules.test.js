import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

let env;
const roles = ['hr', 'owner', 'super_admin', 'cashier'];
const types = ['payrollRun','payrollEntry','payrollMonthLock','payrollVoid','salaryPayment','salaryPaymentReversal'];
before(async () => {
  env = await initializeTestEnvironment({
    projectId:'demo-payroll-callable-only', firestore:{
      rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),
      host:'127.0.0.1',port:8080
    }
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    for(const role of roles) await setDoc(doc(db,'users',role),{role,status:'active'});
    for(const type of types) await setDoc(doc(db,'hrRecords',type),{recordType:type,createdBy:'hr',status:'pending_review'});
    await setDoc(doc(db,'salaryPaymentReferences','EXISTING'),{recordType:'salaryPaymentReference',referenceNormalized:'EXISTING',paymentId:'salaryPayment'});
  });
});
after(async()=>await env?.cleanup());

describe('Payroll writes must go through verified server callables',()=>{
  for(const role of roles) {
    it(`${role}: cannot directly create, update or delete any payroll record type`,async()=>{
      const db=env.authenticatedContext(role).firestore();
      for(const type of types) {
        await assertFails(setDoc(doc(db,'hrRecords','new_'+role+'_'+type),{
          recordType:type,createdBy:role,createdAt:serverTimestamp(),status:'pending_review'
        }));
        await assertFails(updateDoc(doc(db,'hrRecords',type),{
          paidAmount:100,updatedBy:role,updatedAt:serverTimestamp()
        }));
        await assertFails(deleteDoc(doc(db,'hrRecords',type)));
      }
      await assertFails(setDoc(doc(db,'salaryPaymentReferences','NEW'+role.toUpperCase()),{
        recordType:'salaryPaymentReference',referenceNormalized:'NEW'+role.toUpperCase(),paymentId:'salaryPayment',createdBy:role
      }));
      await assertFails(updateDoc(doc(db,'salaryPaymentReferences','EXISTING'),{paymentId:'other'}));
      await assertFails(deleteDoc(doc(db,'salaryPaymentReferences','EXISTING')));
    });
  }
  it('denies the formerly authorized payroll run creation and independent approval shape',async()=>{
    const hr=env.authenticatedContext('hr').firestore();
    const owner=env.authenticatedContext('owner').firestore();
    const runData={recordType:'payrollRun',runNo:'PAY-TEST',month:'2026-11',
      monthDays:30,employeeCount:1,employeeIds:['emp_1'],
      totalGross:30000,totalDeductions:100,totalNet:29900,
      status:'pending_review',approvalStatus:'pending_review',
      attendanceReviewStatus:'reviewed',attendanceReviewedBy:'hr',
      attendanceReviewNote:'Reviewed attendance',attendanceExceptionCount:0,
      createdBy:'hr',createdAt:serverTimestamp()};
    await assertFails(setDoc(doc(hr,'hrRecords','valid_legacy_run'),runData));
    await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'hrRecords','pending_legacy_run'),runData));
    await assertFails(updateDoc(doc(owner,'hrRecords','pending_legacy_run'),{
      status:'processed_unpaid',approvalStatus:'approved',approvedBy:'owner',
      approvedAt:serverTimestamp(),approvalNote:'Reviewed independently',
      updatedBy:'owner',updatedAt:serverTimestamp()
    }));
  });
  it('maintains management read access to payroll and its reference index',async()=>{
    for(const role of ['hr','owner','super_admin']) {
      const db=env.authenticatedContext(role).firestore();
      for(const type of types) await assertSucceeds(getDoc(doc(db,'hrRecords',type)));
      await assertSucceeds(getDoc(doc(db,'salaryPaymentReferences','EXISTING')));
    }
  });
  it('does not allow payroll record-type conversion into an employee or holiday',async()=>{
    const db=env.authenticatedContext('hr').firestore();
    await assertFails(updateDoc(doc(db,'hrRecords','payrollRun'),{recordType:'employee',updatedBy:'hr'}));
    await assertFails(updateDoc(doc(db,'hrRecords','salaryPayment'),{recordType:'companyHoliday',updatedBy:'hr'}));
  });
});
