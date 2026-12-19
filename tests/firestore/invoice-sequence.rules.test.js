import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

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
    await setDoc(doc(ctx.firestore(), 'users', 'owner_test'), { role: 'owner', status: 'active' });
    await setDoc(doc(ctx.firestore(), 'users', 'super_test'), { role: 'super_admin', status: 'active' });
    await setDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), {
      series: 'crm_leads', financialYear: 'PERMANENT', lastNumber: 2,
      lastLeadId: 'lead_2', lastLeadNo: 'LD-000002', createdBy: 'super_test', updatedBy: 'super_test'
    });
    await setDoc(doc(ctx.firestore(), 'invoiceSequences', 'store_2026_27'), {
      series: 'store', financialYear: '2026-27', lastNumber: 4,
      lastInvoiceNo: 'INV-2026-27/000004', lastSaleId: 'sale_4',
      createdBy: 'owner_test', updatedBy: 'owner_test'
    });
  });
});

describe('Invoice sequence Firestore integrity', () => {
  it('allows initializing an unused sequence at zero without consuming an invoice number', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await setDoc(doc(db, 'invoiceSequences', 'online_2026_27'), {
      series: 'online', financialYear: '2026-27', lastNumber: 0,
      lastInvoiceNo: '', lastSaleId: '',
      createdBy: 'owner_test', updatedBy: 'owner_test'
    });
  });

  it('rejects a sale that has no pre-existing invoice sequence', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(setDoc(doc(db, 'sales', 'sale_without_sequence'), {
      invoiceSequenceId: 'missing_2026_27', invoiceSequenceNumber: 1,
      invoiceNo: 'INV-2026-27/000001', channel: 'store',
      createdBy: 'owner_test', total: 100
    }));
  });

  it('rejects creating a sequence without its paired sale', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(setDoc(doc(db, 'invoiceSequences', 'b2b_2026_27'), {
      series: 'b2b', financialYear: '2026-27', lastNumber: 1,
      lastInvoiceNo: 'B2B-2026-27/000001', lastSaleId: 'missing_sale',
      createdBy: 'owner_test', updatedBy: 'owner_test'
    }));
  });

  it('rejects incrementing a sequence without a paired sale', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(updateDoc(doc(db, 'invoiceSequences', 'store_2026_27'), {
      lastNumber: 5, lastInvoiceNo: 'INV-2026-27/000005',
      lastSaleId: 'missing_sale', updatedBy: 'owner_test'
    }));
  });


  it('allows only Super Admin to move the permanent lead sequence forward with an adjustment trace', async () => {
    const db = testEnv.authenticatedContext('super_test').firestore();
    await updateDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      lastNumber: 99,
      updatedAt: serverTimestamp(),
      updatedBy: 'super_test',
      lastManualAdjustmentAt: serverTimestamp(),
      lastManualAdjustmentBy: 'super_test',
      lastManualAdjustmentFrom: 3,
      lastManualAdjustmentTo: 100
    });
  });

  it('rejects Owner from manually changing the permanent lead sequence', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(updateDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      lastNumber: 99,
      updatedAt: serverTimestamp(),
      updatedBy: 'owner_test',
      lastManualAdjustmentAt: serverTimestamp(),
      lastManualAdjustmentBy: 'owner_test',
      lastManualAdjustmentFrom: 3,
      lastManualAdjustmentTo: 100
    }));
  });

  it('rejects moving the permanent lead sequence backwards', async () => {
    const db = testEnv.authenticatedContext('super_test').firestore();
    await assertFails(updateDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      lastNumber: 0,
      updatedAt: serverTimestamp(),
      updatedBy: 'super_test',
      lastManualAdjustmentAt: serverTimestamp(),
      lastManualAdjustmentBy: 'super_test',
      lastManualAdjustmentFrom: 3,
      lastManualAdjustmentTo: 1
    }));
  });

  it('allows Super Admin to move each invoice channel sequence forward with an adjustment trace', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      for (const series of ['b2b', 'online', 'exhibition']) {
        await setDoc(doc(ctx.firestore(), 'invoiceSequences', `${series}_2026_27`), {
          series, financialYear: '2026-27', lastNumber: 4,
          lastInvoiceNo: '', lastSaleId: '', createdBy: 'owner_test', updatedBy: 'owner_test'
        });
      }
    });
    const db = testEnv.authenticatedContext('super_test').firestore();
    for (const series of ['store', 'b2b', 'online', 'exhibition']) {
      await updateDoc(doc(db, 'invoiceSequences', `${series}_2026_27`), {
        lastNumber: 19,
        updatedAt: serverTimestamp(),
        updatedBy: 'super_test',
        lastManualAdjustmentAt: serverTimestamp(),
        lastManualAdjustmentBy: 'super_test',
        lastManualAdjustmentFrom: 5,
        lastManualAdjustmentTo: 20
      });
    }
  });

  it('rejects Owner from manually changing a retail invoice sequence', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(updateDoc(doc(db, 'invoiceSequences', 'store_2026_27'), {
      lastNumber: 19,
      updatedAt: serverTimestamp(),
      updatedBy: 'owner_test',
      lastManualAdjustmentAt: serverTimestamp(),
      lastManualAdjustmentBy: 'owner_test',
      lastManualAdjustmentFrom: 5,
      lastManualAdjustmentTo: 20
    }));
  });

  it('rejects moving a retail invoice sequence backwards', async () => {
    const db = testEnv.authenticatedContext('super_test').firestore();
    await assertFails(updateDoc(doc(db, 'invoiceSequences', 'store_2026_27'), {
      lastNumber: 0,
      updatedAt: serverTimestamp(),
      updatedBy: 'super_test',
      lastManualAdjustmentAt: serverTimestamp(),
      lastManualAdjustmentBy: 'super_test',
      lastManualAdjustmentFrom: 5,
      lastManualAdjustmentTo: 1
    }));
  });

  it('rejects deleting an invoice sequence', async () => {
    const db = testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(deleteDoc(doc(db, 'invoiceSequences', 'store_2026_27')));
  });
});
