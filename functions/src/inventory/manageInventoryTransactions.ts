import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {bulkWarehouseTransfer} from './bulkWarehouseTransfer.js';
import {assignLegacyExhibitionStock} from './assignLegacyExhibitionStock.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const INVENTORY_ROLES = new Set(['super_admin', 'owner', 'manager', 'inventory_manager']);
const WAREHOUSES = new Set(['store', 'exhibition', 'online']);
const WAREHOUSE_NAMES: Record<string, string> = {
  store: 'Store Warehouse',
  exhibition: 'Exhibition Warehouse',
  online: 'Online Orders Warehouse'
};
type Payload = Record<string, unknown>;

function requiredText(value: unknown, label: string, max = 160): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `${label} is required.`);
  const result = value.trim();
  if (!result || result.length > max || result.includes('/')) throw new HttpsError('invalid-argument', `Invalid ${label}.`);
  return result;
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Server-authoritative warehouse transfer. The Admin SDK bypasses Firestore
 * Rules, so this callable independently validates the active staff profile,
 * role, source/projection parity, warehouse ownership and quantity before
 * atomically writing the transfer ledger and both stock projections.
 */
export const manageInventoryTransactions = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const data = (request.data ?? {}) as Payload;
    const action = data.action;
    if(action==='legacy_exhibition_assignment_preview'||action==='legacy_exhibition_assignment')return assignLegacyExhibitionStock(uid,request.auth?.token?.role,data);
    if(action==='warehouse_bulk_transfer_preview'||action==='warehouse_bulk_transfer')return bulkWarehouseTransfer(uid,data);
    if (action !== 'warehouse_transfer') throw new HttpsError('invalid-argument', 'Unsupported inventory transaction.');
    const sourceBatchId = requiredText(data.sourceBatchId, 'Source batch');
    const transferId = requiredText(data.transferId, 'Transfer request ID');
    const destination = requiredText(data.destination, 'Destination warehouse', 30);
    if (!WAREHOUSES.has(destination)) throw new HttpsError('invalid-argument', 'Choose a valid destination warehouse.');
    const quantity = Number(data.quantity);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new HttpsError('invalid-argument', 'Transfer quantity must be a positive whole number.');
    const movementDate = data.movementDate;
    if (!validDate(movementDate)) throw new HttpsError('invalid-argument', 'Choose a valid transfer date.');
    const note = typeof data.note === 'string' ? data.note.trim() : '';
    if (note.length > 500) throw new HttpsError('invalid-argument', 'Transfer note cannot exceed 500 characters.');

    const db = getFirestore();
    const userSnap = await db.collection('users').doc(uid).get();
    const user = userSnap.data();
    if (!userSnap.exists || user?.status !== 'active' || !INVENTORY_ROLES.has(String(user.role ?? ''))) {
      throw new HttpsError('permission-denied', 'An active Inventory Manager, Manager, Owner or Super Admin account is required.');
    }

    const transferRef = db.collection('warehouseTransfers').doc(transferId);
    const sourceRef = db.collection('inventoryBatches').doc(sourceBatchId);
    const sourcePosRef = db.collection('posStockBatches').doc(sourceBatchId);
    const destinationBatchRef = db.collection('inventoryBatches').doc();
    const sourceMovementRef = db.collection('inventoryMovements').doc();
    const destinationMovementRef = db.collection('inventoryMovements').doc();

    return db.runTransaction(async tx => {
      const [currentProfile, existingTransfer] = await Promise.all([tx.get(db.collection('users').doc(uid)),tx.get(transferRef)]);
      const currentUser=currentProfile.data();
      if(currentUser?.status!=='active'||!INVENTORY_ROLES.has(String(currentUser.role??'')))throw new HttpsError('permission-denied','Active inventory leadership access is required.');
      if (existingTransfer.exists) {
        const record=existingTransfer.data()!;
        if (record.createdBy === uid && record.sourceBatchId === sourceBatchId && record.status === 'completed' &&
            record.toWarehouse === destination && record.quantity === quantity && record.movementDate === movementDate &&
            String(record.note??'') === note && typeof record.destinationBatchId === 'string' && record.destinationBatchId) {
          return { transferId, destinationBatchId:record.destinationBatchId, quantity, status: 'completed', alreadyProcessed: true };
        }
        throw new HttpsError('already-exists', 'This transfer request ID has already been used with different details. Review the ledger.');
      }
      const [sourceSnap, sourcePosSnap] = await Promise.all([tx.get(sourceRef), tx.get(sourcePosRef)]);
      if (!sourceSnap.exists || !sourcePosSnap.exists) throw new HttpsError('not-found', 'Source batch or POS stock projection is missing.');
      const source = sourceSnap.data()!;
      const sourcePos = sourcePosSnap.data()!;
      const currentQty = Number(source.remainingQty ?? 0);
      const projectionQty = Number(sourcePos.remainingQty ?? -1);
      if (!Number.isFinite(currentQty) || currentQty !== projectionQty) {
        throw new HttpsError('failed-precondition', 'Inventory and POS stock quantities do not match. Reconcile the batch before transferring.');
      }
      if (quantity > currentQty) throw new HttpsError('failed-precondition', 'Available stock changed. Refresh inventory and retry.');
      const sourceWarehouse = String(source.warehouseType ?? source.warehouseId ?? '').toLowerCase();
      if (!WAREHOUSES.has(sourceWarehouse)) throw new HttpsError('failed-precondition', 'Assign this legacy batch to a warehouse before transferring it.');
      if (sourceWarehouse === destination) throw new HttpsError('invalid-argument', 'Source and destination warehouses must be different.');
      if (String(sourcePos.warehouseType ?? sourcePos.warehouseId ?? sourceWarehouse).toLowerCase() !== sourceWarehouse) {
        throw new HttpsError('failed-precondition', 'The POS stock projection has a different warehouse assignment.');
      }
      const productId = requiredText(source.productId, 'Product ID');
      const productName = String(source.productName ?? '');
      const sku = String(source.sku ?? '');
      const batchNo = String(source.batchNo ?? '');
      const sourceWarehouseName = String(source.warehouseName ?? WAREHOUSE_NAMES[sourceWarehouse]);
      const destinationName = WAREHOUSE_NAMES[destination];
      const nextQty = currentQty - quantity;
      const now = FieldValue.serverTimestamp();
      const transferData = {
        sourceBatchId, destinationBatchId: destinationBatchRef.id, productId, productName, sku, batchNo,
        quantity, fromWarehouse: sourceWarehouse, toWarehouse: destination,
        fromWarehouseName: sourceWarehouseName, toWarehouseName: destinationName,
        movementDate, note, status: 'completed', createdAt: now, createdBy: uid,
        sourceMovementId: sourceMovementRef.id, destinationMovementId: destinationMovementRef.id
      };
      const movementBase = {
        productId, productName, sku, batchNo, quantity, movementDate,
        referenceNo: transferId, sourceType: 'warehouse_transfer', sourceId: transferId,
        sourceDocumentNo: transferId, warehouseFrom: sourceWarehouseName,
        warehouseTo: destinationName, createdBy: uid, createdAt: now,
        note: note || 'Warehouse stock transfer'
      };
      const destinationBatch = {
        productId, productName, sku, batchNo,
        mfgDate: String(source.mfgDate ?? ''), expiryDate: String(source.expiryDate ?? ''),
        receivedDate: String(source.receivedDate ?? ''), supplier: String(source.supplier ?? ''),
        supplierId: String(source.supplierId ?? ''), referenceNo: String(source.referenceNo ?? ''),
        quantityReceived: quantity, remainingQty: quantity, unitCost: Number(source.unitCost ?? 0),
        status: 'active', initialMovementId: destinationMovementRef.id,
        createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid,
        warehouseId: destination, warehouseType: destination, warehouseName: destinationName,
        exhibitionId: '', exhibitionName: destination === 'exhibition' ? 'Shared Exhibition Warehouse' : '',
        sourceBatchId, sourceTransferId: transferId
      };
      tx.create(transferRef, transferData);
      tx.create(sourceMovementRef, { ...movementBase, type: 'warehouse_transfer_out', batchId: sourceBatchId, relatedBatchId: destinationBatchRef.id });
      tx.create(destinationMovementRef, { ...movementBase, type: 'warehouse_transfer_in', batchId: destinationBatchRef.id, relatedBatchId: sourceBatchId });
      tx.update(sourceRef, { remainingQty: nextQty, status: nextQty <= 0 ? 'depleted' : 'active', lastMovementId: sourceMovementRef.id, updatedAt: now, updatedBy: uid });
      tx.update(sourcePosRef, { remainingQty: nextQty, status: nextQty <= 0 ? 'depleted' : 'active', lastMovementId: sourceMovementRef.id, updatedAt: now });
      tx.create(destinationBatchRef, destinationBatch);
      tx.create(db.collection('posStockBatches').doc(destinationBatchRef.id), {
        productId, productName, sku, batchNo, expiryDate: String(source.expiryDate ?? ''),
        receivedDate: String(source.receivedDate ?? ''), remainingQty: quantity, status: 'active',
        lastMovementId: destinationMovementRef.id, warehouseId: destination, warehouseType: destination,
        warehouseName: destinationName, exhibitionId: '',
        exhibitionName: destination === 'exhibition' ? 'Shared Exhibition Warehouse' : '',
        createdAt: now, updatedAt: now
      });
      return { transferId, destinationBatchId: destinationBatchRef.id, quantity, status: 'completed', alreadyProcessed: false };
    });
  }
);
