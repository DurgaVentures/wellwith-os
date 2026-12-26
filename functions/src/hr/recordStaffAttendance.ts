import { getFirestore, FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { attendanceReminderDue, authorizedSiteNames, indiaAttendanceClock, matchAttendanceSite, type AttendanceLocation } from './attendanceSites.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACTIVE_STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'cashier', 'inventory_manager', 'accounts', 'dispatch', 'hr', 'marketing', 'telecaller']);
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
type Action = 'check_in' | 'check_out' | 'start_lunch' | 'end_lunch' | 'get_today_status';

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validateLocation(value: unknown): AttendanceLocation | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpsError('invalid-argument', 'Invalid GPS location.');
  const loc = value as Record<string, unknown>;
  const {latitude, longitude, accuracy}=loc;
  if (typeof latitude!=='number'||!Number.isFinite(latitude)||latitude < -90||latitude > 90 ||
      typeof longitude!=='number'||!Number.isFinite(longitude)||longitude < -180||longitude > 180 ||
      typeof accuracy!=='number'||!Number.isFinite(accuracy)||accuracy < 0||accuracy > 100) {
    throw new HttpsError('invalid-argument', 'GPS accuracy is insufficient. Move to an open area and try again.');
  }
  return { latitude, longitude, accuracy };
}
function requireActiveIdentity(userSnap: DocumentSnapshot,staffSnap: DocumentSnapshot) {
  const user = userSnap.data(), staff=staffSnap.data();
  if (!userSnap.exists || user?.status !== 'active' || !ACTIVE_STAFF_ROLES.has(String(user.role)) || !staffSnap.exists || staff?.status !== 'active') {
    throw new HttpsError('permission-denied', 'Your active login is not linked to an active employee record.');
  }
  const employeeId=String(staff.employeeId ?? ''), employeeName=String(staff.employeeName ?? 'Staff');
  if (!employeeId||employeeId.includes('/')) throw new HttpsError('failed-precondition','Your employee profile is incomplete. Contact HR.');
  return { staff, employeeId, employeeName, gpsRequired:staff.gpsRequired!==false };
}

/** Server-authoritative, atomic staff shift and lunch transitions. */
export const recordStaffAttendance = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in with your staff account first.');
    const data = (request.data ?? {}) as Record<string, unknown>;
    const action = data.action as Action;
    if (!['check_in','check_out','start_lunch','end_lunch','get_today_status'].includes(String(action)))
      throw new HttpsError('invalid-argument','Invalid attendance action or date.');
    const clock=indiaAttendanceClock();
    const db=getFirestore();
    const userRef=db.doc(`users/${uid}`), staffRef=db.doc(`staffAttendanceProfiles/${uid}`);
    const storeRef=db.doc('attendanceSettings/store'), exhibitionRef=db.doc('attendanceSettings/exhibition');
    const shiftRef=db.collection('staffShiftSessions').doc(`${uid}_${clock.date.replaceAll('-','')}`);
    const lunchRef=db.collection('staffLunchSessions').doc(`${uid}_${clock.date.replaceAll('-','')}`);

    // Only the caller's own workday status is exposed. Other staff records and site coordinates are never returned.
    if (action==='get_today_status') {
      if (Object.keys(data).some(k=>k!=='action')) throw new HttpsError('invalid-argument','Choose your current attendance status only.');
      const [userSnap,staffSnap,storeSnap,exhibitionSnap,shiftSnap]=await db.getAll(userRef,staffRef,storeRef,exhibitionRef,shiftRef);
      const {employeeId,gpsRequired}=requireActiveIdentity(userSnap,staffSnap);
      let shouldRemind=false;
      if (!shiftSnap.exists&&clock.time >= '06:00'&&clock.time < '12:00') {
        const [scheduleSnap,holidays,leave]=await Promise.all([
          db.doc(`hrRecords/employeeSchedule_${employeeId}`).get(),
          db.collection('hrRecords').where('recordType','==','companyHoliday').where('date','==',clock.date).get(),
          db.collection('hrRecords').where('recordType','==','leaveRequest').where('staffUid','==',uid).where('status','==','approved').get()
        ]);
        const schedule=scheduleSnap.data();
        const approvedLeave=leave.docs.some(d=>d.get('employeeId')===employeeId&&validDate(d.get('startDate'))&&validDate(d.get('endDate'))&&d.get('startDate')<=clock.date&&d.get('endDate')>=clock.date);
        shouldRemind=attendanceReminderDue(clock,false,schedule?.recordType==='employeeSchedule'&&schedule.employeeId===employeeId?schedule:undefined,
          holidays.docs.some(d=>d.get('status')==='published'),approvedLeave);
      }
      return { date:clock.date, status:shiftSnap.exists?String(shiftSnap.get('status')):'not_started', shouldRemind,
        siteNames:authorizedSiteNames(storeSnap.data(),exhibitionSnap.data(),clock.date), gpsRequired };
    }
    if (!validDate(data.date) || data.date!==clock.date) throw new HttpsError('invalid-argument','Punches must use today’s India work date. Contact HR for a past attendance correction.');
    // An action can only be today, not a client-selected past exhibition authorization window.
    const location=validateLocation(data.location);
    return db.runTransaction(async tx => {
      const [userSnap,staffSnap]=await tx.getAll(userRef,staffRef);
      const {staff,employeeId,employeeName,gpsRequired}=requireActiveIdentity(userSnap,staffSnap);
      if (action === 'check_in' || action === 'check_out') {
        const snap=await tx.get(shiftRef);
        let site=null;
        if (gpsRequired) {
          if (!location) throw new HttpsError('failed-precondition','GPS location is required for this attendance action.');
          const [storeSnap,exhibitionSnap]=await tx.getAll(storeRef,exhibitionRef);
          site=matchAttendanceSite(location,storeSnap.data(),exhibitionSnap.data(),clock.date);
        }
        if (action === 'check_in') {
          if (snap.exists) throw new HttpsError('already-exists','Attendance has already been started for today. Contact HR if a correction is needed.');
          tx.create(shiftRef,{ employeeId,staffUid:uid,employeeName,date:clock.date,status:'checked_in',checkInAt:FieldValue.serverTimestamp(),checkInLocation:location,checkInSite:site,createdAt:FieldValue.serverTimestamp() });
          return { action,status:'checked_in',siteName:site?.siteName??null };
        }
        if (!snap.exists || snap.data()?.status !== 'checked_in' || snap.data()?.staffUid !== uid || snap.data()?.employeeId!==employeeId) {
          throw new HttpsError('failed-precondition','No open check-in was found for today.');
        }
        // The check-out is validated independently against a current authorized site, not the original site.
        tx.update(shiftRef,{ status:'completed',checkOutAt:FieldValue.serverTimestamp(),checkOutLocation:location,checkOutSite:site });
        return { action,status:'completed',siteName:site?.siteName??null };
      }
      const snap=await tx.get(lunchRef);
      if (action === 'start_lunch') {
        if (snap.exists) throw new HttpsError('already-exists','A lunch session is already recorded for today. Contact HR if it needs correction.');
        const allowance=Math.min(1440,Math.max(0,Number(staff.lunchAllowanceMinutes??60)));
        tx.create(lunchRef,{ employeeId,staffUid:uid,employeeName,date:clock.date,allowanceMinutes:allowance,lunchStartedAt:FieldValue.serverTimestamp(),startedBy:uid,status:'on_break',createdAt:FieldValue.serverTimestamp() });
        return { action,status:'on_break' };
      }
      if (!snap.exists || snap.data()?.status !== 'on_break' || snap.data()?.staffUid !== uid || snap.data()?.employeeId!==employeeId) {
        throw new HttpsError('failed-precondition','No active lunch break was found for your account.');
      }
      tx.update(lunchRef,{ lunchEndedAt:FieldValue.serverTimestamp(),endedBy:uid,status:'completed' });
      return { action,status:'completed' };
    });
  }
);
