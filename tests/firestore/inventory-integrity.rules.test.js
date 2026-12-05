import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});
after(async () => { await testEnv?.cleanup(); });

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [uid, role] of [
      ['owner_test', 'owner'], ['manager_test', 'manager'],
      ['inventory_test', 'inventory_manager'], ['cashier_test', 'cashier'],
      ['dispatch_test', 'dispatch']
    ]) await setDoc(doc(db, 'users', uid), { role, status: 'active' });
    await setDoc(doc(db, 'inventoryBatches', 'batch_1'), {
      productId: 'product_1', productName: 'Test Product', sku: 'TEST-1',
      batchNo: 'B-001', quantityReceived: 10, remainingQty: 8, status: 'active',
      initialMovementId: 'movement_initial', lastMovementId: 'movement_initial', updatedBy: 'owner_test'
    });
    await setDoc(doc(db, 'posStockBatches', 'batch_1'), {
      productId: 'product_1', productName: 'Test Product', sku: 'TEST-1',
      batchNo: 'B-001', remainingQty: 8, status: 'active', lastMovementId: 'movement_initial'
    });
    await setDoc(doc(db, 'inventoryMovements', 'movement_initial'), {
      type: 'purchase_inward', batchId: 'batch_1', productId: 'product_1',
      quantity: 10, createdBy: 'owner_test'
    });
  });
});

describe('Inventory ledger and POS projection security', () => {
  it('allows an authorized inventory manager to read inventory batches', async () => {
    const db = testEnv.authenticatedContext('inventory_test').firestore();
    await assertSucceeds(getDoc(doc(db, 'inventoryBatches', 'batch_1')));
  });

  it('denies dispatch-only access to the inventory ledger', async () => {
    const db = testEnv.authenticatedContext('dispatch_test').firestore();
    await assertFails(getDoc(doc(db, 'inventoryBatches', 'batch_1')));
  });

  it('rejects a ledger quantity change without a matching POS projection and movement', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(updateDoc(doc(db, 'inventoryBatches', 'batch_1'), {
      remainingQty: 7, updatedBy: 'manager_test', lastMovementId: 'missing_movement'
    }));
  });

  it('rejects direct POS projection creation by a cashier', async () => {
    const db = testEnv.authenticatedContext('cashier_test').firestore();
    await assertFails(setDoc(doc(db, 'posStockBatches', 'forged_batch'), {
      productId: 'product_1', remainingQty: 999, status: 'active'
    }));
  });

  it('rejects POS projection quantity changes without a paired movement', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(updateDoc(doc(db, 'posStockBatches', 'batch_1'), {
      remainingQty: 999, lastMovementId: 'missing_movement'
    }));
  });

  it('prevents deletion of inventory ledger batches', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(deleteDoc(doc(db, 'inventoryBatches', 'batch_1')));
  });

  it('prevents deletion of POS stock projections', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(deleteDoc(doc(db, 'posStockBatches', 'batch_1')));
  });
});
