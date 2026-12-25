import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
const staffUid = 'leave_staff_01';
const otherUid = 'leave_staff_02';
const hrUid = 'leave_hr_01';
let testEnv;

const requestData = (uid=staffUid, employeeId='emp_01') => ({
  recordType: 'leaveRequest', staffUid: uid, employeeId,
  employeeName: uid === staffUid ? 'Staff One' : 'Staff Two',
  leaveType: 'Casual leave', startDate: '2026-12-11', endDate: '2026-12-12',
  days: 2, reason: 'Personal family commitment', status: 'pending',
  createdBy: uid, createdAt: serverTimestamp()
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});

after(async () => { await testEnv?.cleanup(); });

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', staffUid), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'users', otherUid), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'users', hrUid), { role: 'hr', status: 'active' });
    await setDoc(doc(db, 'staffAttendanceProfiles', staffUid), {
      employeeId: 'emp_01', employeeName: 'Staff One', lunchAllowanceMinutes: 60, gpsRequired: true, status: 'active'
    });
    await setDoc(doc(db, 'staffAttendanceProfiles', otherUid), {
      employeeId: 'emp_02', employeeName: 'Staff Two', lunchAllowanceMinutes: 60, gpsRequired: true, status: 'active'
    });
  });
});

describe('Staff leave request security', () => {
  it('denies formerly valid direct self-service leave submission after callable migration', async () => {
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertFails(setDoc(doc(db, 'hrRecords', 'leave_01'), requestData()));
  });

  it('rejects a request submitted for another employee', async () => {
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertFails(setDoc(doc(db, 'hrRecords', 'leave_spoof'), requestData(staffUid, 'emp_02')));
  });

  it('allows staff to query only their own leave requests', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'hrRecords', 'leave_other'), {
        ...requestData(otherUid, 'emp_02'), createdAt: new Date()
      });
    });
    const db = testEnv.authenticatedContext(staffUid).firestore();
    const own = await assertSucceeds(getDocs(query(collection(db, 'hrRecords'), where('recordType', '==', 'leaveRequest'), where('staffUid', '==', staffUid))));
    assert.equal(own.docs.some(d => d.id === 'leave_other'), false);
  });

  it('denies formerly valid direct HR decision after callable migration', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'hrRecords', 'leave_approve'), {
        ...requestData(), createdAt: new Date()
      });
    });
    const db = testEnv.authenticatedContext(hrUid).firestore();
    await assertFails(updateDoc(doc(db, 'hrRecords', 'leave_approve'), {
      status: 'approved', decisionNote: 'Approved by HR after review.',
      decidedBy: hrUid, decidedAt: serverTimestamp(), updatedAt: serverTimestamp()
    }));
  });

  it('does not allow an employee to approve or reject a request', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'hrRecords', 'leave_decide'), {
        ...requestData(), createdAt: new Date()
      });
    });
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertFails(updateDoc(doc(db, 'hrRecords', 'leave_decide'), {
      status: 'approved', decisionNote: 'I approve my own leave request.',
      decidedBy: staffUid, decidedAt: serverTimestamp(), updatedAt: serverTimestamp()
    }));
  });
});
