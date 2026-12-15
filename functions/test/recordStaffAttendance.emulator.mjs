import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || 'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const app = initializeApp({ projectId }, 'staff-attendance-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
const endpoint = `http://127.0.0.1:5001/${projectId}/asia-south1/recordStaffAttendance`;
const apiKey = 'fake-api-key';
const date = new Date().toISOString().slice(0, 10);
const day = date.replaceAll('-', '');
const suffix = Date.now();
const uid = `attendance-staff-${suffix}`;
const otherUid = `attendance-other-${suffix}`;
const badUid = `attendance-inactive-${suffix}`;
const docs = [];
const users = [];

async function tokenFor(id) {
  const token = await auth.createCustomToken(id);
  const response = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  return body.idToken;
}
async function call(action, token, extra = {}) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data: { action, date, ...extra } })
  });
}
async function rejected(response, label) {
  const body = await response.json();
  assert.equal(response.ok, false, `${label}: expected rejection, got ${JSON.stringify(body)}`);
  assert.ok(body.error?.status, `${label}: missing callable error status`);
}
async function identity(id, role = 'cashier', status = 'active', profile = true) {
  await auth.createUser({ uid: id, email: `${id}@example.test`, password: 'test-password-123' });
  users.push(id);
  await db.collection('users').doc(id).set({ uid: id, role, status });
  docs.push(['users', id]);
  if (profile) {
    await db.collection('staffAttendanceProfiles').doc(id).set({
      employeeId: `EMP-${id}`, employeeName: id, status: 'active',
      gpsRequired: true, lunchAllowanceMinutes: 45
    });
    docs.push(['staffAttendanceProfiles', id]);
  }
}
try {
  await db.collection('attendanceSettings').doc('store').set({
    latitude: 12.9716, longitude: 77.5946, radiusMeters: 150
  });
  docs.push(['attendanceSettings', 'store']);
  await identity(uid);
  await identity(otherUid, 'manager');
  await identity(badUid, 'cashier', 'inactive');
  const staffToken = await tokenFor(uid);
  const otherToken = await tokenFor(otherUid);
  const inactiveToken = await tokenFor(badUid);
  const near = { latitude: 12.9716, longitude: 77.5946, accuracy: 20 };

  await rejected(await call('check_in', null, { location: near }), 'unauthenticated');
  await rejected(await call('check_in', inactiveToken, { location: near }), 'inactive user');
  await rejected(await call('unknown', staffToken, { location: near }), 'invalid action');
  await rejected(await call('check_in', staffToken, { date: '2026-02-30', location: near }), 'invalid date');
  await rejected(await call('check_in', staffToken), 'missing GPS');
  await rejected(await call('check_in', staffToken, { location: { latitude: 91, longitude: 0, accuracy: 10 } }), 'invalid coordinates');
  await rejected(await call('check_in', staffToken, { location: { ...near, accuracy: 101 } }), 'poor GPS accuracy');
  await rejected(await call('check_in', staffToken, { location: { latitude: 13.2, longitude: 77.6, accuracy: 10 } }), 'outside geofence');

  const responses = await Promise.all([
    call('check_in', staffToken, { location: near }),
    call('check_in', staffToken, { location: near })
  ]);
  const bodies = await Promise.all(responses.map(r => r.json()));
  assert.equal(responses.filter(r => r.ok).length, 1, 'concurrent check-in must create exactly one session');
  assert.equal(responses.filter(r => !r.ok).length, 1, 'duplicate concurrent check-in must fail');
  const shiftId = `${uid}_${day}`;
  const shift = db.collection('staffShiftSessions').doc(shiftId);
  docs.push(['staffShiftSessions', shiftId]);
  assert.equal((await shift.get()).data()?.status, 'checked_in');
  assert.equal((await shift.get()).data()?.staffUid, uid);
  assert.equal((await shift.get()).data()?.employeeId, `EMP-${uid}`);
  await rejected(await call('check_out', otherToken, { location: near }), 'other user without own shift');
  await rejected(await call('check_in', staffToken, { location: near }), 'duplicate check-in');
  const checkout = await call('check_out', staffToken, { location: near });
  const checkoutBody = await checkout.json();
  assert.equal(checkout.ok, true, JSON.stringify(checkoutBody));
  assert.equal(checkoutBody.result?.status, 'completed');
  assert.equal((await shift.get()).data()?.status, 'completed');
  await rejected(await call('check_out', staffToken, { location: near }), 'duplicate checkout');

  const lunchId = `${uid}_${day}`;
  const lunch = db.collection('staffLunchSessions').doc(lunchId);
  docs.push(['staffLunchSessions', lunchId]);
  const start = await call('start_lunch', staffToken);
  const startBody = await start.json();
  assert.equal(start.ok, true, JSON.stringify(startBody));
  assert.equal(startBody.result?.status, 'on_break');
  assert.equal((await lunch.get()).data()?.allowanceMinutes, 45);
  await rejected(await call('start_lunch', staffToken), 'duplicate lunch start');
  await rejected(await call('end_lunch', otherToken), 'other user ending lunch');
  const end = await call('end_lunch', staffToken);
  const endBody = await end.json();
  assert.equal(end.ok, true, JSON.stringify(endBody));
  assert.equal(endBody.result?.status, 'completed');
  assert.equal((await lunch.get()).data()?.status, 'completed');
  await rejected(await call('end_lunch', staffToken), 'duplicate lunch end');

  const forgedId = `${otherUid}_${day}`;
  await db.collection('staffShiftSessions').doc(forgedId).set({
    staffUid: uid, employeeId: 'forged', date, status: 'checked_in'
  });
  docs.push(['staffShiftSessions', forgedId]);
  await rejected(await call('check_out', otherToken, { location: near }), 'mismatched session owner');
  console.log('PASS: attendance callable auth/profile checks, action/date validation, GPS/geofence, atomic duplicate prevention, shift and lunch transitions, and ownership checks.');
} finally {
  for (const [collection, id] of docs.reverse()) await db.collection(collection).doc(id).delete().catch(() => undefined);
  for (const id of users) await auth.deleteUser(id).catch(() => undefined);
  await app.delete();
}
