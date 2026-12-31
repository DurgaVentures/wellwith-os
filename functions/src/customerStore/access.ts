import { randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {mergePreviousRetailPrices} from './previousPurchasePricing.js';
import {activeOffer,indiaOfferDate,repeatPurchaseUnitPrice,toPaise} from './quantityPricing.js';
import {manageNewYearOffer,newYearOfferSummary} from './newYearStoreOffer.js';
import {manageQuantityOffers,normalizedQuantityOffers,QUANTITY_CONFIG} from './quantityOfferAdmin.js';
import {historicalReorderProductId} from './historyReorder.js';
import {readEnrollmentFence,revokeEnrollmentFence} from '../whatsapp/orderEnrollmentFence.js';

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
    const pin = action === 'disable' ? '' : temporaryPin(), salt = randomBytes(16).toString('hex');
    const pinHash = action === 'disable' ? '' : hashPin(pin,salt);
    return db.runTransaction(async tx=>{
      const [actor,customerSnap,credentialSnap,fence]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(customerRef),tx.get(credentialRef),readEnrollmentFence(db,tx,customerId)]);
      if(actor.data()?.status!=='active'||!STAFF_ROLES.has(String(actor.data()?.role??'')))throw new HttpsError('permission-denied','Your role cannot manage customer store access.');
      if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') throw new HttpsError('not-found', 'An active customer record is required.');
      const customer=customerSnap.data()!,mobile=normalizeMobile(String(customer.mobileNormalized??customer.mobile??'')),now=FieldValue.serverTimestamp();
      if(action==='disable'){
        if(credentialSnap.exists)tx.set(credentialRef,{enabled:false,updatedAt:now,updatedBy:uid},{merge:true});
        revokeEnrollmentFence(tx,fence,'disable',uid);
        return {action:'disabled'};
      }
      if(action==='issuePin'&&credentialSnap.exists&&credentialSnap.data()?.enabled===true)throw new HttpsError('already-exists','Customer store access already exists. Use Reset PIN instead.');
      tx.set(credentialRef,{customerId,mobile,pinSalt:salt,pinHash,enabled:true,mustChangePin:true,failedAttempts:0,lockedUntil:null,createdAt:credentialSnap.exists?credentialSnap.data()?.createdAt??now:now,createdBy:credentialSnap.exists?credentialSnap.data()?.createdBy??uid:uid,updatedAt:now,updatedBy:uid});
      revokeEnrollmentFence(tx,fence,action==='issuePin'?'issue_pin':'reset_pin',uid);
      return {action:action==='issuePin'?'issued':'reset',temporaryPin:pin};
    });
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
      const [latest,actor,latestCustomer,latestMatches,fence]=await Promise.all([tx.get(credentialRef),tx.get(db.doc('users/'+uid)),tx.get(customerRef),tx.get(db.collection('customerStoreCredentials').where('mobile','==',mobile).limit(2)),readEnrollmentFence(db,tx,customerId)]);
      if(actor.data()?.status!=='active'||!STAFF_ROLES.has(String(actor.data()?.role??'')))throw new HttpsError('permission-denied','Your role cannot update customer store mobile numbers.');
      if (!latest.exists || latest.data()?.enabled !== true || !latestCustomer.exists || latestCustomer.data()?.status==='inactive' || normalizeMobile(String(latest.data()?.mobile??''))!==oldMobile) throw new HttpsError('failed-precondition', 'Customer store access changed. Refresh and retry.');
      if(latestMatches.docs.some(d=>d.id!==customerId))throw new HttpsError('already-exists','This mobile number is already assigned to another customer store account.');
      tx.update(credentialRef, { mobile, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid, mobileUpdatedAt: FieldValue.serverTimestamp(), mobileUpdatedBy: uid });
      if(oldMobile!==mobile)revokeEnrollmentFence(tx,fence,'mobile_change',uid);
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
    const cursorToken = typeof request.data?.cursor === 'string' ? request.data.cursor.trim() : '';
    let query = db.collection('customerStoreCredentials')
      .where('enabled', '==', true)
      .orderBy('createdAt', 'desc')
      .orderBy(FieldPath.documentId(), 'desc')
      .limit(pageSize);
    if (cursorToken) {
      let cursor: { createdAt?: number; id?: string };
      try {
        cursor = JSON.parse(Buffer.from(cursorToken, 'base64url').toString('utf8'));
      } catch {
        throw new HttpsError('invalid-argument', 'The member-list cursor is invalid. Refresh the list and try again.');
      }
      if (!Number.isFinite(cursor.createdAt) || typeof cursor.id !== 'string' || !cursor.id) {
        throw new HttpsError('invalid-argument', 'The member-list cursor is invalid. Refresh the list and try again.');
      }
      query = query.startAfter(new Date(cursor.createdAt!), cursor.id) as typeof query;
    }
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
    const lastCredential = credentials.docs[credentials.docs.length - 1];
    const lastCreatedAt = lastCredential?.data().createdAt?.toDate?.()?.getTime?.();
    const nextCursor = credentials.docs.length === pageSize && Number.isFinite(lastCreatedAt)
      ? Buffer.from(JSON.stringify({ createdAt: lastCreatedAt, id: lastCredential.id })).toString('base64url')
      : null;
    return { members, nextCursor, pageSize };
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
      const [current,freshCustomer,fence]=await Promise.all([tx.get(ref),tx.get(db.doc('customers/'+customer.id)),readEnrollmentFence(db,tx,customer.id)]);
      if(!freshCustomer.exists||freshCustomer.data()?.status==='inactive'||(fence&&normalizeMobile(String(freshCustomer.data()?.mobileNormalized??freshCustomer.data()?.mobile??''))!==mobile))throw new HttpsError('failed-precondition','Customer contact changed. Refresh and retry.');
      if (current.exists && current.data()?.enabled === true && typeof current.data()?.pinHash === 'string') {
        throw new HttpsError('already-exists', 'A PIN is already set. Please sign in with your PIN.');
      }
      tx.set(ref, {
        customerId: customer.id, mobile, pinSalt: salt, pinHash: hashPin(pin, salt),
        enabled: true, mustChangePin: false, failedAttempts: 0, lockedUntil: null,
        createdAt: current.exists ? current.data()?.createdAt ?? FieldValue.serverTimestamp() : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(), onboarding: 'customer_self_service'
      });
      revokeEnrollmentFence(tx,fence,'recreate_pin','customer_'+customer.id);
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
      const [customerSnap, credentialSnap, priorFence] = await Promise.all([tx.get(customerRef), tx.get(credentialRef),readEnrollmentFence(db,tx,customerId)]);
      if (customerSnap.exists || credentialSnap.exists || priorFence) throw new HttpsError('already-exists', 'This mobile number already has a WELLWITH customer account. Please sign in.');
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
    const newHash=hashPin(nextPin,salt),customerId=claims.customerId;
    await db.runTransaction(async tx=>{
      const [latest,fence]=await Promise.all([tx.get(ref),readEnrollmentFence(db,tx,customerId)]);
      const current=latest.data();
      if(!current||current.enabled!==true||current.mobile!==credential.mobile||current.pinSalt!==credential.pinSalt||current.pinHash!==credential.pinHash||!matchesPin(currentPin,String(current.pinSalt),String(current.pinHash)))throw new HttpsError('failed-precondition','Customer store access changed. Sign in again.');
      tx.update(ref,{pinSalt:salt,pinHash:newHash,mustChangePin:false,failedAttempts:0,lockedUntil:null,updatedAt:FieldValue.serverTimestamp()});
      revokeEnrollmentFence(tx,fence,'pin_change',uid);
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
    const quantityConfigPromise=db.doc(QUANTITY_CONFIG).get();
    const [productsSnap, ...salesAndOrderSnapshots] = await Promise.all([
      db.collection('products').where('status', '==', 'active').get(),
      ...salesQueries,
      db.collection('customerStoreOrders').where('customerId', '==', customerId).limit(100).get()
    ]);
    // Keep POS invoices and online checkout orders as separate sources. Mixing the
    // order snapshot into salesSnapshots causes online orders to be rendered twice
    // (once as an online order and again as a historical sales invoice).
    const salesSnapshots = salesAndOrderSnapshots.slice(0, salesQueries.length);
    const customerStoreOrdersSnap = salesAndOrderSnapshots[salesQueries.length];
    const quantityOffers=new Map(normalizedQuantityOffers((await quantityConfigPromise).data()?.offers).map(o=>[o.productId,o]));
    const offerDate=indiaOfferDate();
    const onlineOrders = customerStoreOrdersSnap.docs.slice(0, 50).map(doc => {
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
    const recordLatestItems = (items: any[], timestamp: number, trustedOnline=false) => {
      for (const item of items) {
        const productId = String(item.productId ?? item.id ?? '');
        const unitPrice = repeatPurchaseUnitPrice(item,trustedOnline);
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
      recordLatestItems(sale.items, Number.isFinite(created) ? created : Number.isFinite(parsed) ? parsed : 0,channel==='online'&&sale.source==='customer_store_order'&&typeof sale.sourceOrderId==='string');
    }
    for (const orderDoc of customerStoreOrdersSnap.docs) {
      const order = orderDoc.data();
      if (!['paid_pending_stock_check', 'completed', 'delivered'].includes(String(order.status ?? '').toLowerCase()) ||
          String(order.payment?.status ?? '').toLowerCase() !== 'captured' || !Array.isArray(order.items)) continue;
      const created = order.createdAt?.toDate?.()?.getTime?.();
      recordLatestItems(order.items, Number.isFinite(created) ? created : 0,true);
    }
    const historicalPrices = await db.collection('previousPurchases').where('customerId','==',customerId).limit(1001).get();
    if(!salesAndOrderSnapshots.some(s=>s.size>=100))mergePreviousRetailPrices(historicalPrices,productsSnap.docs,latestPurchasePriceByProduct);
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
        minimumOnlinePrice, retailPrice: Number(p.retailPrice ?? 0), mrp: typeof p.mrp==='number'&&Number.isFinite(p.mrp)&&p.mrp>0?p.mrp:null,
        quantityOffer: activeOffer(quantityOffers.get(doc.id),offerDate,toPaise(minimumOnlinePrice)),
        isCustomerPrice: hasPurchasePrice,
        healthConcernTags: Array.isArray(p.healthConcernTags) ? p.healthConcernTags.map((tag: unknown) => String(tag)).filter(Boolean) : []
      };
    }).filter(p => p.price !== null).sort((a,b) => a.name.localeCompare(b.name));
    const currentlySellableIds=new Set(products.map(product=>product.id));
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
          const reorderProductId=historicalReorderProductId(sale,item,currentlySellableIds);
          return {
            name: String(item.name ?? item.productName ?? 'Product'),
            quantity, unitPrice, lineTotal,
            ...(reorderProductId?{reorderProductId}:{})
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
      products, history, orders: onlineOrders, recentlyPurchasedProductIds, newYearOffer:await newYearOfferSummary(db,customerId)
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
      const collection = db.collection('customerReorderOrders');
      const rawCursor = request.data?.cursor;
      let query = collection.where('channel', '==', 'customer_reorder_store').orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc').limit(101);
      if (rawCursor !== undefined && rawCursor !== null) {
        if (typeof rawCursor !== 'string' || !rawCursor || rawCursor.length > 150 || rawCursor.includes('/')) throw new HttpsError('invalid-argument', 'Invalid reorder queue cursor.');
        const start = await collection.doc(rawCursor).get();
        if (!start.exists || start.data()?.channel !== 'customer_reorder_store' || !start.data()?.createdAt?.toDate) throw new HttpsError('failed-precondition', 'Refresh the reorder queue before loading more.');
        query = query.startAfter(start);
      }
      const reorderSnap = await query.get();
      const orders = reorderSnap.docs.slice(0,100).map(doc => {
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
          orderType: 'reorder_request',
          source: o.source === 'whatsapp_staff' ? 'whatsapp_staff' : 'customer_store',
          ...(o.source === 'whatsapp_staff' ? {
            deliveryName: String(o.deliveryName ?? ''),
            paymentPreference: ['prepaid','cod'].includes(String(o.paymentPreference)) ? String(o.paymentPreference) : 'review_required'
          } : {})
        };
      });
      return { orders, nextCursor: reorderSnap.docs.length > 100 ? reorderSnap.docs[99].id : null };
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


export const manageSalesRecommendations = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    const role = String(profile?.role ?? '');
    if (profile?.status !== 'active' || !new Set(['super_admin', 'owner']).has(role)) {
      throw new HttpsError('permission-denied', 'Only Super Admin and Owner can manage sales recommendations.');
    }

    const action = String(request.data?.action ?? '');
    if(action==='newYearReview'||action==='newYearSave')return manageNewYearOffer(db,uid,request.data);
    if(action==='quantityList'||action==='quantitySave')return manageQuantityOffers(db,uid,request.data);
    if (action === 'list') {
      const snapshot = await db.collection('salesRecommendations').limit(100).get();
      const campaigns = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          name: String(data.name ?? ''),
          type: String(data.type ?? 'cross_sell'),
          rules: Array.isArray(data.rules) ? data.rules.map((rule: any) => ({
            triggerProductId: String(rule.triggerProductId ?? ''),
            recommendedProductId: String(rule.recommendedProductId ?? '')
          })) : [],
          headline: String(data.headline ?? ''),
          message: String(data.message ?? ''),
          ctaLabel: String(data.ctaLabel ?? 'Add to cart'),
          active: data.active === true,
          startsAt: String(data.startsAt ?? ''),
          endsAt: String(data.endsAt ?? ''),
          priority: Number(data.priority ?? 0),
          impressions: Number(data.impressions ?? 0),
          accepted: Number(data.accepted ?? 0),
          dismissed: Number(data.dismissed ?? 0),
          updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? ''
        };
      }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return { campaigns };
    }

    const campaignId = typeof request.data?.campaignId === 'string' ? request.data.campaignId.trim() : '';
    if (action === 'delete') {
      if (!campaignId || campaignId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid recommendation campaign.');
      await db.collection('salesRecommendations').doc(campaignId).delete();
      return { deleted: true, campaignId };
    }
    if (action !== 'save') throw new HttpsError('invalid-argument', 'Choose a valid recommendation action.');

    const name = typeof request.data?.name === 'string' ? request.data.name.trim() : '';
    const type = String(request.data?.type ?? '');
    const headline = typeof request.data?.headline === 'string' ? request.data.headline.trim() : '';
    const message = typeof request.data?.message === 'string' ? request.data.message.trim() : '';
    const ctaLabel = typeof request.data?.ctaLabel === 'string' ? request.data.ctaLabel.trim() : 'Add to cart';
    const startsAt = typeof request.data?.startsAt === 'string' ? request.data.startsAt.trim() : '';
    const endsAt = typeof request.data?.endsAt === 'string' ? request.data.endsAt.trim() : '';
    const active = request.data?.active === true;
    const priority = Number(request.data?.priority ?? 0);
    const rawRules = request.data?.rules;
    if (name.length < 3 || name.length > 80) throw new HttpsError('invalid-argument', 'Campaign name must contain 3–80 characters.');
    if (!['cross_sell', 'up_sell'].includes(type)) throw new HttpsError('invalid-argument', 'Choose Cross-sell or Up-sell.');
    if (headline.length < 3 || headline.length > 90 || message.length > 180 || ctaLabel.length < 2 || ctaLabel.length > 28) {
      throw new HttpsError('invalid-argument', 'Check the recommendation headline, message and button label lengths.');
    }
    if (!Array.isArray(rawRules) || rawRules.length < 1 || rawRules.length > 20) {
      throw new HttpsError('invalid-argument', 'Add between 1 and 20 product recommendation rules.');
    }
    if (!Number.isInteger(priority) || priority < 0 || priority > 1000) {
      throw new HttpsError('invalid-argument', 'Priority must be a whole number from 0 to 1000.');
    }
    const rules = rawRules.map((rule: any) => ({
      triggerProductId: typeof rule?.triggerProductId === 'string' ? rule.triggerProductId.trim() : '',
      recommendedProductId: typeof rule?.recommendedProductId === 'string' ? rule.recommendedProductId.trim() : ''
    }));
    if (rules.some((rule: any) => !rule.triggerProductId || !rule.recommendedProductId ||
      rule.triggerProductId.includes('/') || rule.recommendedProductId.includes('/') ||
      rule.triggerProductId === rule.recommendedProductId)) {
      throw new HttpsError('invalid-argument', 'Each rule must use two different valid Product Master records.');
    }
    const uniqueRules = new Set(rules.map((rule: any) => rule.triggerProductId + '|' + rule.recommendedProductId));
    if (uniqueRules.size !== rules.length) throw new HttpsError('invalid-argument', 'Duplicate recommendation rules are not allowed.');
    if (startsAt && !/^\d{4}-\d{2}-\d{2}$/.test(startsAt)) throw new HttpsError('invalid-argument', 'Start date is invalid.');
    if (endsAt && !/^\d{4}-\d{2}-\d{2}$/.test(endsAt)) throw new HttpsError('invalid-argument', 'End date is invalid.');
    if (startsAt && endsAt && startsAt > endsAt) throw new HttpsError('invalid-argument', 'End date cannot be before the start date.');

    const productIds = [...new Set(rules.flatMap((rule: any) => [rule.triggerProductId, rule.recommendedProductId]))];
    const productSnapshots = await db.getAll(...productIds.map(id => db.collection('products').doc(id)));
    if (productSnapshots.some(snapshot => !snapshot.exists || snapshot.data()?.status !== 'active')) {
      throw new HttpsError('failed-precondition', 'Every trigger and recommended product must be an active Product Master record.');
    }
    if (type === 'cross_sell') {
      for (const product of productSnapshots) {
        const minimumPrice = Number(product.data()?.minimumOnlinePrice ?? 0);
        if (!Number.isFinite(minimumPrice) || minimumPrice <= 0) {
          throw new HttpsError('failed-precondition', String(product.data()?.name ?? 'A combo product') + ' must have a positive minimum selling price in Product Master before it can be used in a combo.');
        }
      }
    }
    if (type === 'up_sell') {
      const productData = new Map(productSnapshots.map(snapshot => [snapshot.id, snapshot.data() ?? {}]));
      for (const rule of rules) {
        const triggerPrice = Number(productData.get(rule.triggerProductId)?.onlinePrice ?? 0);
        const recommendedPrice = Number(productData.get(rule.recommendedProductId)?.onlinePrice ?? 0);
        if (!Number.isFinite(triggerPrice) || !Number.isFinite(recommendedPrice) || recommendedPrice <= triggerPrice) {
          throw new HttpsError('failed-precondition', 'An up-sell recommendation must point to a product with a higher Product Master online price.');
        }
      }
    }

    const ref = campaignId
      ? db.collection('salesRecommendations').doc(campaignId)
      : db.collection('salesRecommendations').doc();
    const existing = campaignId ? await ref.get() : null;
    if (campaignId && !existing?.exists) throw new HttpsError('not-found', 'Recommendation campaign not found.');
    const payload = {
      name, type, rules, headline, message, ctaLabel, active, startsAt, endsAt, priority,
      createdAt: existing?.data()?.createdAt ?? FieldValue.serverTimestamp(),
      createdBy: existing?.data()?.createdBy ?? uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: uid
    };
    await ref.set(payload, { merge: true });
    return { saved: true, campaignId: ref.id };
  }
);

export const getCustomerStoreRecommendation = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const triggerProductId = typeof request.data?.triggerProductId === 'string' ? request.data.triggerProductId.trim() : '';
    if (!triggerProductId || triggerProductId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid trigger product.');
    const cartIds = Array.isArray(request.data?.cartProductIds)
      ? request.data.cartProductIds.filter((id: unknown) => typeof id === 'string' && id.length > 0 && !id.includes('/')).slice(0, 30) as string[]
      : [];
    const db = getFirestore();
    const snapshot = await db.collection('salesRecommendations').where('active', '==', true).limit(100).get();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const allActiveCampaigns = snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
    const campaigns = allActiveCampaigns
      .filter(item => (!item.data.startsAt || String(item.data.startsAt) <= today) &&
        (!item.data.endsAt || String(item.data.endsAt) >= today))
      .sort((a, b) => Number(b.data.priority ?? 0) - Number(a.data.priority ?? 0));
    let matchedRuleCount = 0;
    let lastRejection = 'no_matching_campaign_rule';

    for (const campaign of campaigns) {
      const rules = Array.isArray(campaign.data.rules) ? campaign.data.rules : [];
      for (const rule of rules) {
        const ruleTriggerId = String(rule.triggerProductId ?? '');
        const ruleRecommendedId = String(rule.recommendedProductId ?? '');
        const isForwardMatch = ruleTriggerId === triggerProductId;
        const isReverseCrossSellMatch = campaign.data.type === 'cross_sell' && ruleRecommendedId === triggerProductId;
        if ((!isForwardMatch && !isReverseCrossSellMatch) || !ruleTriggerId || !ruleRecommendedId) continue;
        const triggerId = triggerProductId;
        const recommendedId = isForwardMatch ? ruleRecommendedId : ruleTriggerId;
        matchedRuleCount += 1;
        if (cartIds.includes(recommendedId)) {
          lastRejection = 'recommended_product_already_in_cart';
          console.info('[customer-store-recommendation] skipped', {
            reason: lastRejection, campaignId: campaign.id, triggerProductId,
            recommendedProductId: recommendedId
          });
          continue;
        }
        const [triggerProductSnap, productSnap] = await Promise.all([
          db.collection('products').doc(triggerId).get(),
          db.collection('products').doc(recommendedId).get()
        ]);
        const triggerMinimum = Number(triggerProductSnap.data()?.minimumOnlinePrice ?? 0);
        const recommendedMinimum = Number(productSnap.data()?.minimumOnlinePrice ?? 0);
        if (!triggerProductSnap.exists || triggerProductSnap.data()?.status !== 'active') {
          lastRejection = 'trigger_product_missing_or_inactive';
          console.info('[customer-store-recommendation] skipped', { reason: lastRejection, campaignId: campaign.id, triggerProductId, recommendedProductId: recommendedId });
          continue;
        }
        if (!productSnap.exists || productSnap.data()?.status !== 'active') {
          lastRejection = 'recommended_product_missing_or_inactive';
          console.info('[customer-store-recommendation] skipped', { reason: lastRejection, campaignId: campaign.id, triggerProductId, recommendedProductId: recommendedId });
          continue;
        }
        if (!Number.isFinite(triggerMinimum) || triggerMinimum <= 0 || !Number.isFinite(recommendedMinimum) || recommendedMinimum <= 0) {
          lastRejection = 'missing_positive_minimum_online_price';
          console.info('[customer-store-recommendation] skipped', { reason: lastRejection, campaignId: campaign.id, triggerProductId, recommendedProductId: recommendedId, triggerMinimum, recommendedMinimum });
          continue;
        }

        // Recommendations are merchandising prompts, not stock reservations.
        // Allow customers to add active products even when stock is zero or awaiting replenishment.
        console.info('[customer-store-recommendation] stock-independent eligibility', {
          campaignId: campaign.id, triggerProductId, recommendedProductId: recommendedId
        });

        return {
          recommendation: {
            campaignId: campaign.id,
            campaignName: String(campaign.data.name ?? ''),
            type: String(campaign.data.type ?? 'cross_sell'),
            headline: String(campaign.data.headline ?? 'Recommended for you'),
            message: String(campaign.data.message ?? ''),
            ctaLabel: String(campaign.data.ctaLabel ?? 'Add to cart'),
            triggerProductId: triggerId,
            recommendedProductId: recommendedId
          }
        };
      }
    }
    console.info('[customer-store-recommendation] no recommendation', {
      triggerProductId, activeCampaignCount: allActiveCampaigns.length,
      eligibleCampaignCount: campaigns.length, matchedRuleCount, lastRejection
    });
    return { recommendation: null };
  }
);

export const recordCustomerStoreRecommendationEvent = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const campaignId = typeof request.data?.campaignId === 'string' ? request.data.campaignId.trim() : '';
    const triggerProductId = typeof request.data?.triggerProductId === 'string' ? request.data.triggerProductId.trim() : '';
    const recommendedProductId = typeof request.data?.recommendedProductId === 'string' ? request.data.recommendedProductId.trim() : '';
    const eventType = String(request.data?.eventType ?? '');
    if (!campaignId || campaignId.includes('/') || !triggerProductId || triggerProductId.includes('/') ||
      !recommendedProductId || recommendedProductId.includes('/') ||
      !['impression', 'accepted', 'dismissed'].includes(eventType)) {
      throw new HttpsError('invalid-argument', 'Recommendation event details are invalid.');
    }
    const db = getFirestore();
    const campaignRef = db.collection('salesRecommendations').doc(campaignId);
    const campaign = await campaignRef.get();
    if (!campaign.exists) throw new HttpsError('not-found', 'Recommendation campaign no longer exists.');
    const validRule = (Array.isArray(campaign.data()?.rules) ? campaign.data()!.rules : []).some((rule: any) => {
      const ruleTriggerId = String(rule.triggerProductId ?? '');
      const ruleRecommendedId = String(rule.recommendedProductId ?? '');
      return (ruleTriggerId === triggerProductId && ruleRecommendedId === recommendedProductId) ||
        (campaign.data()?.type === 'cross_sell' && ruleRecommendedId === triggerProductId && ruleTriggerId === recommendedProductId);
    });
    if (!validRule) throw new HttpsError('permission-denied', 'This recommendation is no longer active.');
    const counter = eventType === 'impression' ? 'impressions' : eventType === 'accepted' ? 'accepted' : 'dismissed';
    const eventRef = db.collection('salesRecommendationEvents').doc();
    const batch = db.batch();
    batch.update(campaignRef, { [counter]: FieldValue.increment(1), metricsUpdatedAt: FieldValue.serverTimestamp() });
    batch.create(eventRef, {
      campaignId, customerId, triggerProductId, recommendedProductId, eventType,
      createdAt: FieldValue.serverTimestamp()
    });
    await batch.commit();
    return { recorded: true };
  }
);
