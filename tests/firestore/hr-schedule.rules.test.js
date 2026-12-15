import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, writeBatch, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;

const scheduleId = 'employeeSchedule_emp_test_01';
const employeeId = 'emp_test_01';
const userId = 'hr_test_user';

function schedule(auditId) {
  return {
    recordType: 'employeeSchedule', employeeId, employeeName: 'Test Employee',
    shiftName: 'Morning', startTime: '09:00', endTime: '18:00',
    weeklyOffDays: [0], effectiveFrom: '2026-11-01', notes: '',
    lastAuditId: auditId, createdAt: serverTimestamp(), createdBy: userId,
    updatedAt: serverTimestamp(), updatedBy: userId
  };
}

function audit(auditId, action = 'created', previousSnapshot = null) {
  return {
    recordType: 'employeeScheduleAudit', scheduleId, employeeId,
    employeeName: 'Test Employee', action, reason: 'Initial schedule setup',
    previousSnapshot,
    nextSnapshot: {
      shiftName: 'Morning', startTime: '09:00', endTime: '18:00',
      weeklyOffDays: [0], effectiveFrom: '2026-11-01', notes: ''
    },
    createdAt: serverTimestamp(), createdBy: userId
  };
}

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
    await setDoc(doc(db, 'users', userId), { role: 'hr', status: 'active' });
    await setDoc(doc(db, 'hrRecords', employeeId), {
      recordType: 'employee', employeeCode: 'TEST-01', name: 'Test Employee',
      mobile: '9000000000', designation: 'Staff', joiningDate: '2026-01-01',
      status: 'active', basicSalary: 0, hra: 0, fixedAllowance: 0, otherAllowance: 0
    });
    await setDoc(doc(db, 'users', 'inactive_user'), { role: 'hr', status: 'inactive' });
  });
});

describe('HR schedule Firestore rules', () => {
  it('denies direct HR schedule and audit creation after migration to the callable', async () => {
    const db = testEnv.authenticatedContext(userId).firestore();
    const auditRef = doc(db, 'hrRecords', 'audit_create_01');
    const batch = writeBatch(db);
    batch.set(auditRef, audit('audit_create_01'));
    batch.set(doc(db, 'hrRecords', scheduleId), schedule('audit_create_01'));
    await assertFails(batch.commit());
  });

  it('rejects schedule creation without the paired audit', async () => {
    const db = testEnv.authenticatedContext(userId).firestore();
    await assertFails(setDoc(doc(db, 'hrRecords', scheduleId), schedule('missing_audit')));
  });

  it('rejects invalid shift times', async () => {
    const db = testEnv.authenticatedContext(userId).firestore();
    const bad = schedule('audit_bad_time');
    bad.startTime = '25:90';
    const batch = writeBatch(db);
    batch.set(doc(db, 'hrRecords', 'audit_bad_time'), audit('audit_bad_time'));
    batch.set(doc(db, 'hrRecords', scheduleId), bad);
    await assertFails(batch.commit());
  });

  it('rejects schedule writes by inactive users', async () => {
    const db = testEnv.authenticatedContext('inactive_user').firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'hrRecords', 'audit_inactive'), audit('audit_inactive'));
    batch.set(doc(db, 'hrRecords', scheduleId), { ...schedule('audit_inactive'), createdBy: 'inactive_user', updatedBy: 'inactive_user' });
    await assertFails(batch.commit());
  });

  it('denies unauthenticated schedule reads', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'hrRecords', scheduleId)));
  });

  it('denies direct schedule updates even when a matching audit is supplied', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'hrRecords', scheduleId), {
        ...schedule('audit_create_01'), createdAt: new Date(), updatedAt: new Date()
      });
    });
    const db = testEnv.authenticatedContext(userId).firestore();
    const previousSnapshot = { shiftName: 'Morning', startTime: '09:00', endTime: '18:00', weeklyOffDays: [0], effectiveFrom: '2026-11-01', notes: '' };
    const nextSnapshot = { shiftName: 'Evening', startTime: '10:00', endTime: '19:00', weeklyOffDays: [0], effectiveFrom: '2026-11-01', notes: '' };
    const batch = writeBatch(db);
    batch.update(doc(db, 'hrRecords', scheduleId), {
      shiftName: 'Evening', startTime: '10:00', endTime: '19:00',
      lastAuditId: 'audit_update_01', updatedAt: serverTimestamp(), updatedBy: userId
    });
    batch.set(doc(db, 'hrRecords', 'audit_update_01'), {
      ...audit('audit_update_01', 'updated', previousSnapshot), nextSnapshot
    });
    await assertFails(batch.commit());
  });

  it('rejects a schedule update without its paired audit', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'hrRecords', scheduleId), {
        ...schedule('audit_create_01'), createdAt: new Date(), updatedAt: new Date()
      });
    });
    const db = testEnv.authenticatedContext(userId).firestore();
    await assertFails(updateDoc(doc(db, 'hrRecords', scheduleId), {
      shiftName: 'Evening', startTime: '10:00', endTime: '19:00',
      lastAuditId: 'missing_update_audit', updatedAt: serverTimestamp(), updatedBy: userId
    }));
  });

  it('denies direct audit update and delete', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'hrRecords', 'audit_immutable'), {
        recordType: 'employeeScheduleAudit', scheduleId, employeeId,
        employeeName: 'Test Employee', action: 'created', reason: 'Initial schedule setup',
        previousSnapshot: null, nextSnapshot: { shiftName: 'Morning' },
        createdBy: userId
      });
    });
    const db = testEnv.authenticatedContext(userId).firestore();
    await assertFails(updateDoc(doc(db, 'hrRecords', 'audit_immutable'), { reason: 'Changed reason' }));
    await assertFails(deleteDoc(doc(db, 'hrRecords', 'audit_immutable')));
  });
});
