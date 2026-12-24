import {createHash} from 'node:crypto';
import { FieldValue, getFirestore, Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

type IssueRequest = {
  orderId: string;
  poNo: string;
  revisionCount: number;
  updatedSeconds: number;
  updatedNanos: number;
  requestId?: string;
};

const writers = new Set(['super_admin', 'owner', 'manager', 'inventory_manager']);
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(id) && !/^__.*__$/.test(id);
const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

function parse(data: IssueRequest): IssueRequest {
  if (!data || Object.keys(data).sort().join(',') !== (data.requestId===undefined?'orderId,poNo,revisionCount,updatedNanos,updatedSeconds':'orderId,poNo,requestId,revisionCount,updatedNanos,updatedSeconds') || (data.requestId!==undefined&&(typeof data.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(data.requestId))) || !validId(data.orderId) ||
      typeof data.poNo !== 'string' || !/^PO-[0-9]{8}$/.test(data.poNo) ||
      !count(data.revisionCount) || !count(data.updatedSeconds) ||
      !count(data.updatedNanos) || data.updatedNanos >= 1e9) {
    throw new HttpsError('invalid-argument', 'Select a current draft and its exact version.');
  }
  return data;
}

function requireDraft(condition: boolean): asserts condition {
  if (!condition) throw new HttpsError('failed-precondition', 'Draft changed or requires review. Refresh before issuing.');
}

function validateDraft(po: DocumentData, input: IssueRequest) {
  requireDraft(po.status === 'draft' && po.poNo === input.poNo &&
    po.updatedAt instanceof Timestamp && po.updatedAt.seconds === input.updatedSeconds &&
    po.updatedAt.nanoseconds === input.updatedNanos &&
    (po.revisionCount ?? 0) === input.revisionCount &&
    Array.isArray(po.revisionHistory ?? []) && (po.revisionHistory ?? []).length === input.revisionCount &&
    !('linkedPurchaseInvoiceId' in po) && !('purchaseNo' in po) && !('lastReceiptAt' in po) &&
    !('cancelledAt' in po) && po.issuedAt == null && po.issuedBy == null && po.receivedQty === 0 &&
    validId(po.supplierId) && hasText(po.supplierName) && Array.isArray(po.items) &&
    po.items.length > 0 && po.items.length <= 200);
  for (const [index, revision] of (po.revisionHistory ?? []).entries()) {
    requireDraft(revision?.revisionNo === index + 1 && hasText(revision.reason) &&
      hasText(revision.revisedBy) && Array.isArray(revision.before?.items) && Array.isArray(revision.after?.items));
  }
  // Match PurchaseOrders.svelte's unrounded arithmetic, not invoice GST rounding.
  let subtotal = 0, tax = 0;
  for (const line of po.items) {
    requireDraft(validId(line?.productId) && hasText(line.productName) &&
      count(line.quantity) && line.quantity > 0 && (line.receivedQty ?? 0) === 0 &&
      Number.isFinite(line.unitCost) && line.unitCost >= 0 &&
      Number.isFinite(line.gstRate) && line.gstRate >= 0);
    subtotal += line.quantity * line.unitCost;
    tax += line.quantity * line.unitCost * line.gstRate / 100;
  }
  requireDraft(Number.isFinite(subtotal + tax) && subtotal + tax > 0 &&
    po.subtotal === subtotal && po.taxTotal === tax && po.grandTotal === subtotal + tax);
}

export const issuePurchaseOrder = onCall<IssueRequest>({
  cors: callableCors, region: 'asia-south1',
  serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
}, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS.');
  const input = parse(request.data);
  const db = getFirestore();
  const orders = db.collection('purchaseOrders');
  const order = orders.doc(input.orderId);
  // The immutable issue snapshot also reserves this reference for future calls.
  const issue = db.collection('purchaseOrderIssues').doc(input.poNo);
  const retryRef = input.requestId ? db.collection('purchaseOrderIssueRequests').doc(createHash('sha256').update(uid+':'+input.requestId.toLowerCase()).digest('hex')) : null;
  const digest=createHash('sha256').update(JSON.stringify({orderId:input.orderId,poNo:input.poNo,revisionCount:input.revisionCount,updatedSeconds:input.updatedSeconds,updatedNanos:input.updatedNanos})).digest('hex');
  return db.runTransaction(async tx => {
    const staff = (await tx.get(db.collection('users').doc(uid))).data();
    if (staff?.status !== 'active' || !writers.has(staff.role)) {
      throw new HttpsError('permission-denied', 'Your role cannot issue purchase orders.');
    }
    if(retryRef){const prior=await tx.get(retryRef);if(prior.exists){if(prior.get('uid')!==uid||prior.get('digest')!==digest)throw new HttpsError('already-exists','Issue request already used.');return {orderId:order.id,poNo:input.poNo,status:'issued',replayed:true};}}
    const po = (await tx.get(order)).data();
    if (!po) throw new HttpsError('not-found', 'Purchase order not found.');
    validateDraft(po, input);
    const [reservation, matches, number] = await Promise.all([
      tx.get(issue), tx.get(orders.where('poNo', '==', input.poNo).limit(2)), tx.get(db.collection('purchaseOrderReferences').doc(input.poNo))
    ]);
    if ((number.exists&&number.get('orderId')!==order.id) || reservation.exists || matches.size !== 1 || matches.docs[0].id !== order.id) {
      throw new HttpsError('already-exists', 'Purchase order reference already in use.');
    }
    const linked = await Promise.all(['purchaseOrderReceipts', 'purchaseInvoices',
      'purchaseOrderLineProgress', 'purchaseOrderGoodsReceiptProgress'].map(name =>
      tx.get(db.collection(name).where('purchaseOrderId', '==', order.id).limit(1))));
    requireDraft(linked.every(result => result.empty));
    const supplier = await tx.get(db.collection('suppliers').doc(po.supplierId));
    requireDraft(supplier.exists);
    const products = await tx.getAll(...Array.from(new Set<string>(po.items.map((line: DocumentData) => line.productId)),
      id => db.collection('products').doc(id)));
    requireDraft(products.every(product => product.exists && (product.get('status') ?? 'active') === 'active'));
    const stamp = FieldValue.serverTimestamp();
    tx.create(issue, { purchaseOrderId: order.id, draft: po, issuedBy: uid, issuedAt: stamp });
    tx.update(order, { status: 'issued', issuedBy: uid, issuedAt: stamp, updatedAt: stamp });
    if(retryRef)tx.create(retryRef,{uid,digest,orderId:order.id,poNo:input.poNo,createdAt:stamp});
    return { orderId: order.id, poNo: input.poNo, status: 'issued', replayed:false };
  });
});
