import { adminAttendanceCorrection } from './adminAttendanceCorrection.js';
import { saveAttendanceGeofence } from './saveAttendanceGeofence.js';
import { saveExhibitionAttendanceSite } from './attendanceSites.js';
import {saveEventAttendanceSite} from './exhibitionAttendanceSites.js';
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

    if (['reviewAdminAttendanceCorrection','saveAdminAttendanceCorrection','reviewHistoricalAttendanceEntry','saveHistoricalAttendanceEntry'].includes(action)) {
      return adminAttendanceCorrection(db, uid, request.auth?.token.role, data);
    }

    if (action === 'saveAttendanceGeofence') {
      if (!isHr) throw new HttpsError('permission-denied', 'HR access required.');
      return saveAttendanceGeofence(db, uid, data);
    }

    if (action === 'saveExhibitionAttendanceSite') {
      if (!isHr) throw new HttpsError('permission-denied','HR access required.');
      return data.eventId!==undefined?saveEventAttendanceSite(db,uid,data):saveExhibitionAttendanceSite(db,uid,data);
    }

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
      const validTime = (value: string) => value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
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


    if (action === 'signoffAttendancePeriod' || action === 'reopenAttendancePeriod') {
      if (!isHr) throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can manage attendance period sign-off.');
      const month = text(data.month, 'Attendance month', 7, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpsError('invalid-argument', 'Choose a valid attendance month.');
      const [year, monthNumber] = month.split('-').map(Number);
      const monthLastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const lastDate = `${month}-${String(monthLastDay).padStart(2, '0')}`;
      const today = indiaToday();
      const currentMonth = today.slice(0, 7);
      if (month > currentMonth) throw new HttpsError('failed-precondition', 'A future attendance period cannot be changed.');
      const controlRef = db.collection('hrRecords').doc(`attendancePeriodControl_${month}`);
      if (action === 'signoffAttendancePeriod') {
        const note = text(data.note, 'Review note', 8, 500);
        const reviewedThrough = month === currentMonth ? today : lastDate;
        if (month === currentMonth && today !== lastDate) throw new HttpsError('failed-precondition', `Final sign-off is available only on the last day of the month (${lastDate}).`);
        const reviewCollection = db.collection('hrRecords');
        const pendingQuery = db.collection('hrRecords').where('recordType', '==', 'attendanceCorrectionRequest');
        const openLunchQuery = db.collection('staffLunchSessions').where('date', '>=', `${month}-01`).where('date', '<=', lastDate);
        const legacyQuery = db.collection('hrRecords').where('recordType', '==', 'attendancePeriodReview').limit(500);
        let reviewId = '';
        await db.runTransaction(async (tx) => {
          const [controlSnap, pendingSnap, lunchSnap, legacySnap] = await Promise.all([
            tx.get(controlRef), tx.get(pendingQuery), tx.get(openLunchQuery), tx.get(legacyQuery)
          ]);
          const control = controlSnap.data();
          if (controlSnap.exists && control?.status === 'locked') throw new HttpsError('failed-precondition', 'This period is already locked. Reopen it before signing off again.');
          const pendingCount = pendingSnap.docs.filter((doc) => doc.data().status === 'pending' && typeof doc.data().date === 'string' && doc.data().date >= `${month}-01` && doc.data().date <= lastDate).length;
          const openLunchCount = lunchSnap.docs.filter((doc) => doc.data().status === 'on_break').length;
          const hasLegacyReview = legacySnap.docs.some((doc) => doc.data().month === month);
          if (pendingCount) throw new HttpsError('failed-precondition', 'Resolve all pending staff correction requests before sign-off.');
          if (openLunchCount) throw new HttpsError('failed-precondition', 'Resolve all open lunch sessions before sign-off.');
          const revision: number = controlSnap.exists ? Number(control?.revision ?? 1) : 1;
          const id: string = revision === 1 ? `attendancePeriodReview_${month}` : `attendancePeriodReview_${month}_r${revision}`;
          const reviewRef = reviewCollection.doc(id);
          const existingReview = await tx.get(reviewRef);
          reviewId = id;
          if (!controlSnap.exists && hasLegacyReview) throw new HttpsError('failed-precondition', 'A legacy sign-off exists. Reopen it through the controlled workflow first.');
          if (existingReview.exists) throw new HttpsError('already-exists', 'This sign-off revision already exists. Refresh the period and retry.');
          const metric = (key: string) => {
            const value = Number(data[key] ?? 0);
            if (!Number.isInteger(value) || value < 0 || value > 100000) throw new HttpsError('invalid-argument', `Invalid review metric: ${key}.`);
            return value;
          };
          const now = FieldValue.serverTimestamp();
          tx.create(reviewRef, {
            recordType: 'attendancePeriodReview', month, revision, reviewedThrough, status: 'signed_off',
            reviewedBy: uid, note, attendanceCount: metric('attendanceCount'), missingPunchCount: metric('missingPunchCount'),
            missingAttendanceCount: metric('missingAttendanceCount'), unpaidLeaveCount: metric('unpaidLeaveCount'),
            openLunchCount, overAllowanceCount: metric('overAllowanceCount'),
            pendingCorrectionCount: pendingCount, employeeCount: metric('employeeCount'),
            createdAt: now, createdBy: uid
          });
          const controlPayload = {
            recordType: 'attendancePeriodControl', month, status: 'locked', revision, currentReviewId: id,
            lockedBy: uid, lockedAt: now, updatedBy: uid, updatedAt: now,
            ...(!controlSnap.exists ? { createdBy: uid } : {})
          };
          tx.set(controlRef, controlPayload, { merge: true });
        });
        return { id: reviewId, action: 'signed_off' };
      }

      const reason = text(data.reason, 'Reopen reason', 8, 500);
      const payrollLockRef = db.collection('hrRecords').doc(`payrollMonthLock_${month}`);
      const legacyQuery = db.collection('hrRecords').where('recordType', '==', 'attendancePeriodReview').limit(500);
      const auditRef = db.collection('hrRecords').doc();
      await db.runTransaction(async (tx) => {
        const [controlSnap, payrollLockSnap, legacySnap] = await Promise.all([tx.get(controlRef), tx.get(payrollLockRef), tx.get(legacyQuery)]);
        const control = controlSnap.data();
        const legacyReview = legacySnap.docs.find((doc) => doc.data().month === month);
        const previousReviewId = controlSnap.exists ? String(control?.currentReviewId ?? '') : String(legacyReview?.id ?? '');
        const previousRevision = controlSnap.exists ? Number(control?.revision ?? 1) : 1;
        const locked = (controlSnap.exists && control?.status === 'locked') || (!controlSnap.exists && !!previousReviewId);
        if (!locked || !previousReviewId) throw new HttpsError('failed-precondition', 'Only a signed-off period can be reopened.');
        if (payrollLockSnap.exists) {
          const lock = payrollLockSnap.data()!;
          const runId = String(lock.runId ?? '');
          const voidId = String(lock.lastVoidRecordId ?? `payrollVoid_${runId}`);
          const voidSnap = runId ? await tx.get(db.collection('hrRecords').doc(voidId)) : null;
          const voided = !!voidSnap?.exists && voidSnap.data()?.recordType === 'payrollVoid' && voidSnap.data()?.runId === runId;
          if (!voided) throw new HttpsError('failed-precondition', 'An active payroll run exists for this month. Void it before reopening attendance.');
        }
        const now = FieldValue.serverTimestamp();
        tx.create(auditRef, {
          recordType: 'attendancePeriodReopen', month, controlId: controlRef.id, previousReviewId,
          previousRevision, newRevision: previousRevision + 1, reason, reopenedBy: uid,
          reopenedAt: now, createdAt: now, createdBy: uid
        });
        const controlUpdate = {
          recordType: 'attendancePeriodControl', month, status: 'open', revision: previousRevision + 1,
          currentReviewId: previousReviewId, lastReopenAuditId: auditRef.id, reopenReason: reason,
          reopenedBy: uid, reopenedAt: now, updatedBy: uid, updatedAt: now,
          ...(!controlSnap.exists ? { createdBy: uid } : {})
        };
        tx.set(controlRef, controlUpdate, { merge: true });
      });
      return { id: auditRef.id, action: 'reopened' };
    }

    if (action === 'correctLunchSession') {
      if (role !== 'super_admin') throw new HttpsError('permission-denied', 'Only an active Super Admin can correct lunch sessions.');
      const sessionId = text(data.sessionId, 'Lunch session identifier', 1, 160);
      if (sessionId.includes('/')) throw new HttpsError('invalid-argument', 'Invalid lunch session identifier.');
      const dateValue = date(data.date, 'lunch date');
      const start = text(data.startTime, 'Lunch start time', 5, 5);
      const end = typeof data.endTime === 'string' ? data.endTime.trim() : '';
      const validTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
      if (!validTime(start) || (end !== '' && !validTime(end))) throw new HttpsError('invalid-argument', 'Enter valid 24-hour lunch times.');
      if (end && end < start) throw new HttpsError('invalid-argument', 'Lunch end time cannot be earlier than start time.');
      const reason = text(data.reason, 'Correction reason', 1, 500);
      if (data.date !== dateValue) throw new HttpsError('invalid-argument', 'Invalid lunch date.');
      const toIndiaTimestamp = (time: string) => {
        const [y, m, d] = dateValue.split('-').map(Number);
        const [h, minute] = time.split(':').map(Number);
        const instant = Date.UTC(y, m - 1, d, h - 5, minute - 30);
        return new Date(instant);
      };
      const sessionRef = db.collection('staffLunchSessions').doc(sessionId);
      const correctionRef = db.collection('staffLunchCorrections').doc();
      await db.runTransaction(async (tx) => {
        const sessionSnap = await tx.get(sessionRef);
        if (!sessionSnap.exists) throw new HttpsError('not-found', 'The lunch session was not found.');
        const session = sessionSnap.data()!;
        if (session.date !== dateValue || typeof session.staffUid !== 'string' || !session.staffUid ||
            typeof session.employeeId !== 'string' || !session.employeeId || typeof session.employeeName !== 'string') {
          throw new HttpsError('failed-precondition', 'The lunch session identity or date is incomplete. Refresh the record before correcting it.');
        }
        if (session.status !== 'on_break' && session.status !== 'completed') throw new HttpsError('failed-precondition', 'This lunch session has an unsupported status.');
        if (session.status === 'completed' && !end) throw new HttpsError('invalid-argument', 'A completed lunch record must have an end time.');
        const startDate = toIndiaTimestamp(start);
        const endDate = end ? toIndiaTimestamp(end) : null;
        const oldStart = session.lunchStartedAt ?? null;
        const oldEnd = session.lunchEndedAt ?? null;
        const now = FieldValue.serverTimestamp();
        tx.create(correctionRef, {
          sessionId, staffUid: session.staffUid, employeeId: session.employeeId, employeeName: session.employeeName,
          date: dateValue, oldLunchStartedAt: oldStart, oldLunchEndedAt: oldEnd,
          newLunchStartedAt: startDate, newLunchEndedAt: endDate, reason,
          correctedBy: uid, createdAt: now
        });
        tx.update(sessionRef, {
          lunchStartedAt: startDate, lunchEndedAt: endDate, status: endDate ? 'completed' : 'on_break',
          lastCorrectionId: correctionRef.id, correctedAt: now, correctedBy: uid
        });
      });
      return { id: correctionRef.id, action: 'corrected' };
    }

    throw new HttpsError('invalid-argument', 'Unsupported HR operation.');
  }
);
