import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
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

async function findCustomerByMobile(db: FirebaseFirestore.Firestore, mobile: string) {
  const candidates = [mobile, `+91${mobile}`, `91${mobile}`, `0${mobile}`];
  const lookups = await Promise.all([
    db.collection('customers').where('mobileNormalized', '==', mobile).limit(3).get(),
    ...candidates.map(value => db.collection('customers').where('mobile', '==', value).limit(3).get())
  ]);
  const docs = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const result of lookups) for (const doc of result.docs) docs.set(doc.id, doc);
  if (docs.size > 1) throw new HttpsError('failed-precondition', 'More than one customer record uses this mobile number. Please contact the store.');
  const customer = [...docs.values()][0];
  if (!customer || customer.data()?.status === 'inactive') return null;
  return customer;
}

async function issueCustomerSession(customerId: string, customerName: string) {
  const auth = getAuth();
  const customerUid = `customer_${customerId}`;
  try { await auth.getUser(customerUid); }
  catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    await auth.createUser({ uid: customerUid, displayName: customerName || 'WELLWITH Customer' });
  }
  await auth.setCustomUserClaims(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
  return auth.createCustomToken(customerUid, { [CUSTOMER_CLAIM]: true, customerId });
}

export const checkCustomerStoreMobile = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const db = getFirestore();
    const customer = await findCustomerByMobile(db, mobile);
    if (!customer) return { status: 'new' as const };
    const credentialSnap = await db.collection('customerStoreCredentials').doc(customer.id).get();
    const credential = credentialSnap.data();
    if (credentialSnap.exists && credential?.enabled === true &&
        typeof credential.pinSalt === 'string' && typeof credential.pinHash === 'string') {
      return { status: 'pin' as const };
    }
    return { status: 'setup' as const };
  }
);

export const setupExistingCustomerPin = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const mobile = normalizeMobile(request.data?.mobile);
    const pin = pinValue(request.data?.pin);
    const db = getFirestore();
    const customer = await findCustomerByMobile(db, mobile);
    if (!customer) throw new HttpsError('not-found', 'No existing customer was found for this mobile number. Choose new customer registration.');
    const credentialRef = db.collection('customerStoreCredentials').doc(customer.id);
    const salt = randomBytes(16).toString('hex');
    await db.runTransaction(async tx => {
      const [latestCustomer, credentialSnap] = await Promise.all([
        tx.get(customer.ref), tx.get(credentialRef)
      ]);
      if (!latestCustomer.exists || latestCustomer.data()?.status === 'inactive') {
        throw new HttpsError('not-found', 'This customer account is not active.');
      }
      const current = credentialSnap.data();
      if (credentialSnap.exists && current?.enabled === true &&
          typeof current.pinSalt === 'string' && typeof current.pinHash === 'string') {
        throw new HttpsError('already-exists', 'A PIN is already set. Enter your existing PIN to sign in.');
      }
      tx.set(credentialRef, {
        customerId: customer.id, mobile,
        pinSalt: salt, pinHash: hashPin(pin, salt), enabled: true,
        invitationHash: null, invitationExpiresAt: null, invitationUsedAt: null,
        mustChangePin: false, failedAttempts: 0, lockedUntil: null,
        createdAt: current?.createdAt ?? FieldValue.serverTimestamp(),
        createdBy: current?.createdBy ?? 'customer_store_self_setup',
        updatedAt: FieldValue.serverTimestamp(), updatedBy: 'customer_store_self_setup'
      }, { merge: true });
    });
    const customToken = await issueCustomerSession(customer.id, String(customer.data().name ?? 'WELLWITH Customer'));
    return { customToken };
  }
);

export const registerNewCustomerStore = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const name = typeof request.data?.name === 'string' ? request.data.name.trim().slice(0,100) : '';
    const mobile = normalizeMobile(request.data?.mobile);
    const pin = pinValue(request.data?.pin);
    if (name.length < 2) throw new HttpsError('invalid-argument', 'Enter your full name.');
    const db = getFirestore();
    const mobileVariants = [mobile, `+91${mobile}`, `91${mobile}`, `0${mobile}`];
    const duplicateLookups = await Promise.all([
      db.collection('customers').where('mobileNormalized', '==', mobile).limit(2).get(),
      ...mobileVariants.map(value => db.collection('customers').where('mobile', '==', value).limit(2).get())
    ]);
    if (duplicateLookups.some(result => !result.empty)) {
      throw new HttpsError('already-exists', 'This mobile number is already registered. Enter it on the previous screen to access your existing customer account.');
    }
    const customerId = `mobile_${mobile}`;
    const customerRef = db.collection('customers').doc(customerId);
    const credentialRef = db.collection('customerStoreCredentials').doc(customerId);
    const salt = randomBytes(16).toString('hex');
    await db.runTransaction(async tx => {
      const [existingCustomer, existingCredential] = await Promise.all([tx.get(customerRef), tx.get(credentialRef)]);
      if (existingCustomer.exists || existingCredential.exists) throw new HttpsError('already-exists', 'This mobile number already has a WELLWITH account. Contact the store.');
      tx.create(customerRef, {
        name, mobile, mobileNormalized: mobile, type: 'retail', email: '', gstin: '',
        billingAddress: '', shippingAddress: '', city: '', state: '', stateCode: '', pincode: '',
        notes: 'Customer self-registration through WELLWITH Customer Store.',
        status: 'active', acquisitionChannel: 'online', acquisitionSource: 'customer_store_registration',
        lastPurchaseChannel: '', totalOrders: 0, createdAt: FieldValue.serverTimestamp(),
        createdBy: 'customer_store_registration', updatedAt: FieldValue.serverTimestamp(), updatedBy: 'customer_store_registration'
      });
      tx.create(credentialRef, {
        customerId, mobile, pinSalt: salt, pinHash: hashPin(pin, salt), enabled: true,
        mustChangePin: false, failedAttempts: 0, lockedUntil: null,
        createdAt: FieldValue.serverTimestamp(), createdBy: 'customer_store_registration',
        updatedAt: FieldValue.serverTimestamp(), updatedBy: 'customer_store_registration'
      });
    });
    const customToken = await issueCustomerSession(customerId, name);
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
    const customToken = await issueCustomerSession(customerId, String(customerSnap.data()?.name ?? 'WELLWITH Customer'));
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
    const [customerSnap, productsSnap, salesSnap] = await Promise.all([
      db.collection('customers').doc(customerId).get(),
      db.collection('products').where('status', '==', 'active').get(),
      db.collection('sales').where('customerId', '==', customerId).limit(20).get()
    ]);
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') {
      throw new HttpsError('permission-denied', 'Customer account is inactive.');
    }
    const customer = customerSnap.data()!;
    const products = productsSnap.docs.map(doc => {
      const p = doc.data();
      const price = Number(p.onlinePrice ?? 0);
      return {
        id: doc.id, sku: String(p.sku ?? ''), name: String(p.name ?? ''),
        category: String(p.category ?? 'Other'), description: String(p.description ?? ''),
        imageUrl: String(p.imageUrl ?? ''), unit: String(p.unit ?? 'pcs'),
        price: Number.isFinite(price) && price > 0 ? price : null
      };
    }).filter(p => p.price !== null).sort((a,b) => a.name.localeCompare(b.name));
    const history = salesSnap.docs.map(doc => {
      const sale = doc.data();
      return {
        id: doc.id, invoiceNo: String(sale.invoiceNo ?? ''),
        date: sale.saleDate?.toDate?.()?.toISOString?.() ?? '',
        total: Number(sale.total ?? 0), status: String(sale.status ?? ''),
        items: Array.isArray(sale.items) ? sale.items.slice(0, 30).map((item: any) => ({
          name: String(item.name ?? item.productName ?? ''),
          quantity: Number(item.quantity ?? item.qty ?? 0)
        })) : []
      };
    });
    return {
      customer: {
        name: String(customer.name ?? ''), mobile: String(customer.mobile ?? ''),
        shippingAddress: String(customer.shippingAddress ?? customer.billingAddress ?? ''),
        city: String(customer.city ?? ''), state: String(customer.state ?? ''),
        pincode: String(customer.pincode ?? '')
      },
      products, history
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
    if (profile?.status !== 'active' || !new Set(['super_admin','owner','manager']).has(role)) {
      throw new HttpsError('permission-denied', 'Only Super Admin, Owner or Manager can manage customer reorder requests.');
    }
    const action = request.data?.action;
    if (action === 'list') {
      const snap = await db.collection('customerReorderOrders')
        .where('channel', '==', 'customer_reorder_store')
        .limit(100).get();
      const orders = snap.docs.map(doc => {
        const o = doc.data();
        return {
          id: doc.id, customerId: String(o.customerId ?? ''),
          customerName: String(o.customerName ?? ''), customerMobile: String(o.customerMobile ?? ''),
          items: Array.isArray(o.items) ? o.items.slice(0,30).map((item: any) => ({
            productId: String(item.productId ?? ''), sku: String(item.sku ?? ''),
            name: String(item.name ?? ''), quantity: Number(item.quantity ?? 0),
            unitPrice: Number(item.unitPrice ?? 0), lineTotal: Number(item.lineTotal ?? 0)
          })) : [],
          total: Number(o.total ?? 0), deliveryAddress: String(o.deliveryAddress ?? ''),
          status: String(o.status ?? 'pending_review'),
          createdAt: o.createdAt?.toDate?.()?.toISOString?.() ?? '',
          staffNote: String(o.staffNote ?? '')
        };
      }).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
      return { orders };
    }
    if (action === 'updateStatus') {
      const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
      const status = request.data?.status;
      const note = typeof request.data?.staffNote === 'string' ? request.data.staffNote.trim().slice(0,500) : '';
      const allowed = new Set(['pending_review','accepted','rejected','contact_customer','ready_for_fulfilment']);
      if (!orderId || orderId.includes('/') || !allowed.has(status)) {
        throw new HttpsError('invalid-argument', 'Choose a valid request and status.');
      }
      const ref = db.collection('customerReorderOrders').doc(orderId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.channel !== 'customer_reorder_store') {
        throw new HttpsError('not-found', 'Customer reorder request not found.');
      }
      await ref.update({
        status, staffNote: note,
        reviewedAt: FieldValue.serverTimestamp(), reviewedBy: uid,
        updatedAt: FieldValue.serverTimestamp(), updatedBy: uid
      });
      return { updated: true, orderId, status };
    }
    throw new HttpsError('invalid-argument', 'Choose a valid reorder queue action.');
  }
);
