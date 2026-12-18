import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const STAFF_ROLES = new Set(['super_admin','owner','manager','dispatch','inventory_manager']);
function iso(value: any): string { return value?.toDate?.()?.toISOString?.() ?? ''; }

/** Dedicated API for prepaid customer-store orders; invoices remain in sales. */
export const manageOnlineOrders = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const db = getFirestore();
    const profile = (await db.collection('users').doc(uid).get()).data();
    const role = String(profile?.role ?? '');
    if (profile?.status !== 'active' || !STAFF_ROLES.has(role)) throw new HttpsError('permission-denied', 'Your staff role cannot manage online orders.');

    const action = String(request.data?.action ?? '');
    if (action === 'list') {
      const snapshot = await db.collection('customerStoreOrders').where('payment.status', '==', 'captured').limit(100).get();
      const orders = snapshot.docs.map(doc => {
        const o = doc.data();
        return {
          id:doc.id, customerId:String(o.customerId ?? ''), customerName:String(o.customerName ?? ''),
          customerMobile:String(o.customerMobile ?? ''),
          items:Array.isArray(o.items) ? o.items.slice(0,30).map((item:any) => ({
            productId:String(item.productId ?? ''), sku:String(item.sku ?? ''), name:String(item.name ?? ''),
            quantity:Number(item.quantity ?? 0), unitPrice:Number(item.unitPrice ?? 0), lineTotal:Number(item.lineTotal ?? 0),
            hsn:String(item.hsn ?? ''), gstRate:Number(item.gstRate ?? 0)
          })) : [],
          total:Number(o.total ?? 0), deliveryAddress:String(o.deliveryAddress ?? ''),
          deliveryName:String(o.deliveryName ?? o.customerName ?? ''), status:String(o.status ?? 'paid_pending_stock_check'),
          paymentStatus:String(o.payment?.status ?? ''), paymentMethod:String(o.payment?.method ?? ''),
          invoiceNo:String(o.invoiceNo ?? ''), saleId:String(o.saleId ?? ''), courier:String(o.courier ?? ''),
          trackingNumber:String(o.trackingNumber ?? ''), createdAt:iso(o.createdAt), staffNote:String(o.staffNote ?? ''),
          orderType:'paid_online_order'
        };
      }).sort((x,y) => y.createdAt.localeCompare(x.createdAt));
      return { orders };
    }
    if (action === 'updateStatus') {
      const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
      const status = String(request.data?.status ?? '');
      const note = typeof request.data?.staffNote === 'string' ? request.data.staffNote.trim().slice(0,500) : '';
      const transitions: Record<string,string[]> = {
        paid_pending_stock_check:['rejected','contact_customer'], contact_customer:['rejected'],
        accepted:['ready_to_pack'], ready_to_pack:['packed'], packed:['dispatched'], dispatched:['delivered']
      };
      if (!orderId || orderId.includes('/') || !Object.values(transitions).some(values => values.includes(status))) throw new HttpsError('invalid-argument', 'Choose a valid online order and next status.');
      const orderRef = db.collection('customerStoreOrders').doc(orderId);
      const dispatchRef = db.collection('dispatchOrders').doc('online_' + orderId);
      const result = await db.runTransaction(async tx => {
        const [orderSnap, dispatchSnap] = await Promise.all([tx.get(orderRef),tx.get(dispatchRef)]);
        if (!orderSnap.exists) throw new HttpsError('not-found', 'Online order not found.');
        const order = orderSnap.data()!;
        if (order.payment?.provider !== 'razorpay' || order.payment?.status !== 'captured') throw new HttpsError('failed-precondition', 'Only Razorpay-captured online orders can be updated.');
        const current = String(order.status ?? 'paid_pending_stock_check');
        if (!(transitions[current] ?? []).includes(status)) throw new HttpsError('failed-precondition', 'Cannot move an online order from ' + current.replaceAll('_',' ') + ' to ' + status.replaceAll('_',' ') + '.');
        if (['packed','dispatched','delivered'].includes(status)) {
          if (!dispatchSnap.exists || String(dispatchSnap.data()?.saleId ?? '') !== 'online_' + orderId) throw new HttpsError('failed-precondition', 'The accepted order has no matching fulfilment record. Resolve dispatch setup before advancing it.');
          tx.update(dispatchRef, { status, ...(status === 'dispatched' ? { dispatchedFromAppOrders:true } : {}), updatedAt:FieldValue.serverTimestamp(), updatedBy:uid });
        }
        tx.update(orderRef, { status, staffNote:note, reviewedAt:FieldValue.serverTimestamp(), reviewedBy:uid, updatedAt:FieldValue.serverTimestamp(), updatedBy:uid });
        tx.create(orderRef.collection('statusHistory').doc(), { orderId, orderType:'paid_online_order', previousStatus:current, status, staffNote:note, actorUid:uid, actorRole:role, createdAt:FieldValue.serverTimestamp() });
        return { orderId, status, previousStatus:current, orderType:'paid_online_order' };
      });
      return { updated:true, ...result };
    }
    throw new HttpsError('invalid-argument', 'Choose a valid online orders action.');
  }
);
