import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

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
    const dispatch = after.data();
    const saleId = String(dispatch.saleId ?? event.params.saleId ?? '');
    if (!saleId) return;

    const db = getFirestore();
    const saleSnap = await db.collection('sales').doc(saleId).get();
    if (!saleSnap.exists || saleSnap.data()?.source !== 'customer_store_order') return;
    const orderId = String(saleSnap.data()?.sourceOrderId ?? dispatch.sourceOrderId ?? '');
    if (!orderId) return;

    const status = CUSTOMER_STATUS[String(dispatch.status ?? '')];
    if (!status) return;
    const orderRef = db.collection('customerStoreOrders').doc(orderId);
    await db.runTransaction(async tx => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return;
      const current = orderSnap.data()!;
      const patch: Record<string, unknown> = {
        dispatchStatus: String(dispatch.status),
        fulfilmentStatus: status,
        courier: String(dispatch.courier ?? ''),
        trackingNumber: String(dispatch.trackingNumber ?? ''),
        dispatchUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };
      if (current.status !== status) patch.status = status;
      const same = current.status === status &&
        current.dispatchStatus === patch.dispatchStatus &&
        current.courier === patch.courier &&
        current.trackingNumber === patch.trackingNumber;
      if (!same) tx.update(orderRef, patch);
    });
  }
);
