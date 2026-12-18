import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const CUSTOMER_CLAIM = 'wellwithCustomer';
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager']);
const STATUSES = new Set(['open', 'in_progress', 'waiting_customer', 'resolved', 'closed']);
const CATEGORIES = new Set(['Order & delivery', 'Payment & refund', 'Product enquiry', 'Account & login', 'Other']);

async function requireCustomer(request: any): Promise<string> {
  const claims = request.auth?.token as Record<string, unknown> | undefined;
  if (!request.auth?.uid || claims?.[CUSTOMER_CLAIM] !== true || typeof claims.customerId !== 'string') {
    throw new HttpsError('permission-denied', 'A customer store session is required.');
  }
  // Match the established customer-store authorization path exactly. The login
  // flow already validates the customer record; ticket access is gated by the
  // enabled credential and completed PIN setup.
  const credential = await getFirestore().collection('customerStoreCredentials').doc(claims.customerId).get();
  if (!credential.exists || credential.data()?.enabled !== true) {
    throw new HttpsError('permission-denied', 'Customer store access is disabled.');
  }
  if (credential.data()?.mustChangePin === true) {
    throw new HttpsError('failed-precondition', 'Change your temporary PIN before continuing.');
  }
  return claims.customerId;
}

async function requireSupportStaff(request: any): Promise<{uid:string;name:string}> {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
  const profile = (await getFirestore().collection('users').doc(uid).get()).data();
  if (profile?.status !== 'active' || !STAFF_ROLES.has(String(profile.role ?? ''))) {
    throw new HttpsError('permission-denied', 'Only authorised support staff can manage customer tickets.');
  }
  return { uid, name: String(profile.displayName ?? profile.name ?? 'WELLWITH Support') };
}

function cleanText(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `Enter ${label}.`);
  const text = value.trim();
  if (text.length < min || text.length > max) throw new HttpsError('invalid-argument', `${label} must be between ${min} and ${max} characters.`);
  return text;
}

function ticketView(id: string, data: FirebaseFirestore.DocumentData) {
  return {
    id, ticketNumber: String(data.ticketNumber ?? id), customerId: String(data.customerId ?? ''),
    customerName: String(data.customerName ?? ''), customerMobile: (() => { const digits = String(data.customerMobile ?? '').replace(/\\D/g, ''); return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits; })(),
    category: String(data.category ?? 'Other'), subject: String(data.subject ?? ''),
    status: String(data.status ?? 'open'), createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? '',
    updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? ''
  };
}

async function ticketMessages(ticketId: string) {
  const snap = await getFirestore().collection('customerSupportTickets').doc(ticketId)
    .collection('messages').orderBy('createdAt', 'asc').limit(100).get();
  return snap.docs.map(doc => {
    const data = doc.data();
    return { id: doc.id, authorType: String(data.authorType ?? ''), authorName: String(data.authorName ?? ''),
      message: String(data.message ?? ''), createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? '' };
  });
}

export const createCustomerSupportTicket = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const category = cleanText(request.data?.category, 'a ticket category', 2, 40);
    if (!CATEGORIES.has(category)) throw new HttpsError('invalid-argument', 'Choose a valid ticket category.');
    const subject = cleanText(request.data?.subject, 'a short subject', 4, 100);
    const message = cleanText(request.data?.message, 'a message', 10, 2000);
    const db = getFirestore();
    const customer = (await db.collection('customers').doc(customerId).get()).data()!;
    const counterRef = db.collection('customerSupportCounters').doc('tickets');
    const ticketRef = db.collection('customerSupportTickets').doc();
    let sequence = 0;
    await db.runTransaction(async tx => {
      const counter = await tx.get(counterRef);
      sequence = Number(counter.data()?.lastNumber ?? 0) + 1;
      tx.set(counterRef, { lastNumber: sequence, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const ticketNumber = `WW-${new Date().getFullYear()}-${String(sequence).padStart(5, '0')}`;
      tx.create(ticketRef, {
        ticketNumber, customerId, customerName: String(customer.name ?? 'WELLWITH Customer'),
        customerMobile: String(customer.mobileNormalized ?? customer.mobile ?? ''),
        category, subject, status: 'open', createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(), lastMessageAt: FieldValue.serverTimestamp(),
        lastMessageBy: 'customer', messageCount: 1
      });
      tx.create(ticketRef.collection('messages').doc(), {
        authorType: 'customer', authorId: String(request.auth?.uid ?? ''),
        authorName: String(customer.name ?? 'Customer'), message,
        createdAt: FieldValue.serverTimestamp()
      });
    });
    return { ticket: ticketView(ticketRef.id, (await ticketRef.get()).data()!) };
  }
);

export const getCustomerSupportTickets = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    let stage = 'customer-auth';
    let customerId = '';
    try {
      customerId = await requireCustomer(request);
      stage = 'ticket-query';
      const snap = await getFirestore().collection('customerSupportTickets')
        .where('customerId', '==', customerId).limit(100).get();
      const tickets = snap.docs.map(doc => ticketView(doc.id, doc.data()))
        .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
      stage = 'ticket-messages';
      const withMessages = await Promise.all(tickets.map(async ticket => ({
        ...ticket, messages: await ticketMessages(ticket.id)
      })));
      return { tickets: withMessages };
    } catch (error) {
      logger.error('Customer support ticket list failed', {
        stage, uid: request.auth?.uid ?? null,
        customerId: customerId || null,
        error: error instanceof Error ? error.message : String(error),
        code: (error as {code?: string})?.code ?? null
      });
      if (error instanceof HttpsError) throw error;
      throw new HttpsError('internal', 'Unable to load support tickets. Please refresh and try again.');
    }
  }
);

export const replyCustomerSupportTicket = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const customerId = await requireCustomer(request);
    const ticketId = cleanText(request.data?.ticketId, 'a ticket', 1, 120);
    if (ticketId.includes('/')) throw new HttpsError('invalid-argument', 'Invalid ticket.');
    const message = cleanText(request.data?.message, 'a reply', 1, 2000);
    const db = getFirestore();
    const ref = db.collection('customerSupportTickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.customerId !== customerId) throw new HttpsError('not-found', 'Ticket not found.');
    if (['resolved','closed'].includes(String(snap.data()?.status))) throw new HttpsError('failed-precondition', 'This ticket is closed. Raise a new ticket if you need more help.');
    const customer = (await db.collection('customers').doc(customerId).get()).data();
    const batch = db.batch();
    batch.create(ref.collection('messages').doc(), {
      authorType: 'customer', authorId: String(request.auth?.uid ?? ''),
      authorName: String(customer?.name ?? 'Customer'), message, createdAt: FieldValue.serverTimestamp()
    });
    batch.update(ref, { status: 'open', updatedAt: FieldValue.serverTimestamp(),
      lastMessageAt: FieldValue.serverTimestamp(), lastMessageBy: 'customer',
      messageCount: FieldValue.increment(1) });
    await batch.commit();
    return { sent: true };
  }
);

export const manageCustomerSupportTickets = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const staff = await requireSupportStaff(request);
    const db = getFirestore();
    const action = request.data?.action;
    if (action === 'list') {
      const snap = await db.collection('customerSupportTickets').limit(300).get();
      const tickets = snap.docs.map(doc => ticketView(doc.id, doc.data()))
        .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
      return { tickets };
    }
    const ticketId = cleanText(request.data?.ticketId, 'a ticket', 1, 120);
    if (ticketId.includes('/')) throw new HttpsError('invalid-argument', 'Invalid ticket.');
    const ref = db.collection('customerSupportTickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Ticket not found.');
    if (action === 'reply') {
      const message = cleanText(request.data?.message, 'a reply', 1, 2000);
      const batch = db.batch();
      batch.create(ref.collection('messages').doc(), {
        authorType: 'staff', authorId: staff.uid, authorName: staff.name,
        message, createdAt: FieldValue.serverTimestamp()
      });
      batch.update(ref, { status: 'waiting_customer', updatedAt: FieldValue.serverTimestamp(),
        lastMessageAt: FieldValue.serverTimestamp(), lastMessageBy: 'staff',
        messageCount: FieldValue.increment(1), lastRespondedBy: staff.uid });
      await batch.commit();
      return { sent: true };
    }
    if (action === 'status') {
      const status = request.data?.status;
      if (typeof status !== 'string' || !STATUSES.has(status)) throw new HttpsError('invalid-argument', 'Choose a valid ticket status.');
      await ref.update({ status, updatedAt: FieldValue.serverTimestamp(), statusUpdatedBy: staff.uid });
      return { updated: true };
    }
    if (action === 'messages') return { ticket: ticketView(snap.id, snap.data()!), messages: await ticketMessages(ticketId) };
    throw new HttpsError('invalid-argument', 'Choose a valid ticket action.');
  }
);
