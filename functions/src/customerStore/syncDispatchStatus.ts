import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import {preserveLaterOrderStatus} from './orderStatusRegressionGuard.js';

const REGION = 'asia-south1';

const CUSTOMER_STATUS: Record<string, string> = {
  pending: 'accepted',
  packed: 'packed',
  dispatched: 'dispatched',
  in_transit: 'in_transit',
  delivered: 'delivered',
  returned: 'returned',
  cancelled: 'cancelled'
};

/**
 * Mirrors dispatch progress into the originating customer-store order.
 * Dispatch documents are keyed by the online sale ID; the sale links back to
 * the original customerStoreOrders document. No client write access is added.
 */
export const syncCustomerOrderDispatchStatus = onDocumentWritten(
  { document: 'dispatchOrders/{saleId}', region: REGION },
  async event => {
    const after = event.data?.after;
    if (!after?.exists) return;
    const eventDispatch = after.data();
    if (!eventDispatch) return;
    const saleId = String(eventDispatch.saleId ?? event.params.saleId ?? '');
    if (!saleId) return;

    const db = getFirestore();
    const saleSnap = await db.collection('sales').doc(saleId).get();
    if (!saleSnap.exists || saleSnap.data()?.source !== 'customer_store_order') return;
    const orderId = String(saleSnap.data()?.sourceOrderId ?? eventDispatch.sourceOrderId ?? '');
    if (!orderId) return;

    const orderRef = db.collection('customerStoreOrders').doc(orderId);
    const dispatchRef = db.collection('dispatchOrders').doc(saleId);
    await db.runTransaction(async tx => {
      // Re-read the latest dispatch document so delayed/retried trigger events
      // cannot roll the customer-facing status back to an older state.
      const [latestDispatchSnap, orderSnap] = await Promise.all([
        tx.get(dispatchRef),
        tx.get(orderRef)
      ]);
      if (!latestDispatchSnap.exists || !orderSnap.exists) return;
      const latestDispatch = latestDispatchSnap.data()!;
      const status = CUSTOMER_STATUS[String(latestDispatch.status ?? '')];
      if (!status) return;
      const current = orderSnap.data()!;
      // A pending dispatch record is not evidence that a later order returned to Accepted.
      const keepStatus=preserveLaterOrderStatus(String(current.status),String(latestDispatch.status));
      const mirroredStatus=keepStatus?String(current.status):status;
      const patch: Record<string, unknown> = {
        dispatchStatus: String(latestDispatch.status),
        fulfilmentStatus: keepStatus?String(current.fulfilmentStatus??current.status):status,
        courier: String(latestDispatch.courier ?? ''),
        trackingNumber: String(latestDispatch.trackingNumber ?? ''),
        dispatchUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };
      if (current.status !== mirroredStatus) {patch.status = mirroredStatus;if(mirroredStatus==='delivered')patch.crmDeliveryRevisionAt=FieldValue.serverTimestamp();else if(['returned','cancelled','rejected','rto'].includes(mirroredStatus))patch.crmDeliveryRevisionAt=null;}
      const same = current.status === mirroredStatus &&
        current.dispatchStatus === patch.dispatchStatus &&
        current.courier === patch.courier &&
        current.trackingNumber === patch.trackingNumber;
      if (!same) tx.update(orderRef, patch);
    });
  }
);
