import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';

type Location = { latitude: number; longitude: number; radiusMeters: number };
type Change = Location & {
  action: 'saveAttendanceGeofence';
  requestId: string;
  expected: null | (Location & { seconds: number; nanoseconds: number });
};

function invalid(): never {
  throw new HttpsError('invalid-argument', 'Provide valid store coordinates, radius, request ID and previous timestamp.');
}

function numberIn(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid();
  return value;
}

function parseChange(data: Record<string, unknown>): Change {
  const fields = ['action','requestId','expected','latitude','longitude','radiusMeters'];
  if (Object.keys(data).some(key => !fields.includes(key)) || data.action !== 'saveAttendanceGeofence' ||
      typeof data.requestId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.requestId)) invalid();
  const version = data.expected;
  let expected: Change['expected'] = null;
  if (version !== null) {
    if (!version || typeof version !== 'object' || Array.isArray(version) || Object.keys(version).length !== 5) invalid();
    const v = version as Record<string, unknown>;
    const seconds = numberIn(v.seconds, 0, 253402300799);
    const nanoseconds = numberIn(v.nanoseconds, 0, 999999999);
    if (!Number.isInteger(seconds) || !Number.isInteger(nanoseconds)) invalid();
    expected = {
      seconds, nanoseconds,
      latitude: numberIn(v.latitude, -90, 90),
      longitude: numberIn(v.longitude, -180, 180),
      radiusMeters: numberIn(v.radiusMeters, 25, 2000)
    };
  }
  return {
    action: data.action, requestId: data.requestId, expected,
    latitude: numberIn(data.latitude, -90, 90),
    longitude: numberIn(data.longitude, -180, 180),
    radiusMeters: numberIn(data.radiusMeters, 25, 2000)
  };
}

// Invoked only from manageHrRecords. The caller supplies the authenticated UID.
export async function saveAttendanceGeofence(db: Firestore, uid: string, data: Record<string, unknown>) {
  const { requestId, expected, latitude, longitude, radiusMeters } = parseChange(data);
  const settings = db.doc('attendanceSettings/store');
  const audit = settings.collection('changes').doc(requestId);
  // Legacy writers can retain the previous timestamp. Compare the values too.
  const matches = (row: FirebaseFirestore.DocumentData | undefined) =>
    row?.latitude === expected?.latitude && row?.longitude === expected?.longitude &&
    row?.radiusMeters === expected?.radiusMeters;
  const version = expected && new Timestamp(expected.seconds, expected.nanoseconds);
  return db.runTransaction(async tx => {
    const [profile, current, receipt] = await tx.getAll(db.collection('users').doc(uid), settings, audit);
    if (profile.get('status') !== 'active' || !['hr','owner','super_admin'].includes(profile.get('role')))
      throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can configure attendance.');
    if (receipt.exists) {
      const prior = receipt.get('after');
      const base = receipt.get('expected');
      if (prior?.updatedBy !== uid || prior.latitude !== latitude || prior.longitude !== longitude ||
          prior.radiusMeters !== radiusMeters || !(expected ? matches(base) && expected.seconds === base.seconds &&
            expected.nanoseconds === base.nanoseconds : base === null))
        throw new HttpsError('already-exists', 'This request ID belongs to another change.');
      return { requestId, replayed: true };
    }
    const stored = current.get('updatedAt');
    if (current.exists ? !(stored instanceof Timestamp && version?.isEqual(stored) && matches(current.data())) : expected !== null)
      throw new HttpsError('failed-precondition', 'The store location changed or has no valid timestamp. Reload before saving.');
    const after = { latitude, longitude, radiusMeters, updatedBy: uid, updatedAt: FieldValue.serverTimestamp() };
    tx.create(audit, { before: current.data() ?? null, after, expected });
    tx.set(settings, after, { merge: true });
    return { requestId, replayed: false };
  });
}
