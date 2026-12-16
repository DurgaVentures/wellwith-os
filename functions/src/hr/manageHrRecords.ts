import { randomUUID } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const HR_ROLES = new Set(['super_admin', 'owner', 'hr']);
const LEAVE_TYPES = new Set(['Casual leave', 'Sick leave', 'Paid leave', 'Unpaid leave', 'Week-off swap']);
const HOLIDAY_CATEGORIES = new Set(['National', 'State', 'Company']);
type Payload = Record<string, unknown>;

function text(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `${label} is required.`);
  const result = value.trim();
  if (result.length < min || result.length > max) throw new HttpsError('invalid-argument', `${label} must be ${min}-${max} characters.`);
  return result;
}
function date(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpsError('invalid-argument', `Choose a valid ${label}.`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new HttpsError('invalid-argument', `Choose a valid ${label}.`);
  return value;
}
function inclusiveDays(start: string, end: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  return Math.floor((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000) + 1;
}
function indiaToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * Typed HR operations. Admin SDK writes bypass Firestore Rules, so every
 * operation performs role, identity, payload and state validation here.
 */
export const manageHrRecords = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const data = (request.data ?? {}) as Payload;
    const action = text(data.action, 'Action', 1, 40);
    const db = getFirestore();
    const userSnap = await db.collection('users').doc(uid).get();
    const user = userSnap.data();
    if (!userSnap.exists || user?.status !== 'active') throw new HttpsError('permission-denied', 'An active WELLWITH OS account is required.');
    const role = String(user.role ?? '');
    const isHr = HR_ROLES.has(role);

    if (action === 'saveHoliday' || action === 'deleteHoliday') {
      if (!isHr) throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can manage company holidays.');
      if (action === 'deleteHoliday') {
        const id = text(data.id, 'Holiday identifier', 1, 160);
        if (id.includes('/')) throw new HttpsError('invalid-argument', 'Invalid holiday identifier.');
        const ref = db.collection('hrRecords').doc(id);
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists || snap.data()?.recordType !== 'companyHoliday') throw new HttpsError('not-found', 'The company holiday was not found.');
          tx.delete(ref);
        });
        return { id, action: 'deleted' };
      }
      const title = text(data.title, 'Holiday name', 1, 100);
      const holidayDate = date(data.date, 'holiday date');
      const category = text(data.category, 'Holiday category', 1, 20);
      if (!HOLIDAY_CATEGORIES.has(category)) throw new HttpsError('invalid-argument', 'Choose a valid holiday category.');
      const description = typeof data.description === 'string' ? data.description.trim() : '';
      if (description.length > 500) throw new HttpsError('invalid-argument', 'Description cannot exceed 500 characters.');
      const id = typeof data.id === 'string' && data.id.trim() ? text(data.id, 'Holiday identifier', 1, 160) : randomUUID();
      if (id.includes('/')) throw new HttpsError('invalid-argument', 'Invalid holiday identifier.');
      const ref = db.collection('hrRecords').doc(id);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (data.id && (!snap.exists || snap.data()?.recordType !== 'companyHoliday')) throw new HttpsError('not-found', 'The company holiday no longer exists. Refresh and retry.');
        if (!data.id && snap.exists) throw new HttpsError('already-exists', 'The holiday identifier is already in use.');
        const now = FieldValue.serverTimestamp();
        const payload = { recordType: 'companyHoliday', title, date: holidayDate, category, description, status: 'published', updatedAt: now, updatedBy: uid };
        if (snap.exists) tx.update(ref, payload);
        else tx.create(ref, { ...payload, createdAt: now, createdBy: uid });
      });
      return { id, action: data.id ? 'updated' : 'created' };
    }

    if (action === 'submitLeaveRequest') {
      const profileRef = db.collection('staffAttendanceProfiles').doc(uid);
      const profileSnap = await profileRef.get();
      const profile = profileSnap.data();
      if (!profileSnap.exists || profile?.status !== 'active' || typeof profile.employeeId !== 'string' || !profile.employeeId) {
        throw new HttpsError('failed-precondition', 'Your login is not linked to an active employee record.');
      }
      const leaveType = text(data.leaveType, 'Leave type', 1, 40);
      if (!LEAVE_TYPES.has(leaveType)) throw new HttpsError('invalid-argument', 'Choose a valid leave type.');
      const startDate = date(data.startDate, 'start date');
      const endDate = date(data.endDate, 'end date');
      const days = inclusiveDays(startDate, endDate);
      if (startDate < indiaToday()) throw new HttpsError('failed-precondition', 'Leave requests cannot start in the past. Contact HR for a correction.');
      if (endDate < startDate || days < 1 || days > 366) throw new HttpsError('invalid-argument', 'Choose a valid leave date range of up to 366 days.');
      const reason = text(data.reason, 'Reason', 8, 500);
      const id = randomUUID();
      await db.collection('hrRecords').doc(id).create({
        recordType: 'leaveRequest', staffUid: uid, employeeId: profile.employeeId,
        employeeName: String(profile.employeeName ?? user.displayName ?? 'Staff'),
        leaveType, startDate, endDate, days, reason, status: 'pending',
        createdBy: uid, createdAt: FieldValue.serverTimestamp()
      });
      return { id, action: 'submitted', days };
    }

    if (action === 'decideLeaveRequest') {
      if (!isHr) throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can decide leave requests.');
      const id = text(data.id, 'Leave request identifier', 1, 160);
      if (id.includes('/')) throw new HttpsError('invalid-argument', 'Invalid leave request identifier.');
      const status = data.status;
      if (status !== 'approved' && status !== 'rejected') throw new HttpsError('invalid-argument', 'Choose approve or reject.');
      const decisionNote = text(data.decisionNote, 'Decision note', 8, 500);
      const ref = db.collection('hrRecords').doc(id);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.recordType !== 'leaveRequest') throw new HttpsError('not-found', 'The leave request was not found.');
        if (snap.data()?.status !== 'pending') throw new HttpsError('failed-precondition', 'This leave request has already been decided.');
        tx.update(ref, { status, decisionNote, decidedBy: uid, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      });
      return { id, action: status };
    }


    if (action === 'submitAttendanceCorrection') {
      const profileSnap = await db.collection('staffAttendanceProfiles').doc(uid).get();
      const profile = profileSnap.data();
      if (!profileSnap.exists || profile?.status !== 'active' || typeof profile.employeeId !== 'string' || !profile.employeeId) {
        throw new HttpsError('failed-precondition', 'Your login is not linked to an active employee record.');
      }
      const correctionDate = date(data.date, 'attendance date');
      if (correctionDate > indiaToday()) throw new HttpsError('invalid-argument', 'Attendance corrections cannot be submitted for a future date.');
      const requestedStatus = text(data.requestedStatus, 'Attendance status', 1, 30);
      const allowedStatuses = new Set(['Present', 'Half day', 'Paid leave', 'Unpaid leave', 'Absent', 'Weekly off', 'Holiday']);
      if (!allowedStatuses.has(requestedStatus)) throw new HttpsError('invalid-argument', 'Choose a valid attendance status.');
      const requestedCheckIn = typeof data.requestedCheckIn === 'string' ? data.requestedCheckIn : '';
      const requestedCheckOut = typeof data.requestedCheckOut === 'string' ? data.requestedCheckOut : '';
      const validTime = (value: string) => value === '' || /^([01]\\d|2[0-3]):[0-5]\\d$/.test(value);
      if (!validTime(requestedCheckIn) || !validTime(requestedCheckOut)) throw new HttpsError('invalid-argument', 'Enter valid 24-hour attendance times.');
      const reason = text(data.reason, 'Reason', 8, 500);
      const id = `attendanceCorrectionRequest_${uid}_${correctionDate.replaceAll('-', '')}`;
      const ref = db.collection('hrRecords').doc(id);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) throw new HttpsError('already-exists', 'A request already exists for this date. Contact HR for further review.');
        tx.create(ref, {
          recordType: 'attendanceCorrectionRequest', staffUid: uid,
          employeeId: profile.employeeId, employeeName: String(profile.employeeName ?? user.displayName ?? 'Staff'),
          employeeCode: String(profile.employeeCode ?? ''), date: correctionDate,
          requestedStatus, requestedCheckIn, requestedCheckOut, reason, status: 'pending',
          createdBy: uid, createdAt: FieldValue.serverTimestamp()
        });
      });
      return { id, action: 'submitted' };
    }

    if (action === 'decideAttendanceCorrection') {
      if (!isHr) throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can decide attendance corrections.');
      const id = text(data.id, 'Correction request identifier', 1, 160);
      if (id.includes('/')) throw new HttpsError('invalid-argument', 'Invalid correction request identifier.');
      const status = data.status;
      if (status !== 'approved' && status !== 'rejected') throw new HttpsError('invalid-argument', 'Choose approve or reject.');
      const decisionNote = text(data.decisionNote, 'Decision note', 8, 500);
      const requestRef = db.collection('hrRecords').doc(id);
      await db.runTransaction(async (tx) => {
        const requestSnap = await tx.get(requestRef);
        const requestData = requestSnap.data();
        if (!requestSnap.exists || requestData?.recordType !== 'attendanceCorrectionRequest') throw new HttpsError('not-found', 'The attendance correction request was not found.');
        if (requestData.status !== 'pending') throw new HttpsError('failed-precondition', 'This correction request has already been decided.');
        if (status === 'approved') {
          const matches = await tx.get(db.collection('hrRecords')
            .where('recordType', '==', 'attendance')
            .where('employeeId', '==', requestData.employeeId)
            .where('date', '==', requestData.date));
          if (matches.size > 1) throw new HttpsError('failed-precondition', 'Multiple attendance records exist for this employee and date. Resolve the duplicate records before approval.');
          const existing = matches.docs[0];
          const attendanceRef = existing ? existing.ref : db.collection('hrRecords').doc();
          const old = existing?.data();
          const remarks = `Staff correction request approved: ${decisionNote}`;
          const attendance = {
            recordType: 'attendance', employeeId: requestData.employeeId,
            employeeCode: requestData.employeeCode ?? '', employeeName: requestData.employeeName,
            date: requestData.date, status: requestData.requestedStatus,
            checkIn: requestData.requestedCheckIn ?? '', checkOut: requestData.requestedCheckOut ?? '',
            remarks, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid
          };
          if (existing) tx.update(attendanceRef, attendance);
          else tx.create(attendanceRef, { ...attendance, createdBy: uid });
          const auditRef = db.collection('hrRecords').doc();
          tx.create(auditRef, {
            recordType: 'attendanceCorrection', attendanceId: attendanceRef.id,
            employeeId: requestData.employeeId, employeeCode: requestData.employeeCode ?? '',
            employeeName: requestData.employeeName, date: requestData.date,
            oldStatus: old?.status ?? 'Absent', newStatus: requestData.requestedStatus,
            oldCheckIn: old?.checkIn ?? '', newCheckIn: requestData.requestedCheckIn ?? '',
            oldCheckOut: old?.checkOut ?? '', newCheckOut: requestData.requestedCheckOut ?? '',
            oldRemarks: old?.remarks ?? '', newRemarks: remarks,
            reason: `Staff request: ${requestData.reason} | HR decision: ${decisionNote}`,
            createdAt: FieldValue.serverTimestamp(), createdBy: uid
          });
        }
        tx.update(requestRef, { status, decisionNote, decidedBy: uid, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      });
      return { id, action: status };
    }

    throw new HttpsError('invalid-argument', 'Unsupported HR operation.');
  }
);
