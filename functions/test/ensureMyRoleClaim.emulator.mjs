import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || 'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const app = initializeApp({ projectId }, 'ensure-role-claim-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
const baseUrl = `http://127.0.0.1:5001/${projectId}/asia-south1/ensureMyRoleClaim`;
const apiKey = 'fake-api-key';

async function signInWithCustomToken(customToken) {
  const response = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  return body.idToken;
}

async function waitForRoleClaim(uid, expectedRole) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const claims = (await auth.getUser(uid)).customClaims || {};
    const matches = expectedRole === null
      ? !Object.prototype.hasOwnProperty.call(claims, 'role')
      : claims.role === expectedRole;
    if (matches) return claims;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for role claim ${String(expectedRole)} for ${uid}.`);
}

async function callEnsure(idToken) {
  return fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
    },
    body: JSON.stringify({ data: {} })
  });
}

const suffix = `claims-test-${Date.now()}`;
const uid = `emulator-${suffix}`;
let created = false;

try {
  await auth.createUser({ uid, email: `${suffix}@example.test`, password: 'test-password-123' });
  created = true;
  await auth.setCustomUserClaims(uid, { tenant: 'wellwith-test', featureFlag: true, stale: 'keep' });
  await db.collection('users').doc(uid).set({
    uid,
    status: 'active',
    role: 'cashier',
    displayName: 'Emulator Cashier'
  });
  // The Firestore trigger may synchronize the claim before the callable runs.
  // Wait for that trigger, then deliberately make the claim stale to exercise
  // the callable's own reconciliation path deterministically.
  await waitForRoleClaim(uid, 'cashier');
  await auth.setCustomUserClaims(uid, {
    tenant: 'wellwith-test',
    featureFlag: true,
    stale: 'keep',
    role: 'stale'
  });

  const unauthenticated = await callEnsure();
  assert.equal(unauthenticated.status, 401, 'callable must reject unauthenticated requests');

  const customToken = await auth.createCustomToken(uid);
  const initialIdToken = await signInWithCustomToken(customToken);
  const response = await callEnsure(initialIdToken);
  const payload = await response.json();
  assert.equal(response.ok, true, JSON.stringify(payload));
  assert.deepEqual(payload.result, { role: 'cashier', updated: true });

  const refreshedIdToken = await signInWithCustomToken(customToken);
  const decoded = await auth.verifyIdToken(refreshedIdToken);
  assert.equal(decoded.role, 'cashier');
  const claims = (await auth.getUser(uid)).customClaims;
  assert.equal(claims.tenant, 'wellwith-test');
  assert.equal(claims.featureFlag, true);
  assert.equal(claims.stale, 'keep');

  await db.collection('users').doc(uid).update({ role: 'manager' });
  await waitForRoleClaim(uid, 'manager');
  await auth.setCustomUserClaims(uid, {
    tenant: 'wellwith-test',
    featureFlag: true,
    stale: 'keep',
    role: 'cashier'
  });
  const secondResponse = await callEnsure(refreshedIdToken);
  const secondPayload = await secondResponse.json();
  assert.equal(secondResponse.ok, true, JSON.stringify(secondPayload));
  assert.deepEqual(secondPayload.result, { role: 'manager', updated: true });
  const secondToken = await signInWithCustomToken(customToken);
  const secondDecoded = await auth.verifyIdToken(secondToken);
  assert.equal(secondDecoded.role, 'manager');

  await db.collection('users').doc(uid).update({ status: 'inactive' });
  await waitForRoleClaim(uid, null);
  const inactiveResponse = await callEnsure(secondToken);
  assert.equal(inactiveResponse.status,  failedPreconditionStatus());
  console.log('PASS: callable rejects unauthenticated users, synchronizes active roles, preserves unrelated claims, refreshes changed roles, and rejects inactive profiles.');
} finally {
  if (created) {
    await db.collection('users').doc(uid).delete().catch(() => undefined);
    await auth.deleteUser(uid).catch(() => undefined);
  }
  await app.delete();
}

function failedPreconditionStatus() {
  // Firebase callable HttpsError: failed-precondition maps to HTTP 400.
  return 400;
}
