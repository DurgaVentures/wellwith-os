import { randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'cashier']);
const CUSTOMER_CLAIM = 'wellwithCustomer';
type Payload = Record<string, unknown>;

function normalizeMobile(value: unknown): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'Enter the registered mobile number.');
  const digits = value.replace(/\\D/g, '');
  const mobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (!/^\\d{10}$/.test(mobile)) throw new HttpsError('invalid-argument', 'Enter a valid 10-digit Indian mobile number.');
  return mobile;
}
function pinValue(value: unknown): string {
  if (typeof value !== 'string' || !/^\\d{4}$/.test(value)) throw new HttpsError('invalid-argument', 'PIN must contain exactly 4 digits.');
  return value;
}
function hashPin(pin: string, salt: string): string {
  return scryptSync(pin, salt, 64).toString('hex');
}
function matchesPin(pin: string, salt: string, expected: string): boolean {
  const actual = Buffer.from(hashPin(pin, salt), 'hex');
  const stored = Buffer.from(expected, 'hex');
  return actual.length === stored.length && timingSafeEqual(actual, stored);
}
function temporaryPin(): string {
  return String(randomInt(0, 10000)).padStart(4, '0');
}

export const manageCustomerStoreAccess = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    if (profile?.status !== 'active' || !STAFF_ROLES.has(String(profile.role ?? ''))) {
      throw new HttpsError('permission-denied', 'Your role cannot manage customer store access.');
    }
    const action = request.data?.action;
    if (action !== 'issuePin' && action !== 'resetPin' && action !== 'disable') {
      throw new HttpsError('invalid-argument', 'Choose a valid customer access action.');
    }
    const customerId = typeof request.data?.customerId === 'string' ? request.data.customerId.trim() : '';
    if (!customerId || customerId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid customer.');
    const customerRef = db.collection('customers').doc(customerId);
    const credentialRef = db.collection('customerStoreCredentials').doc(customerId);
    const [customerSnap, credentialSnap] = await Promise.all([customerRef.get(), credentialRef.get()]);
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') throw new HttpsError('not-found', 'An active customer record is required.');
    const customer = customerSnap.data()!;
    const mobile = normalizeMobile(String(customer.mobileNormalized ?? customer.mobile ?? ''));
    const now = FieldValue.serverTimestamp();
    if (action === 'disable') {
      if (credentialSnap.exists) await credentialRef.set({ enabled: false, updatedAt: now, updatedBy: uid }, { merge: true });
      return { action: 'disabled' };
    }
    if (action === 'issuePin' && credentialSnap.exists && credentialSnap.data()?.enabled === true) {
      throw new HttpsError('already-exists', 'Customer store access already exists. Use Reset PIN instead.');
    }
    const pin = temporaryPin();
    const salt = randomBytes(16).toString('hex');
    await credentialRef.set({
      customerId, mobile, pinSalt: salt, pinHash: hashPin(pin, salt),
      enabled: true, mustChangePin: true, failedAttempts: 0, lockedUntil: null,
      createdAt: credentialSnap.exists ? credentialSnap.data()?.createdAt ?? now : now,
      createdBy: credentialSnap.exists ? credentialSnap.data()?.createdBy ?? uid : uid,
      updatedAt: now, updatedBy: uid
    });
    return { action: action === 'issuePin' ? 'issued' : 'reset', temporaryPin: pin };
  }
);

export const customerStoreLogin = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const pin = pinValue(request.data?.pin);
    const db = getFirestore();
    const rateRef = db.collection('customerStoreLoginAttempts').doc(mobile);
    const credentialQuery = await db.collection('customerStoreCredentials').where('mobile', '==', mobile).limit(2).get();
    if (credentialQuery.size !== 1) throw new HttpsError('unauthenticated', 'Mobile number or PIN is incorrect.');
    const credentialDoc = credentialQuery.docs[0];
    const credential = credentialDoc.data();
    const rate = (await rateRef.get()).data();
    const lockedUntil = rate?.lockedUntil?.toDate?.();
    if (lockedUntil instanceof Date && lockedUntil.getTime() > Date.now()) {
      throw new HttpsError('resource-exhausted', 'Too many attempts. Ask the store to reset your PIN.');
    }
    if (credential.enabled !== true || typeof credential.pinSalt !== 'string' || typeof credential.pinHash !== 'string') {
      throw new HttpsError('unauthenticated', 'Mobile number or PIN is incorrect.');
    }
    if (!matchesPin(pin, credential.pinSalt, credential.pinHash)) {
      let locked = false;
      await db.runTransaction(async tx => {
        const latest = (await tx.get(rateRef)).data();
        const latestLock = latest?.lockedUntil?.toDate?.();
        if (latestLock instanceof Date && latestLock.getTime() > Date.now()) {
          locked = true;
          return;
        }
        const attempts = Number(latest?.failedAttempts ?? 0) + 1;
        locked = attempts >= 5;
        tx.set(rateRef, {
          failedAttempts: locked ? 0 : attempts,
          lockedUntil: locked ? new Date(Date.now() + 15 * 60 * 1000) : null,
          updatedAt: FieldValue.serverTimestamp()
        });
      });
      if (locked) throw new HttpsError('resource-exhausted', 'Too many attempts. Ask the store to reset your PIN.');
      throw new HttpsError('unauthenticated', 'Mobile number or PIN is incorrect.');
    }
    await rateRef.delete().catch(() => undefined);
    const customerId = credentialDoc.id;
    const customerSnap = await db.collection('customers').doc(customerId).get();
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') {
      throw new HttpsError('permission-denied', 'Customer account is inactive. Contact the store.');
    }
    const auth = getAuth();
    const customerUid = `customer_${customerId}`;
    let user;
    try {
      user = await auth.getUser(customerUid);
    } catch {
      user = await auth.createUser({ uid: customerUid, displayName: String(customerSnap.data()?.name ?? 'WELLWITH Customer') });
    }
    await auth.setCustomUserClaims(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
    const customToken = await auth.createCustomToken(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
    return { customToken, mustChangePin: credential.mustChangePin === true };
  }
);

export const changeCustomerStorePin = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    const claims = request.auth?.token as Record<string, unknown> | undefined;
    if (!uid || claims?.[CUSTOMER_CLAIM] !== true || typeof claims.customerId !== 'string') {
      throw new HttpsError('permission-denied', 'A customer store session is required.');
    }
    const currentPin = pinValue(request.data?.currentPin);
    const nextPin = pinValue(request.data?.newPin);
    if (currentPin === nextPin) throw new HttpsError('invalid-argument', 'Choose a different PIN.');
    const db = getFirestore();
    const ref = db.collection('customerStoreCredentials').doc(claims.customerId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.enabled !== true) throw new HttpsError('permission-denied', 'Customer store access is disabled.');
    const credential = snap.data()!;
    if (!matchesPin(currentPin, String(credential.pinSalt), String(credential.pinHash))) {
      throw new HttpsError('unauthenticated', 'Current PIN is incorrect.');
    }
    const salt = randomBytes(16).toString('hex');
    await ref.update({
      pinSalt: salt, pinHash: hashPin(nextPin, salt), mustChangePin: false,
      failedAttempts: 0, lockedUntil: null, updatedAt: FieldValue.serverTimestamp()
    });
    return { changed: true };
  }
);
