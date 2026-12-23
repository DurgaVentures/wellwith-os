import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { managePayrollRecords } from '../lib/hr/managePayrollRecords.js';

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
initializeApp({ projectId: 'demo-hr' });
const db = getFirestore(), records = db.collection('hrRecords');
const run = records.doc(), entry = records.doc(), uid = randomUUID();
const lock = records.doc('payrollMonthLock_2020-01');
const common = { month:'2020-01', runNo:run.id, testMode:false, paidAmount:0, balanceDue:100.01 };
const actor = db.collection('users').doc(uid);
const call = data => managePayrollRecords.run({auth:{uid}, data});
const deny = (data, code='failed-precondition') => assert.rejects(call(data), {code});
const payment = {action:'recordSalaryPayment', requestId:randomUUID(), payrollEntryId:entry.id,
  amount:30.03, paymentMode:'UPI', paymentDate:'2020-01-10', reference:'TX-'+run.id, notes:'',
  createdBy:'forged', employeeId:'forged', balanceDue:500};
const index = db.collection('salaryPaymentReferences').doc('TX'+run.id.toUpperCase());
const cancel = {action:'voidPayrollRun', runId:run.id, reason:'Incorrect payroll period'};
const reverse = {action:'reverseSalaryPayment', paymentId:'salaryPayment_'+payment.requestId, reason:'Returned by bank'};
async function balances(paid, due, status) {
  for (const ref of [entry,run]) {
    const data = (await ref.get()).data();
    assert.deepEqual([data.paidAmount,data.balanceDue,data.paymentStatus],[paid,due,status]);
  }
}
try {
  await actor.set({role:'cashier',status:'active'});
  for (const op of [payment,cancel,reverse]) await deny(op,'permission-denied');
  await actor.update({role:'hr'});
  await run.set({...common,recordType:'payrollRun', employeeIds:['employee'],employeeCount:1,
    totalGross:105.01,totalDeductions:5,totalNet:100.01,createdBy:'other',approvedBy:uid,
    status:'processed_unpaid',approvalStatus:'approved'});
  await entry.set({...common,recordType:'payrollEntry',runId:run.id,employeeId:'employee',netPayable:100.01});
  await lock.set({recordType:'payrollMonthLock',month:common.month,runId:'conflict'});
  await deny(payment);
  await deny(cancel);
  await lock.update({runId:run.id});
  for (const bad of [{amount:'1'},{amount:0.001},{paymentDate:'2020-02-30'},{paymentMode:['Cash']},
                     {reference:'---'},{payrollEntryId:'a/b'}]) await deny({...payment,...bad},'invalid-argument');
  await deny({...payment,amount:100.02});
  assert.equal((await index.get()).exists,false);
  const {id} = await call(payment);
  assert.equal(id,reverse.paymentId);
  const original = (await records.doc(id).get()).data();
  assert.equal(original.createdBy,uid);
  assert.equal(original.employeeId,'employee');
  await balances(30.03,69.98,'partial');
  await deny({...payment,requestId:randomUUID(),reference:'tx'+run.id},'already-exists');
  await deny(cancel);
  await entry.update({paidAmount:30.02,balanceDue:69.99});
  await deny(reverse);
  assert.equal((await records.doc('salaryPaymentReversal_'+id).get()).exists,false);
  assert.equal((await run.get()).get('paidAmount'),30.03);
  await entry.update({paidAmount:30.03,balanceDue:69.98});
  const cash = {...payment,requestId:randomUUID(),paymentMode:'Cash',reference:'',amount:69.98};
  await index.update({paymentId:'wrong'});
  await deny(reverse);
  await balances(30.03,69.98,'partial');
  await index.update({paymentId:id});
  const race = await Promise.allSettled([call(cash),call(cash)]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.find(r=>r.status==='rejected').reason.code,'already-exists');
  const second = race.find(r=>r.status==='fulfilled').value;
  await deny(cash,'already-exists');
  await balances(100.01,0,'paid');
  await call(reverse);
  await deny(reverse,'already-exists');
  await balances(69.98,30.03,'partial');
  await call({...reverse,paymentId:second.id});
  await balances(0,100.01,'unpaid');
  assert.deepEqual((await records.doc(id).get()).data(),original);
  assert.equal((await index.get()).get('paymentId'),id);
  await call(cancel);
  await deny(cancel,'already-exists');
  await deny({...cash,requestId:randomUUID()});
  assert.equal((await lock.get()).get('lastVoidRecordId'),'payrollVoid_'+run.id);
  console.log('PASS payroll ledger authorization, validation, rollback, replay, balances, reversals and void');
} finally {
  await db.terminate();
}
