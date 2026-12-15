import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACTIVE_STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'cashier', 'inventory_manager', 'accounts', 'dispatch', 'hr', 'marketing', 'telecaller']);
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
type Action = 'check_in' | 'check_out' | 'start_lunch' | 'end_lunch';
type Location = { latitude: number; longitude: number; accuracy: number } | null;

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function distanceMeters(a: number, b: number, c: number, d: number): number {
  const rad = (v: number) => v * Math.PI / 180;
  const x = rad(c - a), y = rad(d - b);
  const h = Math.sin(x / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(y / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function validateLocation(value: unknown): Location {
  if (value == null) return null;
  if (typeof value !== 'object') throw new HttpsError('invalid-argument', 'Invalid GPS location.');
  const loc = value as Record<string, unknown>;
  const latitude = Number(loc.latitude), longitude = Number(loc.longitude), accuracy = Number(loc.accuracy);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100) {
    throw new HttpsError('invalid-argument', 'GPS accuracy is insufficient. Move to an open area and try again.');
  }
  return { latitude, longitude, accuracy };
}

/** Server-authoritative, atomic staff shift and lunch transitions. */
export const recordStaffAttendance = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in with your staff account first.');
    const data = (request.data ?? {}) as Record<string, unknown>;
    const action = data.action as Action;
    const date = data.date;
    if (!['check_in', 'check_out', 'start_lunch', 'end_lunch'].includes(String(action)) || !validDate(date)) {
      throw new HttpsError('invalid-argument', 'Invalid attendance action or date.');
    }
    const location = validateLocation(data.location);
    const db = getFirestore();
    const [userSnap, staffSnap, settingsSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('staffAttendanceProfiles').doc(uid).get(),
      db.collection('attendanceSettings').doc('store').get()
    ]);
    const user = userSnap.data(), staff = staffSnap.data();
    if (!userSnap.exists || user?.status !== 'active' || !ACTIVE_STAFF_ROLES.has(String(user.role)) || !staffSnap.exists || staff?.status !== 'active') {
      throw new HttpsError('permission-denied', 'Your active login is not linked to an active employee record.');
    }
    const employeeId = String(staff.employeeId ?? '');
    const employeeName = String(staff.employeeName ?? 'Staff');
    if (!employeeId || employeeId.includes('/')) throw new HttpsError('failed-precondition', 'Your employee profile is incomplete. Contact HR.');
    const gpsRequired = staff.gpsRequired !== false;
    if (gpsRequired && (action === 'check_in' || action === 'check_out')) {
      if (!location) throw new HttpsError('failed-precondition', 'GPS location is required for this attendance action.');
      if (!settingsSnap.exists) throw new HttpsError('failed-precondition', 'Store attendance location has not been configured by HR.');
      const settings = settingsSnap.data()!;
      const latitude = Number(settings.latitude), longitude = Number(settings.longitude), radius = Number(settings.radiusMeters ?? 150);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(radius) || radius <= 0) {
        throw new HttpsError('failed-precondition', 'Store attendance location is incorrectly configured.');
      }
      if (distanceMeters(location.latitude, location.longitude, latitude, longitude) > radius) {
        throw new HttpsError('permission-denied', 'You are outside the permitted attendance area.');
      }
    }
    const shiftRef = db.collection('staffShiftSessions').doc(`${uid}_${date.replaceAll('-', '')}`);
    const lunchRef = db.collection('staffLunchSessions').doc(`${uid}_${date.replaceAll('-', '')}`);
    return db.runTransaction(async tx => {
      if (action === 'check_in' || action === 'check_out') {
        const snap = await tx.get(shiftRef);
        if (action === 'check_in') {
          if (snap.exists) throw new HttpsError('already-exists', 'Attendance has already been started for today. Contact HR if a correction is needed.');
          tx.create(shiftRef, { employeeId, staffUid: uid, employeeName, date, status: 'checked_in', checkInAt: FieldValue.serverTimestamp(), checkInLocation: location, createdAt: FieldValue.serverTimestamp() });
          return { action, status: 'checked_in' };
        }
        if (!snap.exists || snap.data()?.status !== 'checked_in' || snap.data()?.staffUid !== uid) {
          throw new HttpsError('failed-precondition', 'No open check-in was found for today.');
        }
        tx.update(shiftRef, { status: 'completed', checkOutAt: FieldValue.serverTimestamp(), checkOutLocation: location });
        return { action, status: 'completed' };
      }
      const snap = await tx.get(lunchRef);
      if (action === 'start_lunch') {
        if (snap.exists) throw new HttpsError('already-exists', 'A lunch session is already recorded for today. Contact HR if it needs correction.');
        const allowance = Math.min(1440, Math.max(0, Number(staff.lunchAllowanceMinutes ?? 60)));
        tx.create(lunchRef, { employeeId, staffUid: uid, employeeName, date, allowanceMinutes: allowance, lunchStartedAt: FieldValue.serverTimestamp(), startedBy: uid, status: 'on_break', createdAt: FieldValue.serverTimestamp() });
        return { action, status: 'on_break' };
      }
      if (!snap.exists || snap.data()?.status !== 'on_break' || snap.data()?.staffUid !== uid) {
        throw new HttpsError('failed-precondition', 'No active lunch break was found for your account.');
      }
      tx.update(lunchRef, { lunchEndedAt: FieldValue.serverTimestamp(), endedBy: uid, status: 'completed' });
      return { action, status: 'completed' };
    });
  }
);
