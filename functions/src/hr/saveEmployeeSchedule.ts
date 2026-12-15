import { randomUUID } from 'node:crypto';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const APPROVER_ROLES = new Set(['super_admin', 'owner', 'hr']);
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

type ScheduleInput = {
  employeeId?: unknown;
  shiftName?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  weeklyOffDays?: unknown;
  effectiveFrom?: unknown;
  notes?: unknown;
  reason?: unknown;
};

function requiredText(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `${label} is required.`);
  const result = value.trim();
  if (result.length < min || result.length > max) {
    throw new HttpsError('invalid-argument', `${label} must be between ${min} and ${max} characters.`);
  }
  return result;
}

function validateDate(value: unknown): string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new HttpsError('invalid-argument', 'Choose a valid effective date.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpsError('invalid-argument', 'Choose a valid effective date.');
  }
  return value;
}

function validateSchedule(input: ScheduleInput) {
  const shiftName = requiredText(input.shiftName, 'Shift name', 1, 60);
  const startTime = requiredText(input.startTime, 'Start time', 5, 5);
  const endTime = requiredText(input.endTime, 'End time', 5, 5);
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime) || startTime === endTime) {
    throw new HttpsError('invalid-argument', 'Enter valid start and end times. Overnight shifts are not supported.');
  }
  if (!Array.isArray(input.weeklyOffDays) || input.weeklyOffDays.length > 6
    || input.weeklyOffDays.some(day => !Number.isInteger(day) || day < 0 || day > 6)
    || new Set(input.weeklyOffDays).size !== input.weeklyOffDays.length) {
    throw new HttpsError('invalid-argument', 'Select zero to six unique weekly off days.');
  }
  const weeklyOffDays = [...input.weeklyOffDays as number[]].sort((a, b) => a - b);
  const effectiveFrom = validateDate(input.effectiveFrom);
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (notes.length > 500) throw new HttpsError('invalid-argument', 'Notes cannot exceed 500 characters.');
  const reason = requiredText(input.reason, 'Change reason', 8, 500);
  const employeeId = requiredText(input.employeeId, 'Employee', 1, 160);
  if (employeeId.includes('/')) throw new HttpsError('invalid-argument', 'Invalid employee identifier.');
  return { employeeId, shiftName, startTime, endTime, weeklyOffDays, effectiveFrom, notes, reason };
}

/**
 * Creates or updates one deterministic employee schedule together with its
 * immutable before/after audit record. Authorization and validation happen
 * server-side because Admin SDK writes bypass Firestore Security Rules.
 */
export const saveEmployeeSchedule = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');

    const db = getFirestore();
    const profileSnap = await db.collection('users').doc(uid).get();
    const profile = profileSnap.data();
    if (!profileSnap.exists || profile?.status !== 'active' || !APPROVER_ROLES.has(String(profile.role))) {
      throw new HttpsError('permission-denied', 'Only active HR, Owner or Super Admin accounts can manage employee schedules.');
    }

    const input = validateSchedule((request.data ?? {}) as ScheduleInput);
    const employeeRef = db.collection('hrRecords').doc(input.employeeId);
    const scheduleId = `employeeSchedule_${input.employeeId}`;
    const scheduleRef = db.collection('hrRecords').doc(scheduleId);
    const auditRef = db.collection('hrRecords').doc(randomUUID());
    return db.runTransaction(async (tx) => {
      const [employeeSnap, currentSnap] = await Promise.all([tx.get(employeeRef), tx.get(scheduleRef)]);
      if (!employeeSnap.exists || employeeSnap.data()?.recordType !== 'employee') {
        throw new HttpsError('not-found', 'The selected employee record was not found.');
      }
      const employeeName = String(employeeSnap.data()?.name ?? '').trim();
      if (!employeeName) throw new HttpsError('failed-precondition', 'The employee record has no valid name.');
      const current = currentSnap.exists ? currentSnap.data()! : null;
      if (current && (current.recordType !== 'employeeSchedule' || current.employeeId !== input.employeeId)) {
        throw new HttpsError('already-exists', 'The employee schedule record is inconsistent. Contact an administrator.');
      }
      const previousSnapshot = current ? {
        shiftName: current.shiftName,
        startTime: current.startTime,
        endTime: current.endTime,
        weeklyOffDays: current.weeklyOffDays,
        effectiveFrom: current.effectiveFrom,
        notes: current.notes ?? ''
      } : null;
      const nextSnapshot = {
        shiftName: input.shiftName,
        startTime: input.startTime,
        endTime: input.endTime,
        weeklyOffDays: input.weeklyOffDays,
        effectiveFrom: input.effectiveFrom,
        notes: input.notes
      };
      const action = current ? 'updated' : 'created';
      const now = FieldValue.serverTimestamp();
      tx.create(auditRef, {
        recordType: 'employeeScheduleAudit',
        scheduleId,
        employeeId: input.employeeId,
        employeeName,
        action,
        reason: input.reason,
        previousSnapshot,
        nextSnapshot,
        createdAt: now,
        createdBy: uid
      });
      const schedule = {
        recordType: 'employeeSchedule',
        employeeId: input.employeeId,
        employeeName,
        ...nextSnapshot,
        lastAuditId: auditRef.id,
        updatedAt: now,
        updatedBy: uid
      };
      if (current) tx.update(scheduleRef, schedule);
      else tx.create(scheduleRef, { ...schedule, createdAt: now, createdBy: uid });
      return { scheduleId, auditId: auditRef.id, action };
    });
  }
);
