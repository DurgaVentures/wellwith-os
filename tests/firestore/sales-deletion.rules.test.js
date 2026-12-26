import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, runTransaction, setDoc } from 'firebase/firestore';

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

const sale = {
  invoiceNo: 'INV-2026-27/000020', channel: 'store', transactionChannel: 'store',
  status: 'completed', paymentMode: 'Credit', paymentStatus: 'unpaid',
  paidAmount: 0, total: 200, customerId: 'customer_1',
  items: [{ productId: 'product_1', quantity: 2, stockQuantity: 2 }],
  createdBy: 'cashier_test'
};

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'super_test'), { role: 'super_admin', status: 'active' });
    await setDoc(doc(db, 'users', 'owner_test'), { role: 'owner', status: 'active' });
    await setDoc(doc(db, 'sales', 'sale_test'), sale);
    await setDoc(doc(db, 'inventoryMovements', 'sale_out_1'), {
      type: 'sales_out', batchId: 'batch_1', productId: 'product_1',
      quantity: 2, referenceNo: sale.invoiceNo, sourceType: 'pos_sale',
      sourceId: 'sale_test', createdBy: 'cashier_test'
    });
    await setDoc(doc(db, 'inventoryBatches', 'batch_1'), {
      productId: 'product_1', quantityReceived: 10, remainingQty: 8,
      status: 'active', expiryDate: '2099-12-31', initialMovementId: 'purchase_1',
      lastMovementId: 'sale_out_1', lastSaleId: 'sale_test'
    });
    await setDoc(doc(db, 'posStockBatches', 'batch_1'), {
      productId: 'product_1', remainingQty: 8, status: 'active',
      lastMovementId: 'sale_out_1', lastSaleId: 'sale_test'
    });
  });
});

async function deleteWithStockRestoration(db, uid) {
  const saleRef = doc(db, 'sales', 'sale_test');
  const auditRef = doc(db, 'salesDeletionAudits', 'sale_test');
  const inventoryRef = doc(db, 'inventoryBatches', 'batch_1');
  const posRef = doc(db, 'posStockBatches', 'batch_1');
  const reversalRef = doc(db, 'inventoryMovements', 'reversal_1');
  return runTransaction(db, async tx => {
    const [saleSnap, inventorySnap, posSnap] = await Promise.all([
      tx.get(saleRef), tx.get(inventoryRef), tx.get(posRef)
    ]);
    const before = saleSnap.data();
    const nextQty = Number(inventorySnap.data().remainingQty) + 2;
    tx.set(auditRef, {
      saleId: 'sale_test', invoiceNo: sale.invoiceNo, reason: 'Wrong sales channel selected',
      saleSnapshot: before, sourceMovementIds: ['sale_out_1'],
      reversalMovementIds: ['reversal_1'],
      sourceMovements: [{ sourceMovementId: 'sale_out_1', reversalMovementId: 'reversal_1', batchId: 'batch_1', productId: 'product_1', quantity: 2 }],
      stockRestored: true, createdBy: uid
    });
    tx.update(inventoryRef, { remainingQty: nextQty, status: 'active', lastMovementId: 'reversal_1', updatedBy: uid });
    tx.update(posRef, { remainingQty: nextQty, status: 'active', lastMovementId: 'reversal_1' });
    tx.set(reversalRef, {
      type: 'invoice_delete_reversal', batchId: 'batch_1', productId: 'product_1',
      quantity: 2, referenceNo: sale.invoiceNo, sourceType: 'invoice_delete',
      sourceId: 'sale_test', reversalOfMovementId: 'sale_out_1',
      deletionAuditId: 'sale_test', createdBy: uid
    });
    tx.delete(saleRef);
  });
}

describe('Retired permanent invoice deletion rules', () => {
  it('denies even Super Admin the obsolete audited stock-restoration delete transaction', async () => {
    const db = testEnv.authenticatedContext('super_test').firestore();
    await assertFails(deleteWithStockRestoration(db, 'super_test'));
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const admin = ctx.firestore();
      assert.deepEqual((await getDoc(doc(admin, 'sales', 'sale_test'))).data(), sale);
      assert.equal((await getDoc(doc(admin, 'inventoryBatches', 'batch_1'))).data().remainingQty, 8);
      assert.equal((await getDoc(doc(admin, 'posStockBatches', 'batch_1'))).data().remainingQty, 8);
      assert.equal((await getDoc(doc(admin, 'salesDeletionAudits', 'sale_test'))).exists(), false);
      assert.equal((await getDoc(doc(admin, 'inventoryMovements', 'reversal_1'))).exists(), false);
    });
  });

  it('denies an owner from permanently deleting an invoice', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(deleteDoc(doc(db, 'sales', 'sale_test')));
  });

  it('preserves read access to historical deletion audits but denies client creation', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'salesDeletionAudits', 'historical'), { saleId: 'historical', reason: 'Synthetic historical audit' });
    });
    const db = testEnv.authenticatedContext('super_test').firestore();
    await assertSucceeds(getDoc(doc(db, 'salesDeletionAudits', 'historical')));
    await assertFails(setDoc(doc(db, 'salesDeletionAudits', 'new'), { saleId: 'new', reason: 'Synthetic' }));
  });

  it('denies direct deletion without a stock-restoration audit transaction', async () => {
    const db = testEnv.authenticatedContext('super_test').firestore();
    await assertFails(deleteDoc(doc(db, 'sales', 'sale_test')));
  });
});
