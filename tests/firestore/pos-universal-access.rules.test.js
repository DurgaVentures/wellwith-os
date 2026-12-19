import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, runTransaction, setDoc, updateDoc, Timestamp } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;

const staffRoles = [
  'super_admin', 'owner', 'manager', 'cashier', 'inventory_manager',
  'accounts', 'dispatch', 'hr', 'marketing', 'telecaller'
];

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
    for (const role of staffRoles) {
      await setDoc(doc(db, 'users', `staff_${role}`), { role, status: 'active' });
    }
    await setDoc(doc(db, 'invoiceSequences', 'store_2026_27'), {
      series: 'store', financialYear: '2026-27', lastNumber: 0,
      lastInvoiceNo: '', lastSaleId: '', createdBy: 'staff_super_admin', updatedBy: 'staff_super_admin'
    });
    await setDoc(doc(db, 'products', 'product_1'), { name: 'Sea Buckthorn Pulp', status: 'active' });
    await setDoc(doc(db, 'posStockBatches', 'batch_1'), {
      productId: 'product_1', remainingQty: 10, status: 'active',
      batchNo: 'B-001', expiryDate: '2027-12-31', receivedDate: '2026-11-01'
    });
    await setDoc(doc(db, 'inventoryBatches', 'batch_1'), {
      productId: 'product_1', remainingQty: 10, status: 'active',
      batchNo: 'B-001', quantityReceived: 10
    });
    await setDoc(doc(db, 'customers', 'customer_1'), {
      name: 'Test Customer', mobile: '9999999999', alternateMobile: '9888888888',
      shippingAddress: 'Existing delivery address', city: 'Mangaluru',
      state: 'Karnataka', pincode: '575001', postOffice: 'Mangaluru',
      totalOrders: 0, status: 'active', type: 'retail'
    });
    await setDoc(doc(db, 'businessSettings', 'invoice'), {
      storeInvoicePrefix: 'INV-', paymentMethods: ['UPI', 'Cash']
    });
    await setDoc(doc(db, 'exhibitionEvents', 'event_1'), {
      eventName: 'Test Exhibition', venue: 'Test Hall', city: 'Mangaluru',
      startDate: '2026-12-01', endDate: '2026-12-10', status: 'active'
    });
  });
});

describe('Cashier POS follow-up access', () => {
  it('allows cashier checkout to read an existing POS-generated follow-up record', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'leads', 'pos_mobile_9999999999'), {
        source: 'POS Store', stage: 'new', assignedToUid: 'staff_telecaller',
        createdBy: 'staff_manager', name: 'Existing POS Customer', mobile: '9999999999'
      });
    });
    const db = testEnv.authenticatedContext('staff_cashier').firestore();
    const { getDoc } = await import('firebase/firestore');
    const lead = await getDoc(doc(db, 'leads', 'pos_mobile_9999999999'));
    assert.equal(lead.exists(), true);
    assert.equal(lead.data().source, 'POS Store');
  });
});

describe('Universal staff POS access', () => {
  for (const role of staffRoles) {
    it(`${role} can read POS data and create a sequenced sale`, async () => {
      const uid = `staff_${role}`;
      const db = testEnv.authenticatedContext(uid).firestore();

      // POS data required by the billing screen is readable by every active staff role.
      const { getDoc } = await import('firebase/firestore');
      for (const pathName of [
        ['products', 'product_1'], ['posStockBatches', 'batch_1'],
        ['customers', 'customer_1'], ['businessSettings', 'invoice'],
        ['exhibitionEvents', 'event_1']
      ]) {
        const snap = await getDoc(doc(db, ...pathName));
        assert.equal(snap.exists(), true, `${role} cannot read ${pathName[0]}`);
      }

      // Combo definitions are readable to active staff, but only inventory
      // leadership may create or update them.
      const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
      const comboRef = doc(db, 'productCombos', 'combo_test');
      await assertSucceeds(getDoc(comboRef));
      const comboPayload = {
        sku: 'COMBO-TEST', name: 'Test Combo',
        components: [{ productId: 'product_1', quantity: 1 }, { productId: 'product_2', quantity: 2 }],
        retailPrice: 500, b2bPrice: 0, onlinePrice: 450, status: 'active',
        createdBy: uid, updatedBy: uid
      };
      const comboManagementRole = ['super_admin', 'owner', 'manager'].includes(role);
      if (comboManagementRole) {
        await assertSucceeds(setDoc(comboRef, comboPayload));
        await assertSucceeds(updateDoc(comboRef, { retailPrice: 475, updatedBy: uid }));
      } else {
        await assertFails(setDoc(comboRef, comboPayload));
      }

      // POS may append purchase history but cannot mutate protected customer identity.
      const now = Timestamp.now();
      await updateDoc(doc(db, 'customers', 'customer_1'), {
        lastPurchaseAt: now, lastPurchaseChannel: 'store',
        lastInvoiceNo: `INV-${role}`, totalOrders: 1,
        updatedAt: now, updatedBy: uid
      });
      const afterPurchase = await getDoc(doc(db, 'customers', 'customer_1'));
      assert.equal(afterPurchase.data().alternateMobile, '9888888888');
      assert.equal(afterPurchase.data().shippingAddress, 'Existing delivery address');
      assert.equal(afterPurchase.data().city, 'Mangaluru');
      assert.equal(afterPurchase.data().state, 'Karnataka');
      assert.equal(afterPurchase.data().pincode, '575001');
      assert.equal(afterPurchase.data().postOffice, 'Mangaluru');
      const identityEdit = updateDoc(doc(db, 'customers', 'customer_1'), { name: 'Updated Customer' });
      const managementRole = ['super_admin', 'owner', 'manager'].includes(role);
      if (managementRole) {
        await assertSucceeds(identityEdit);
        await assertSucceeds(updateDoc(doc(db, 'customers', 'customer_1'), { city: 'Mangaluru' }));
      } else {
        await assertFails(identityEdit);
        await assertFails(updateDoc(doc(db, 'customers', 'customer_1'), { city: 'Updated city' }));
        await assertFails(updateDoc(doc(db, 'customers', 'customer_1'), { alternateMobile: '9777777777' }));
        await assertFails(updateDoc(doc(db, 'customers', 'customer_1'), { shippingAddress: 'Updated address' }));
      }

      // Every staff role can initialize a new invoice series for its first POS bill.
      await setDoc(doc(db, 'invoiceSequences', 'b2b_2026_27'), {
        series: 'b2b', financialYear: '2026-27', lastNumber: 0,
        lastInvoiceNo: '', lastSaleId: '', createdBy: uid, updatedBy: uid
      });

      const sequenceId = 'store_2026_27';
      await runTransaction(db, async tx => {
        const sequenceRef = doc(db, 'invoiceSequences', sequenceId);
        const sequence = await tx.get(sequenceRef);
        const next = Number(sequence.data().lastNumber) + 1;
        const saleId = `sale_${role}`;
        const invoiceNo = `INV-2026-27/${String(next).padStart(6, '0')}`;
        tx.update(sequenceRef, {
          lastNumber: next, lastInvoiceNo: invoiceNo, lastSaleId: saleId, updatedBy: uid
        });
        tx.set(doc(db, 'sales', saleId), {
          invoiceSequenceId: sequenceId, invoiceSequenceNumber: next,
          invoiceNo, channel: 'store', createdBy: uid,
          total: 100, paymentMode: 'UPI', paymentStatus: 'paid'
        });
        tx.set(doc(db, 'inventoryMovements', `movement_${role}`), {
          type: 'sales_out', batchId: 'batch_1', productId: 'product_1',
          quantity: 1, referenceNo: invoiceNo, createdBy: uid
        });
        tx.update(doc(db, 'inventoryBatches', 'batch_1'), {
          remainingQty: 9, status: 'active', lastMovementId: `movement_${role}`,
          lastSaleId: saleId, updatedAt: now, updatedBy: uid
        });
        tx.update(doc(db, 'posStockBatches', 'batch_1'), {
          remainingQty: 9, status: 'active', lastMovementId: `movement_${role}`,
          lastSaleId: saleId, updatedAt: now
        });
      });
    });
  }
});
