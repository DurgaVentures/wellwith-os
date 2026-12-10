import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
const staffUid = 'staff_test_01';
const otherUid = 'staff_test_02';
const today = '20261210';
let testEnv;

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
    await setDoc(doc(db, 'staffAttendanceProfiles', staffUid), {
      employeeId: 'emp_01', employeeName: 'Staff One', lunchAllowanceMinutes: 60, gpsRequired: true, status: 'active'
    });
    await setDoc(doc(db, 'staffAttendanceProfiles', otherUid), {
      employeeId: 'emp_02', employeeName: 'Staff Two', lunchAllowanceMinutes: 60, gpsRequired: true, status: 'active'
    });
    await setDoc(doc(db, 'staffLunchSessions', otherUid + '_' + today), {
      staffUid: otherUid, employeeId: 'emp_02', employeeName: 'Staff Two', date: '2026-12-10',
      allowanceMinutes: 60, startedBy: otherUid, status: 'on_break'
    });
  });
});

describe('Staff lunch session read rules', () => {
  it('allows staff to read their own not-yet-created daily lunch session', async () => {
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertSucceeds(getDoc(doc(db, 'staffLunchSessions', staffUid + '_' + today)));
  });

  it('does not allow staff to read another employee lunch session', async () => {
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertFails(getDoc(doc(db, 'staffLunchSessions', otherUid + '_' + today)));
  });

  it('does not allow staff to read another missing employee session by guessing its ID', async () => {
    const db = testEnv.authenticatedContext(staffUid).firestore();
    await assertFails(getDoc(doc(db, 'staffLunchSessions', otherUid + '_20261211')));
  });
});
