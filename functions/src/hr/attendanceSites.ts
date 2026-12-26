import { FieldValue, Timestamp, type DocumentData, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';

export type AttendanceLocation = { latitude: number; longitude: number; accuracy: number };
export type AttendanceSite = {
  siteId: 'store' | 'exhibition';
  siteName: string;
  distanceMeters: number;
  allowedRadiusMeters: number;
  configurationVersion: string | null;
};

export function indiaAttendanceClock(now = new Date()): { date: string; time: string; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now);
  const p = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const date = `${p('year')}-${p('month')}-${p('day')}`;
  return { date, time: `${p('hour')}:${p('minute')}`, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
}

function versionOf(value: unknown): string | null {
  return value instanceof Timestamp ? `${value.seconds}:${value.nanoseconds}` : null;
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function finiteNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
function distanceMeters(a: number, b: number, c: number, d: number): number {
  const rad = (v: number) => v * Math.PI / 180;
  const x = rad(c - a), y = rad(d - b);
  const h = Math.sin(x / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(y / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** The store remains the original permanent worksite. The second site is valid only during its explicitly configured dates. */
export function authorizedSiteNames(store: DocumentData | undefined, exhibition: DocumentData | undefined, date: string): string[] {
  return siteCandidates(store, exhibition, date).map(s => s.name);
}
function siteCandidates(store: DocumentData | undefined, exhibition: DocumentData | undefined, date: string) {
  type Candidate = { id: 'store' | 'exhibition'; name: string; latitude: number; longitude: number; radius: number; version: string | null };
  const candidates: Candidate[] = [];
  if (store && finiteNumber(store.latitude, -90, 90) && finiteNumber(store.longitude, -180, 180) && finiteNumber(store.radiusMeters ?? 150, Number.MIN_VALUE, 2000))
    candidates.push({ id:'store', name:'Store', latitude:store.latitude, longitude:store.longitude, radius:store.radiusMeters ?? 150, version:versionOf(store.updatedAt) });
  if (exhibition?.enabled === true && typeof exhibition.siteName === 'string' && exhibition.siteName.trim() &&
      validDate(exhibition.activeFrom) && validDate(exhibition.activeThrough) && date >= exhibition.activeFrom && date <= exhibition.activeThrough &&
      finiteNumber(exhibition.latitude, -90, 90) && finiteNumber(exhibition.longitude, -180, 180) && finiteNumber(exhibition.radiusMeters, 25, 2000))
    candidates.push({ id:'exhibition', name:exhibition.siteName, latitude:exhibition.latitude, longitude:exhibition.longitude, radius:exhibition.radiusMeters, version:versionOf(exhibition.updatedAt) });
  return candidates;
}

export function matchAttendanceSite(location: AttendanceLocation, store: DocumentData | undefined, exhibition: DocumentData | undefined, date: string): AttendanceSite {
  const candidates = siteCandidates(store, exhibition, date);
  if (!candidates.length) throw new HttpsError('failed-precondition', 'No permitted attendance location is configured for today. Ask HR.');
  const matches = candidates.map(s => ({ ...s, distance:distanceMeters(location.latitude, location.longitude, s.latitude, s.longitude) }))
    .filter(s => s.distance <= s.radius).sort((a,b) => a.distance - b.distance || a.id.localeCompare(b.id));
  if (!matches.length) throw new HttpsError('permission-denied', 'You are outside the permitted attendance areas (Store or configured Exhibition).');
  const match = matches[0];
  return { siteId:match.id, siteName:match.name, distanceMeters:Math.round(match.distance), allowedRadiusMeters:match.radius, configurationVersion:match.version };
}

/** Owner/HR-only, optimistic concurrency and immutable receipt to avoid accidental or stale geofence changes. */
export async function saveExhibitionAttendanceSite(db: Firestore, uid: string, input: Record<string,unknown>) {
  const fields = ['action','requestId','expectedVersion','enabled','siteName','latitude','longitude','radiusMeters','activeFrom','activeThrough'];
  const { action, requestId, expectedVersion, enabled, siteName, latitude, longitude, radiusMeters, activeFrom, activeThrough } = input;
  if (Object.keys(input).some(k=>!fields.includes(k)) || action !== 'saveExhibitionAttendanceSite' ||
      typeof requestId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId) ||
      !(expectedVersion === null || (typeof expectedVersion === 'string' && /^\d{1,12}:\d{1,9}$/.test(expectedVersion))) ||
      typeof enabled !== 'boolean' || typeof siteName !== 'string' || !siteName.trim() || siteName.trim().length > 80 ||
      !finiteNumber(latitude,-90,90) || !finiteNumber(longitude,-180,180) || !finiteNumber(radiusMeters,25,2000) ||
      !validDate(activeFrom) || !validDate(activeThrough) || activeThrough < activeFrom ||
      Date.parse(`${activeThrough}T00:00:00Z`) - Date.parse(`${activeFrom}T00:00:00Z`) > 365*86400000)
    throw new HttpsError('invalid-argument', 'Choose a valid exhibition name, coordinates, radius (25–2,000 m), and an authorized period of at most 366 days.');
  const next = { enabled, siteName:siteName.trim(), latitude, longitude, radiusMeters, activeFrom, activeThrough };
  const ref = db.doc('attendanceSettings/exhibition');
  const receiptRef = ref.collection('changes').doc(requestId);
  const same = (row: DocumentData | undefined) => Object.entries(next).every(([k,v])=>row?.[k]===v);
  return db.runTransaction(async tx=>{
    const [actor, current, receipt] = await tx.getAll(db.doc(`users/${uid}`),ref,receiptRef);
    if (actor.get('status')!=='active'||!['hr','owner','super_admin'].includes(actor.get('role')))
      throw new HttpsError('permission-denied','Only active HR, Owner or Super Admin can configure an exhibition attendance area.');
    if (receipt.exists) {
      if (receipt.get('updatedBy')!==uid || receipt.get('expectedVersion')!==expectedVersion || !same(receipt.get('after')))
        throw new HttpsError('already-exists', 'This request ID belongs to another change.');
      return {requestId,replayed:true};
    }
    if (current.exists ? !expectedVersion || versionOf(current.get('updatedAt'))!==expectedVersion : expectedVersion!==null)
      throw new HttpsError('failed-precondition','Exhibition attendance settings changed. Reload before saving.');
    if (!current.exists&&!enabled) throw new HttpsError('failed-precondition','There is no exhibition attendance area to disable.');
    const stamp=FieldValue.serverTimestamp();
    tx.create(receiptRef,{ before:current.data()??null, after:next, expectedVersion, updatedBy:uid, createdAt:stamp });
    tx.set(ref,{...next, updatedBy:uid, updatedAt:stamp});
    return {requestId,replayed:false};
  });
}

/** Only a live server check-in absence on a confirmed workday can trigger the non-blocking morning reminder. */
export function attendanceReminderDue(clock: ReturnType<typeof indiaAttendanceClock>, hasShift: boolean, schedule: DocumentData | undefined, isHoliday: boolean, onApprovedLeave: boolean): boolean {
  if (hasShift || isHoliday || onApprovedLeave || clock.time < '06:00' || clock.time >= '12:00') return false;
  const current = schedule && validDate(schedule.effectiveFrom) && schedule.effectiveFrom <= clock.date;
  if (current && Array.isArray(schedule.weeklyOffDays)) return !schedule.weeklyOffDays.includes(clock.weekday);
  // Sunday is the established store holiday. With no schedule, weekday staff can still dismiss the prompt.
  return clock.weekday !== 0;
}
