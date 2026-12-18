import { randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'cashier']);
const CUSTOMER_CLAIM = 'wellwithCustomer';

function normalizeMobile(value: unknown): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'Enter the registered mobile number.');
  const digits = value.replace(/\D/g, '');
  const mobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (!/^\d{10}$/.test(mobile)) throw new HttpsError('invalid-argument', 'Enter a valid 10-digit Indian mobile number.');
  return mobile;
}
function pinValue(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}$/.test(value)) throw new HttpsError('invalid-argument', 'PIN must contain exactly 4 digits.');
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


export const updateCustomerStoreMobile = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    if (profile?.status !== 'active' || !STAFF_ROLES.has(String(profile.role ?? ''))) {
      throw new HttpsError('permission-denied', 'Your role cannot update customer store mobile numbers.');
    }
    const customerId = typeof request.data?.customerId === 'string' ? request.data.customerId.trim() : '';
    const mobile = normalizeMobile(request.data?.mobile);
    const updateInvoices = request.data?.updateInvoices === true;
    if (!customerId || customerId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid customer.');
    const customerRef = db.collection('customers').doc(customerId);
    const credentialRef = db.collection('customerStoreCredentials').doc(customerId);
    const [customerSnap, credentialSnap] = await Promise.all([customerRef.get(), credentialRef.get()]);
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') throw new HttpsError('not-found', 'An active customer record is required.');
    if (!credentialSnap.exists || credentialSnap.data()?.enabled !== true || typeof credentialSnap.data()?.pinHash !== 'string') {
      throw new HttpsError('failed-precondition', 'Set up customer store access and a PIN before changing its login mobile.');
    }
    const matches = await db.collection('customerStoreCredentials').where('mobile', '==', mobile).limit(2).get();
    if (matches.docs.some(d => d.id !== customerId)) throw new HttpsError('already-exists', 'This mobile number is already assigned to another customer store account.');
    const oldMobile = normalizeMobile(String(credentialSnap.data()?.mobile ?? ''));
    if (oldMobile === mobile && !updateInvoices) return { updated: false, updatedInvoices: 0, mobile };
    await db.runTransaction(async tx => {
      const latest = await tx.get(credentialRef);
      if (!latest.exists || latest.data()?.enabled !== true) throw new HttpsError('failed-precondition', 'Customer store access changed. Refresh and retry.');
      tx.update(credentialRef, { mobile, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid, mobileUpdatedAt: FieldValue.serverTimestamp(), mobileUpdatedBy: uid });
    });
    let updatedInvoices = 0;
    if (updateInvoices) {
      const sales = await db.collection('sales').where('customerId', '==', customerId).get();
      const eligible = sales.docs.filter(d => String(d.data().customerMobile ?? '').replace(/\D/g, '').slice(-10) !== mobile);
      for (let offset = 0; offset < eligible.length; offset += 400) {
        const batch = db.batch();
        for (const saleDoc of eligible.slice(offset, offset + 400)) {
          const sale = saleDoc.data();
          const auditRef = db.collection('salesEditHistory').doc();
          const beforeUpdatedAt = sale.updatedAt ?? sale.createdAt ?? null;
          const after = {
            invoiceNo: String(sale.invoiceNo ?? saleDoc.id),
            customerId,
            channel: String(sale.channel ?? 'store'),
            total: sale.total ?? sale.subtotal ?? 0,
            items: Array.isArray(sale.items) ? sale.items : [],
            customerMobile: mobile,
            lastEditHistoryId: auditRef.id
          };
          batch.create(auditRef, {
            saleId: saleDoc.id, invoiceNo: after.invoiceNo,
            reason: 'Corrected customer mobile after staff billing entry error.',
            before: {
              invoiceNo: after.invoiceNo, customerId: sale.customerId ?? null,
              customerMobile: sale.customerMobile ?? '',
              lastEditHistoryId: sale.lastEditHistoryId ?? '',
              updatedAt: beforeUpdatedAt
            },
            after,
            stockMovementIds: [], createdAt: FieldValue.serverTimestamp(), createdBy: uid
          });
          batch.update(saleDoc.ref, {
            customerMobile: mobile, lastEditHistoryId: auditRef.id,
            updatedAt: FieldValue.serverTimestamp(), updatedBy: uid
          });
        }
        await batch.commit();
        updatedInvoices += eligible.slice(offset, offset + 400).length;
      }
    }
    return { updated: true, oldMobile, mobile, updatedInvoices };
  }
);


export const listCustomerStoreMembers = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    if (profile?.status !== 'active' || !STAFF_ROLES.has(String(profile.role ?? ''))) {
      throw new HttpsError('permission-denied', 'Your role cannot view customer store members.');
    }
    const pageSize = Math.min(200, Math.max(1, Number(request.data?.pageSize) || 100));
    const cursor = typeof request.data?.cursor === 'string' ? request.data.cursor.trim() : '';
    let query = db.collection('customerStoreCredentials')
      .where('enabled', '==', true)
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (cursor) query = query.startAfter(cursor) as typeof query;
    const credentials = await query.get();
    // The credential is the source of truth for an Online Store account.
    // Do not require a matching CRM record: include every enabled account
    // with a PIN hash, including direct online registrations and temporary
    // staff-issued PINs that still require the customer to change the PIN.
    const configured = credentials.docs.filter(doc =>
      typeof doc.data().pinHash === 'string' && doc.data().pinHash.length > 0
    );
    const customers = await Promise.all(configured.map(doc => db.collection('customers').doc(doc.id).get()));
    const members = configured.flatMap((credential, index) => {
      const customer = customers[index];
      if (customer.exists && customer.data()?.status === 'inactive') return [];
      const data = customer.data() ?? {};
      const credentialData = credential.data();
      const stamp = credentialData.createdAt?.toDate?.() ?? null;
      return [{
        customerId: String(credentialData.customerId ?? credential.id),
        name: String(data.name ?? credentialData.name ?? 'Online Store customer'),
        mobile: String(credentialData.mobile ?? ''),
        crmMobile: String(data.mobileNormalized ?? data.mobile ?? ''),
        email: String(data.email ?? credentialData.email ?? ''),
        city: String(data.city ?? credentialData.city ?? ''),
        state: String(data.state ?? credentialData.state ?? ''),
        customerType: String(data.type ?? 'retail'),
        channel: String(data.crmSegmentChannel ?? data.acquisitionChannel ?? credentialData.onboarding ?? 'online'),
        signedUpAt: stamp instanceof Date ? stamp.toISOString() : '',
        onboarding: String(credentialData.onboarding ?? ''),
        lastUpdatedAt: credentialData.updatedAt?.toDate?.()?.toISOString?.() ?? '',
        mustChangePin: credentialData.mustChangePin === true
      }];
    });
    return {
      members,
      nextCursor: credentials.docs.length === pageSize ? credentials.docs[credentials.docs.length - 1].id : null,
      pageSize
    };
  }
);


async function findCustomerByMobile(mobile: string) {
  const db = getFirestore();

  // Customer CRM stores all four segments (store, online, b2b, exhibition)
  // in the same canonical customers collection. Search without a segment
  // filter so a returning customer is recognized regardless of channel.
  // Include legacy display formats because older records may not have
  // mobileNormalized populated.
  const mobileVariants = [...new Set([
    mobile,
    `91${mobile}`,
    `+${'91'}${mobile}`,
    `+91 ${mobile}`,
    `0${mobile}`
  ])];
  const [normalized, raw] = await Promise.all([
    db.collection('customers').where('mobileNormalized', '==', mobile).limit(3).get(),
    db.collection('customers').where('mobile', 'in', mobileVariants).limit(3).get()
  ]);

  const matches = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const doc of [...normalized.docs, ...raw.docs]) matches.set(doc.id, doc);

  // A normalized match and a formatted legacy match to the same document
  // are deduplicated by document ID. Distinct customer documents for one
  // mobile number are deliberately rejected rather than choosing a segment.
  if (matches.size > 1) {
    throw new HttpsError(
      'failed-precondition',
      'We found multiple customer records for this mobile number across WELLWITH Customer CRM. Please contact the store to reconcile the duplicate records.'
    );
  }
  return [...matches.values()][0] ?? null;
}

async function issueCustomerToken(customerId: string, customerName: string) {
  const auth = getAuth();
  const customerUid = `customer_${customerId}`;
  try { await auth.getUser(customerUid); }
  catch { await auth.createUser({ uid: customerUid, displayName: customerName || 'WELLWITH Customer' }); }
  await auth.setCustomUserClaims(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
  return auth.createCustomToken(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
}

export const checkCustomerStoreMobile = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const db = getFirestore();
    const credentialMatches = await db.collection('customerStoreCredentials').where('mobile', '==', mobile).limit(2).get();
    if (credentialMatches.size === 1) {
      const credential = credentialMatches.docs[0];
      const customer = await db.collection('customers').doc(credential.id).get();
      return { registered: customer.exists && customer.data()?.status !== 'inactive', pinConfigured: credential.data()?.enabled === true && typeof credential.data()?.pinHash === 'string' };
    }
    if (credentialMatches.size > 1) throw new HttpsError('failed-precondition', 'This mobile number is linked to duplicate store accounts. Contact the store.');
    const customer = await findCustomerByMobile(mobile);
    if (!customer || customer.data()?.status === 'inactive') return { registered: false, pinConfigured: false };
    const existingCredential = await db.collection('customerStoreCredentials').doc(customer.id).get();
    if (existingCredential.exists && String(existingCredential.data()?.mobile ?? '') !== mobile) {
      return { registered: false, pinConfigured: false };
    }
    return { registered: true, pinConfigured: existingCredential.exists && existingCredential.data()?.enabled === true && typeof existingCredential.data()?.pinHash === 'string' };
  }
);

export const createCustomerStorePin = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const pin = pinValue(request.data?.pin);
    const customer = await findCustomerByMobile(mobile);
    if (!customer || customer.data()?.status === 'inactive') {
      throw new HttpsError('not-found', 'You are not registered with WELLWITH. Please register as a new customer.');
    }
    const db = getFirestore();
    const ref = db.collection('customerStoreCredentials').doc(customer.id);
    const salt = randomBytes(16).toString('hex');
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.exists && current.data()?.enabled === true && typeof current.data()?.pinHash === 'string') {
        throw new HttpsError('already-exists', 'A PIN is already set. Please sign in with your PIN.');
      }
      tx.set(ref, {
        customerId: customer.id, mobile, pinSalt: salt, pinHash: hashPin(pin, salt),
        enabled: true, mustChangePin: false, failedAttempts: 0, lockedUntil: null,
        createdAt: current.exists ? current.data()?.createdAt ?? FieldValue.serverTimestamp() : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(), onboarding: 'customer_self_service'
      });
    });
    const customToken = await issueCustomerToken(customer.id, String(customer.data()?.name ?? 'WELLWITH Customer'));
    return { customToken };
  }
);

export const registerCustomerStoreAccount = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const pin = pinValue(request.data?.pin);
    const name = typeof request.data?.name === 'string' ? request.data.name.trim().slice(0, 100) : '';
    if (name.length < 2) throw new HttpsError('invalid-argument', 'Enter your name to create your customer account.');
    const existing = await findCustomerByMobile(mobile);
    if (existing && existing.data()?.status !== 'inactive') {
      throw new HttpsError('already-exists', 'This mobile number is already registered. Please sign in or create your PIN.');
    }
    const db = getFirestore();
    const customerId = `online_${mobile}`;
    const customerRef = db.collection('customers').doc(customerId);
    const credentialRef = db.collection('customerStoreCredentials').doc(customerId);
    const salt = randomBytes(16).toString('hex');
    await db.runTransaction(async tx => {
      const [customerSnap, credentialSnap] = await Promise.all([tx.get(customerRef), tx.get(credentialRef)]);
      if (customerSnap.exists || credentialSnap.exists) throw new HttpsError('already-exists', 'This mobile number already has a WELLWITH customer account. Please sign in.');
      tx.set(customerRef, {
        name, mobile, mobileNormalized: mobile, type: 'retail', email: '', gstin: '',
        billingAddress: '', shippingAddress: '', city: '', state: 'Karnataka', stateCode: '29',
        pincode: '', notes: 'Self-registered through WELLWITH Customer Store',
        status: 'active', acquisitionChannel: 'online', crmSegmentChannel: 'online',
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
      tx.set(credentialRef, {
        customerId, mobile, pinSalt: salt, pinHash: hashPin(pin, salt),
        enabled: true, mustChangePin: false, failedAttempts: 0, lockedUntil: null,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        onboarding: 'customer_self_service'
      });
    });
    const customToken = await issueCustomerToken(customerId, name);
    return { customToken };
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
    try { await auth.getUser(customerUid); }
    catch { await auth.createUser({ uid: customerUid, displayName: String(customerSnap.data()?.name ?? 'WELLWITH Customer') }); }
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
    const attemptsRef = db.collection('customerStoreLoginAttempts').doc(String(credential.mobile));
    const attemptState = (await attemptsRef.get()).data();
    const lockExpiry = attemptState?.lockedUntil?.toDate?.();
    if (lockExpiry instanceof Date && lockExpiry.getTime() > Date.now()) {
      throw new HttpsError('resource-exhausted', 'Too many attempts. Ask the store to reset your PIN.');
    }
    if (!matchesPin(currentPin, String(credential.pinSalt), String(credential.pinHash))) {
      let locked = false;
      await db.runTransaction(async tx => {
        const latest = (await tx.get(attemptsRef)).data();
        const attempts = Number(latest?.failedAttempts ?? 0) + 1;
        locked = attempts >= 5;
        tx.set(attemptsRef, {
          failedAttempts: locked ? 0 : attempts,
          lockedUntil: locked ? new Date(Date.now() + 15 * 60 * 1000) : null,
          updatedAt: FieldValue.serverTimestamp()
        });
      });
      if (locked) throw new HttpsError('resource-exhausted', 'Too many attempts. Ask the store to reset your PIN.');
      throw new HttpsError('unauthenticated', 'Current PIN is incorrect.');
    }
    await attemptsRef.delete().catch(() => undefined);
    const salt = randomBytes(16).toString('hex');
    await ref.update({
      pinSalt: salt, pinHash: hashPin(nextPin, salt), mustChangePin: false,
      failedAttempts: 0, lockedUntil: null, updatedAt: FieldValue.serverTimestamp()
    });
    return { changed: true };
  }
);


async function requireCustomer(request: any): Promise<string> {
  const claims = request.auth?.token as Record<string, unknown> | undefined;
  if (!request.auth?.uid || claims?.[CUSTOMER_CLAIM] !== true || typeof claims.customerId !== 'string') {
    throw new HttpsError('permission-denied', 'A customer store session is required.');
  }
  const credential = await getFirestore().collection('customerStoreCredentials').doc(claims.customerId).get();
  if (!credential.exists || credential.data()?.enabled !== true) {
    throw new HttpsError('permission-denied', 'Customer store access is disabled.');
  }
  if (credential.data()?.mustChangePin === true) {
    throw new HttpsError('failed-precondition', 'Change your temporary PIN before continuing.');
  }
  return claims.customerId;
}

export const getCustomerStoreData = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const db = getFirestore();
    const customerSnap = await db.collection('customers').doc(customerId).get();
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') {
      throw new HttpsError('permission-denied', 'Customer account is inactive.');
    }
    const customer = customerSnap.data()!;
    const credentialSnap = await db.collection('customerStoreCredentials').doc(customerId).get();
    const mobile = String(credentialSnap.data()?.mobile ?? customer.mobileNormalized ?? customer.mobile ?? '').replace(/\D/g, '');
    const normalizedMobile = mobile.length === 12 && mobile.startsWith('91') ? mobile.slice(2) : mobile;
    const mobileCandidates = [...new Set([
      normalizedMobile,
      normalizedMobile ? `+91${normalizedMobile}` : '',
      normalizedMobile ? `91${normalizedMobile}` : '',
      normalizedMobile ? `0${normalizedMobile}` : ''
    ].filter(Boolean))];
    const salesQueries = [
      db.collection('sales').where('customerId', '==', customerId).limit(100).get(),
      ...mobileCandidates.map(value => db.collection('sales').where('customerMobile', '==', value).limit(100).get())
    ];
    const [productsSnap, ...salesSnapshots] = await Promise.all([
      db.collection('products').where('status', '==', 'active').get(),
      ...salesQueries,
      db.collection('customerStoreOrders').where('customerId', '==', customerId).limit(100).get()
    ]);
    const onlineOrdersSnap = await db.collection('customerStoreOrders')
      .where('customerId', '==', customerId).limit(50).get();
    const onlineOrders = onlineOrdersSnap.docs.map(doc => {
      const order = doc.data();
      return {
        id: doc.id, invoiceNo: String(order.invoiceNo ?? ''), total: Number(order.total ?? 0),
        status: String(order.status ?? 'payment_pending'),
        paymentStatus: String(order.payment?.status ?? 'created'),
        courier: String(order.courier ?? ''),
        trackingNumber: String(order.trackingNumber ?? ''),
        dispatchStatus: String(order.dispatchStatus ?? ''),
        createdAt: order.createdAt?.toDate?.()?.toISOString?.() ?? '',
        items: Array.isArray(order.items) ? order.items.slice(0, 30).map((item: any) => ({
          productId: String(item.productId ?? ''), name: String(item.name ?? ''),
          quantity: Number(item.quantity ?? 0), lineTotal: Number(item.lineTotal ?? 0)
        })) : []
      };
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const salesById = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const snapshot of salesSnapshots) {
      for (const saleDoc of snapshot.docs) {
        const sale = saleDoc.data();
        const saleMobile = String(sale.customerMobile ?? '').replace(/\D/g, '');
        const normalizedSaleMobile = saleMobile.length === 12 && saleMobile.startsWith('91') ? saleMobile.slice(2) : saleMobile;
        if (String(sale.customerId ?? '') === customerId || (normalizedMobile.length === 10 && normalizedSaleMobile === normalizedMobile)) {
          salesById.set(saleDoc.id, saleDoc);
        }
      }
    }
    const latestPurchasePriceByProduct = new Map<string, { price: number; timestamp: number }>();
    const orderedSales = [...salesById.values()].sort((left, right) => {
      const stamp = (snapshot: FirebaseFirestore.QueryDocumentSnapshot) => {
        const data = snapshot.data();
        const created = data.createdAt?.toDate?.()?.getTime?.();
        if (Number.isFinite(created)) return created;
        const parsed = Date.parse(String(data.saleDate ?? ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return stamp(right) - stamp(left);
    });
    const recordLatestItems = (items: any[], timestamp: number) => {
      for (const item of items) {
        const productId = String(item.productId ?? item.id ?? '');
        const rawUnitPrice = Number(item.unitPrice ?? 0);
        const unitPrice = String(item.saleUnit ?? 'pack') === 'piece'
          ? rawUnitPrice * Math.max(1, Number(item.piecesPerPack ?? 1)) : rawUnitPrice;
        if (!productId || item.isFree === true || item.lineType === 'free_item' ||
            !Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const previous = latestPurchasePriceByProduct.get(productId);
        if (!previous || timestamp > previous.timestamp) latestPurchasePriceByProduct.set(productId, { price: unitPrice, timestamp });
      }
    };
    for (const saleDoc of orderedSales) {
      const sale = saleDoc.data();
      const channel = String(sale.channel || sale.transactionChannel || '').toLowerCase();
      const paymentStatus = String(sale.paymentStatus ?? '').toLowerCase();
      const total = Number(sale.total ?? sale.subtotal ?? 0);
      const paidAmount = Number(sale.paidAmount ?? 0);
      const fullyPaid = paymentStatus === 'paid' || (total > 0 && paidAmount >= total);
      if (sale.status !== 'completed' || channel === 'b2b' || !fullyPaid || !Array.isArray(sale.items)) continue;
      const created = sale.createdAt?.toDate?.()?.getTime?.();
      const parsed = Date.parse(String(sale.saleDate ?? ''));
      recordLatestItems(sale.items, Number.isFinite(created) ? created : Number.isFinite(parsed) ? parsed : 0);
    }
    for (const orderDoc of salesSnapshots[salesSnapshots.length - 1]?.docs ?? []) {
      const order = orderDoc.data();
      if (!['paid_pending_stock_check', 'completed', 'delivered'].includes(String(order.status ?? '').toLowerCase()) ||
          String(order.payment?.status ?? '').toLowerCase() !== 'captured' || !Array.isArray(order.items)) continue;
      const created = order.createdAt?.toDate?.()?.getTime?.();
      recordLatestItems(order.items, Number.isFinite(created) ? created : 0);
    }
    const recentSales = [...salesById.values()].sort((a, b) => {
      const dateValue = (sale: FirebaseFirestore.QueryDocumentSnapshot) => {
        const data = sale.data();
        const timestamp = data.createdAt?.toDate?.()?.getTime?.();
        if (Number.isFinite(timestamp)) return timestamp;
        const parsed = Date.parse(String(data.saleDate ?? ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return dateValue(b) - dateValue(a);
    }).slice(0, 100);
    const recentlyPurchasedProductIds = [...latestPurchasePriceByProduct.entries()]
      .sort((left, right) => right[1].timestamp - left[1].timestamp)
      .map(([productId]) => productId);
    const products = productsSnap.docs.map(doc => {
      const p = doc.data();
      const onlinePrice = Number(p.onlinePrice ?? 0);
      const minimumOnlinePrice = Math.max(0, Number(p.minimumOnlinePrice ?? 0) || 0);
      const previousPurchase = latestPurchasePriceByProduct.get(doc.id);
      const previousPurchasePrice = previousPurchase?.price;
      const hasPurchasePrice = Number.isFinite(previousPurchasePrice) && Number(previousPurchasePrice) > 0;
      const price = Math.max(hasPurchasePrice ? Number(previousPurchasePrice) : onlinePrice, minimumOnlinePrice);
      return {
        id: doc.id, sku: String(p.sku ?? ''), name: String(p.name ?? ''),
        category: String(p.category ?? 'Other'), description: String(p.description ?? ''),
        imageUrl: String(p.imageUrl ?? ''), isFeatured: p.isFeatured === true, unit: String(p.unit ?? 'pcs'),
        price: Number.isFinite(price) && price > 0 ? price : null,
        regularPrice: Math.max(onlinePrice, minimumOnlinePrice),
        previousPurchasePrice: hasPurchasePrice ? Number(previousPurchasePrice) : null,
        minimumOnlinePrice, retailPrice: Number(p.retailPrice ?? 0),
        isCustomerPrice: hasPurchasePrice
      };
    }).filter(p => p.price !== null).sort((a,b) => a.name.localeCompare(b.name));
    const history = recentSales.map(doc => {
      const sale = doc.data();
      return {
        id: doc.id, invoiceNo: String(sale.invoiceNo ?? ''),
        date: sale.createdAt?.toDate?.()?.toISOString?.() ?? (typeof sale.saleDate === 'string' ? sale.saleDate : sale.saleDate?.toDate?.()?.toISOString?.() ?? ''),
        total: Number(sale.total ?? 0), status: String(sale.status ?? ''),
        channel: String(sale.channel ?? sale.transactionChannel ?? 'store'),
        purchaseLocation: String(sale.channel ?? sale.transactionChannel ?? 'store') === 'exhibition'
          ? [sale.exhibitionName, sale.exhibitionVenue, sale.exhibitionCity].filter(Boolean).join(' · ')
          : '',
        items: Array.isArray(sale.items) ? sale.items.slice(0, 50).map((item: any) => {
          const quantity = Math.max(0, Number(item.quantity ?? item.qty ?? 0));
          const explicitLineTotal = Number(item.lineTotal ?? item.total ?? item.amount ?? 0);
          const rawUnitPrice = Number(item.unitPrice ?? item.price ?? 0);
          const unitPrice = Number.isFinite(rawUnitPrice) && rawUnitPrice > 0
            ? rawUnitPrice
            : quantity > 0 && explicitLineTotal > 0 ? explicitLineTotal / quantity : 0;
          const lineTotal = Number.isFinite(explicitLineTotal) && explicitLineTotal > 0
            ? explicitLineTotal
            : unitPrice * quantity;
          return {
            name: String(item.name ?? item.productName ?? 'Product'),
            quantity, unitPrice, lineTotal
          };
        }) : []
      };
    });
    return {
      customer: {
        name: String(customer.name ?? ''), mobile: normalizedMobile,
        shippingAddress: String(customer.shippingAddress ?? customer.billingAddress ?? ''),
        city: String(customer.city ?? ''), state: String(customer.state ?? ''),
        pincode: String(customer.pincode ?? ''),
        acquisitionChannel: String(customer.acquisitionChannel ?? customer.acquisitionSource ?? ''),
        acquisitionLocation: String(customer.acquisitionChannel ?? customer.acquisitionSource ?? '') === 'exhibition'
          ? [customer.acquisitionEventName, customer.acquisitionEventCity].filter(Boolean).join(' · ')
          : ''
      },
      products, history, orders: onlineOrders, recentlyPurchasedProductIds
    };
  }
);

export const submitCustomerReorder = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const items = request.data?.items;
    const address = typeof request.data?.address === 'string' ? request.data.address.trim() : '';
    if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
      throw new HttpsError('invalid-argument', 'Your cart must contain between 1 and 30 products.');
    }
    if (address.length < 8 || address.length > 500) throw new HttpsError('invalid-argument', 'Enter a complete delivery address.');
    const db = getFirestore();
    const customerSnap = await db.collection('customers').doc(customerId).get();
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') throw new HttpsError('permission-denied', 'Customer account is inactive.');
    const customer = customerSnap.data()!;
    const normalizedItems = new Map<string, number>();
    for (const item of items) {
      if (!item || typeof item.productId !== 'string' || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) {
        throw new HttpsError('invalid-argument', 'A cart item or quantity is invalid.');
      }
      normalizedItems.set(item.productId, (normalizedItems.get(item.productId) ?? 0) + item.quantity);
    }
    if ([...normalizedItems.values()].some(q => q > 50)) throw new HttpsError('invalid-argument', 'Maximum quantity per product is 50.');
    const productRefs = [...normalizedItems.keys()].map(id => db.collection('products').doc(id));
    const productSnaps = await db.getAll(...productRefs);
    const orderItems = productSnaps.map(snap => {
      const quantity = normalizedItems.get(snap.id)!;
      const p = snap.data();
      const price = Number(p?.onlinePrice ?? 0);
      if (!snap.exists || p?.status !== 'active' || !Number.isFinite(price) || price <= 0) {
        throw new HttpsError('failed-precondition', 'One or more products are no longer available for online ordering.');
      }
      return { productId: snap.id, sku: String(p?.sku ?? ''), name: String(p?.name ?? ''), quantity, unitPrice: price, lineTotal: price * quantity };
    });
    const total = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
    if (!Number.isFinite(total) || total <= 0) throw new HttpsError('failed-precondition', 'Unable to calculate your order total.');
    const ref = db.collection('customerReorderOrders').doc();
    await ref.set({
      customerId, customerName: String(customer.name ?? ''), customerMobile: String(customer.mobile ?? ''),
      items: orderItems, total, deliveryAddress: address,
      status: 'pending_review', channel: 'customer_reorder_store',
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    return { requestId: ref.id, total, status: 'pending_review' };
  }
);


export const manageCustomerReorderQueue = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    const role = String(profile?.role ?? '');
    if (profile?.status !== 'active' || !new Set(['super_admin','owner','manager','dispatch']).has(role)) {
      throw new HttpsError('permission-denied', 'Only Super Admin, Owner, Manager or Dispatch can manage customer reorder requests.');
    }
    const action = request.data?.action;
    if (action === 'list') {
      const reorderSnap = await db.collection('customerReorderOrders').where('channel', '==', 'customer_reorder_store').limit(100).get();
      const orders = reorderSnap.docs.map(doc => {
        const o = doc.data();
        return {
          id: doc.id, customerId: String(o.customerId ?? ''), customerName: String(o.customerName ?? ''),
          customerMobile: String(o.customerMobile ?? ''),
          items: Array.isArray(o.items) ? o.items.slice(0,30).map((item: any) => ({
            productId: String(item.productId ?? ''), sku: String(item.sku ?? ''), name: String(item.name ?? ''),
            quantity: Number(item.quantity ?? 0), unitPrice: Number(item.unitPrice ?? 0), lineTotal: Number(item.lineTotal ?? 0),
            hsn: String(item.hsn ?? ''), gstRate: Number(item.gstRate ?? 0)
          })) : [],
          total: Number(o.total ?? 0), deliveryAddress: String(o.deliveryAddress ?? ''),
          status: String(o.status ?? 'pending_review'), paymentStatus: 'not_applicable',
          createdAt: o.createdAt?.toDate?.()?.toISOString?.() ?? '', staffNote: String(o.staffNote ?? ''),
          orderType: 'reorder_request'
        };
      }).sort((x,y) => y.createdAt.localeCompare(x.createdAt));
      return { orders };
    }
    if (action === 'updateStatus') {
      const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
      const status = String(request.data?.status ?? '');
      const note = typeof request.data?.staffNote === 'string' ? request.data.staffNote.trim().slice(0,500) : '';
      const allowed = new Set(['pending_review','accepted','rejected','contact_customer','ready_for_fulfilment']);
      if (!orderId || orderId.includes('/') || !allowed.has(status)) throw new HttpsError('invalid-argument', 'Choose a valid customer reorder request and status.');
      const ref = db.collection('customerReorderOrders').doc(orderId);
      const updated = await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.channel !== 'customer_reorder_store') throw new HttpsError('not-found', 'Customer reorder request not found.');
        const current = String(snap.data()?.status ?? 'pending_review');
        const transitions: Record<string,string[]> = { pending_review:['accepted','rejected','contact_customer'], contact_customer:['accepted','rejected'], accepted:['ready_for_fulfilment'] };
        if (!(transitions[current] ?? []).includes(status)) throw new HttpsError('failed-precondition', 'Cannot move a customer reorder request from ' + current.replaceAll('_',' ') + ' to ' + status.replaceAll('_',' ') + '.');
        tx.update(ref, { status, staffNote:note, reviewedAt:FieldValue.serverTimestamp(), reviewedBy:uid, updatedAt:FieldValue.serverTimestamp(), updatedBy:uid });
        tx.create(ref.collection('statusHistory').doc(), { orderId, orderType:'reorder_request', previousStatus:current, status, staffNote:note, actorUid:uid, actorRole:role, createdAt:FieldValue.serverTimestamp() });
        return { orderId, status, previousStatus:current, orderType:'reorder_request' };
      });
      return { updated:true, ...updated };
    }
    throw new HttpsError('invalid-argument', 'Choose a valid customer reorder queue action.');
  }
);
