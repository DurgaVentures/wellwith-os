import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || 'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const app = initializeApp({ projectId }, 'hr-records-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
const endpoint = `http://127.0.0.1:5001/${projectId}/asia-south1/manageHrRecords`;
const apiKey = 'fake-api-key';
const suffix = Date.now();
const hrUid = `hr-manager-${suffix}`;
const staffUid = `hr-staff-${suffix}`;
const managerUid = `hr-nonhr-${suffix}`;
const users = [];
const docs = [];

async function tokenFor(uid) {
  const token = await auth.createCustomToken(uid);
  const response = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  return body.idToken;
}
async function call(token, data) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data })
  });
}
async function rejected(response, label) {
  const body = await response.json();
  assert.equal(response.ok, false, `${label}: expected rejection, got ${JSON.stringify(body)}`);
  assert.ok(body.error?.status, `${label}: missing callable error status`);
}
async function identity(uid, role, profile = false) {
  await auth.createUser({ uid, email: `${uid}@example.test`, password: 'test-password-123' });
  users.push(uid);
  await db.collection('users').doc(uid).set({ uid, role, status: 'active', displayName: uid });
  docs.push(['users', uid]);
  if (profile) {
    await db.collection('staffAttendanceProfiles').doc(uid).set({
      employeeId: `EMP-${uid}`, employeeName: uid, status: 'active'
    });
    docs.push(['staffAttendanceProfiles', uid]);
  }
}
try {
  await identity(hrUid, 'hr');
  await identity(staffUid, 'cashier', true);
  await identity(managerUid, 'manager');
  const hrToken = await tokenFor(hrUid);
  const staffToken = await tokenFor(staffUid);
  const managerToken = await tokenFor(managerUid);

  await rejected(await call(null, { action: 'saveHoliday', title: 'Holiday', date: '2027-01-26', category: 'National' }), 'unauthenticated');
  await rejected(await call(staffToken, { action: 'saveHoliday', title: 'Holiday', date: '2027-01-26', category: 'National' }), 'staff holiday write');
  await rejected(await call(managerToken, { action: 'saveHoliday', title: 'Holiday', date: '2027-01-26', category: 'National' }), 'manager holiday write');
  await rejected(await call(hrToken, { action: 'saveHoliday', title: 'Holiday', date: '2027-02-30', category: 'National' }), 'invalid holiday date');
  await rejected(await call(hrToken, { action: 'saveHoliday', title: 'Holiday', date: '2027-01-26', category: 'Forged' }), 'invalid holiday category');

  const holidayResponse = await call(hrToken, { action: 'saveHoliday', title: 'Republic Day', date: '2027-01-26', category: 'National', description: 'Public holiday' });
  const holidayBody = await holidayResponse.json();
  assert.equal(holidayResponse.ok, true, JSON.stringify(holidayBody));
  const holidayId = holidayBody.result?.id;
  assert.ok(holidayId);
  docs.push(['hrRecords', holidayId]);
  const holiday = await db.collection('hrRecords').doc(holidayId).get();
  assert.equal(holiday.data()?.recordType, 'companyHoliday');
  assert.equal(holiday.data()?.createdBy, hrUid);
  const updateHoliday = await call(hrToken, { action: 'saveHoliday', id: holidayId, title: 'Republic Day 2027', date: '2027-01-26', category: 'National', description: '' });
  assert.equal(updateHoliday.ok, true);
  assert.equal((await db.collection('hrRecords').doc(holidayId).get()).data()?.title, 'Republic Day 2027');
  await rejected(await call(staffToken, { action: 'deleteHoliday', id: holidayId }), 'staff holiday delete');
  const deleteHoliday = await call(hrToken, { action: 'deleteHoliday', id: holidayId });
  assert.equal(deleteHoliday.ok, true);
  assert.equal((await db.collection('hrRecords').doc(holidayId).get()).exists, false);

  await rejected(await call(null, { action: 'submitLeaveRequest' }), 'unauthenticated leave');
  await rejected(await call(managerToken, { action: 'submitLeaveRequest', leaveType: 'Casual leave', startDate: '2027-01-01', endDate: '2027-01-02', reason: 'Family event' }), 'unlinked staff profile');
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const dayAfter = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  await rejected(await call(staffToken, { action: 'submitLeaveRequest', leaveType: 'Forged leave', startDate: tomorrow, endDate: dayAfter, reason: 'Family event' }), 'invalid leave type');
  const leaveResponse = await call(staffToken, { action: 'submitLeaveRequest', leaveType: 'Casual leave', startDate: tomorrow, endDate: dayAfter, reason: 'Family event and travel' });
  const leaveBody = await leaveResponse.json();
  assert.equal(leaveResponse.ok, true, JSON.stringify(leaveBody));
  const leaveId = leaveBody.result?.id;
  assert.ok(leaveId);
  docs.push(['hrRecords', leaveId]);
  const leave = await db.collection('hrRecords').doc(leaveId).get();
  assert.equal(leave.data()?.staffUid, staffUid);
  assert.equal(leave.data()?.employeeId, `EMP-${staffUid}`);
  assert.equal(leave.data()?.days, 2);
  assert.equal(leave.data()?.status, 'pending');
  await rejected(await call(managerToken, { action: 'decideLeaveRequest', id: leaveId, status: 'approved', decisionNote: 'Reviewed by manager' }), 'non-HR leave decision');
  await rejected(await call(staffToken, { action: 'decideLeaveRequest', id: leaveId, status: 'approved', decisionNote: 'Self approved request' }), 'staff self approval');
  const decision = await call(hrToken, { action: 'decideLeaveRequest', id: leaveId, status: 'approved', decisionNote: 'Approved after HR review' });
  assert.equal(decision.ok, true, JSON.stringify(await decision.json()));
  assert.equal((await db.collection('hrRecords').doc(leaveId).get()).data()?.status, 'approved');
  await rejected(await call(hrToken, { action: 'decideLeaveRequest', id: leaveId, status: 'rejected', decisionNote: 'Second decision' }), 'duplicate leave decision');


  const indiaParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const indiaPart = (type) => indiaParts.find((part) => part.type === type)?.value ?? '';
  const correctionDate = `${indiaPart('year')}-${indiaPart('month')}-${indiaPart('day')}`;
  await rejected(await call(managerToken, { action: 'submitAttendanceCorrection', date: correctionDate, requestedStatus: 'Present', requestedCheckIn: '09:00', requestedCheckOut: '18:00', reason: 'Forgot to punch in and out' }), 'unlinked correction profile');
  const correction = await call(staffToken, { action: 'submitAttendanceCorrection', date: correctionDate, requestedStatus: 'Present', requestedCheckIn: '09:00', requestedCheckOut: '18:00', reason: 'Forgot to punch in and out' });
  const correctionBody = await correction.json();
  assert.equal(correction.ok, true, JSON.stringify(correctionBody));
  const correctionId = correctionBody.result?.id;
  assert.ok(correctionId);
  docs.push(['hrRecords', correctionId]);
  await rejected(await call(staffToken, { action: 'submitAttendanceCorrection', date: correctionDate, requestedStatus: 'Present', requestedCheckIn: '09:00', requestedCheckOut: '18:00', reason: 'Duplicate correction request' }), 'duplicate correction request');
  await rejected(await call(managerToken, { action: 'decideAttendanceCorrection', id: correctionId, status: 'approved', decisionNote: 'Manager review complete' }), 'non-HR correction decision');
  const correctionDecision = await call(hrToken, { action: 'decideAttendanceCorrection', id: correctionId, status: 'approved', decisionNote: 'Approved after HR review' });
  assert.equal(correctionDecision.ok, true, JSON.stringify(await correctionDecision.json()));
  const attendanceRows = await db.collection('hrRecords').where('recordType', '==', 'attendance').where('employeeId', '==', `EMP-${staffUid}`).where('date', '==', correctionDate).get();
  assert.equal(attendanceRows.size, 1);
  assert.equal(attendanceRows.docs[0].data()?.status, 'Present');
  docs.push(['hrRecords', attendanceRows.docs[0].id]);
  const correctionAudit = await db.collection('hrRecords').where('recordType', '==', 'attendanceCorrection').where('employeeId', '==', `EMP-${staffUid}`).where('date', '==', correctionDate).get();
  assert.equal(correctionAudit.size, 1);
  docs.push(['hrRecords', correctionAudit.docs[0].id]);

  console.log('PASS: HR callable authentication, role enforcement, holiday CRUD validation, leave identity/date validation, approval authorization and duplicate decision prevention.');
} finally {
  for (const [collection, id] of docs.reverse()) await db.collection(collection).doc(id).delete().catch(() => undefined);
  for (const uid of users) await auth.deleteUser(uid).catch(() => undefined);
  await app.delete();
}
