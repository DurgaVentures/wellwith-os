import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, runTransaction, setDoc } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'cashier_test'), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'users', 'cashier_two'), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'users', 'super_admin_test'), { role: 'super_admin', status: 'active' });
    await setDoc(doc(db, 'invoiceSequences', 'store_2026_27'), {
      series: 'store', financialYear: '2026-27', lastNumber: 0,
      lastInvoiceNo: '', lastSaleId: '', createdBy: 'cashier_test', updatedBy: 'cashier_test'
    });
  });
});

async function createSaleWithNextInvoice(db, saleId, options = {}) {
  const actorUid = options.actorUid ?? 'cashier_test';
  const sequenceRef = doc(db, 'invoiceSequences', 'store_2026_27');
  const saleRef = doc(db, 'sales', saleId);
  return runTransaction(db, async tx => {
    const sequence = await tx.get(sequenceRef);
    const next = Number(sequence.data().lastNumber) + 1;
    const invoiceNo = `INV-2026-27/${String(next).padStart(6, '0')}`;
    tx.update(sequenceRef, {
      lastNumber: next, lastInvoiceNo: invoiceNo, lastSaleId: saleId,
      updatedBy: actorUid
    });
    tx.set(saleRef, {
      invoiceSequenceId: 'store_2026_27', invoiceSequenceNumber: next,
      invoiceNo, channel: 'store', createdBy: options.createdBy ?? actorUid,
      total: 100, paymentMode: options.paymentMode ?? 'UPI', paymentStatus: 'paid'
    });
    return invoiceNo;
  });
}

describe('POS invoice sequence transaction atomicity', () => {
  it('allows a cashier to complete a cash sale without opening a cashier shift', async () => {
    const db = testEnv.authenticatedContext('cashier_test').firestore();
    await createSaleWithNextInvoice(db, 'sale_cash_without_shift', { paymentMode: 'Cash' });
    const sale = await getDoc(doc(db, 'sales', 'sale_cash_without_shift'));
    assert.equal(sale.exists(), true);
    assert.equal(sale.data().paymentMode, 'Cash');
    assert.equal('cashierShiftId' in sale.data(), false);
  });

  it('serializes two simultaneous cashiers against one sequence without duplicate invoices', async () => {
    const dbA = testEnv.authenticatedContext('cashier_test').firestore();
    const db = dbA;
    const dbB = testEnv.authenticatedContext('cashier_two').firestore();
    // Two independent cashier sessions may contend on the same sequence.
    // Firestore rules reject a stale counter write atomically; retry that
    // checkout against the now-current counter rather than weakening the rule.
    const attempts = await Promise.allSettled([
      createSaleWithNextInvoice(dbA, 'sale_concurrent_a'),
      createSaleWithNextInvoice(dbB, 'sale_concurrent_b', { actorUid: 'cashier_two' })
    ]);
    const invoices = attempts.map(result => result.status === 'fulfilled' ? result.value : null);
    if (attempts[0].status === 'rejected') invoices[0] = await createSaleWithNextInvoice(dbA, 'sale_concurrent_a');
    if (attempts[1].status === 'rejected') invoices[1] = await createSaleWithNextInvoice(dbB, 'sale_concurrent_b', { actorUid: 'cashier_two' });
    assert.equal(new Set(invoices).size, 2);
    const sequence = await getDoc(doc(db, 'invoiceSequences', 'store_2026_27'));
    assert.equal(sequence.data().lastNumber, 2);
    const saleA = await getDoc(doc(db, 'sales', 'sale_concurrent_a'));
    const saleB = await getDoc(doc(db, 'sales', 'sale_concurrent_b'));
    assert.notEqual(saleA.data().invoiceNo, saleB.data().invoiceNo);
  });

  it('rolls back the invoice counter when the paired sale fails security validation', async () => {
    const db = testEnv.authenticatedContext('cashier_test').firestore();
    await assertFails(createSaleWithNextInvoice(db, 'sale_wrong_owner', { createdBy: 'another_user' }));
    const sequence = await getDoc(doc(db, 'invoiceSequences', 'store_2026_27'));
    assert.equal(sequence.data().lastNumber, 0);
    assert.equal(sequence.data().lastSaleId, '');
    const sale = await getDoc(doc(db, 'sales', 'sale_wrong_owner'));
    assert.equal(sale.exists(), false);
  });

  it('rejects a sale that attempts to reuse a previously consumed invoice sequence number', async () => {
    const db = testEnv.authenticatedContext('cashier_test').firestore();
    await createSaleWithNextInvoice(db, 'sale_first');
    await assertFails(runTransaction(db, async tx => {
      const sequenceRef = doc(db, 'invoiceSequences', 'store_2026_27');
      tx.update(sequenceRef, { lastNumber: 1, lastInvoiceNo: 'INV-2026-27/000001', lastSaleId: 'sale_reused', updatedBy: 'cashier_test' });
      tx.set(doc(db, 'sales', 'sale_reused'), {
        invoiceSequenceId: 'store_2026_27', invoiceSequenceNumber: 1,
        invoiceNo: 'INV-2026-27/000001', channel: 'store', createdBy: 'cashier_test', total: 100
      });
    }));
    const sequence = await getDoc(doc(db, 'invoiceSequences', 'store_2026_27'));
    assert.equal(sequence.data().lastNumber, 1);
    assert.equal(sequence.data().lastSaleId, 'sale_first');
  });

  it('allows an active super admin to read a linked dispatch order during invoice correction', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'dispatchOrders', 'sale_online_test'), {
        saleId: 'sale_online_test',
        invoiceNo: 'ONL-2026-27/000001',
        status: 'pending',
        recipientName: 'Test Customer'
      });
    });

    const db = testEnv.authenticatedContext('super_admin_test').firestore();
    const dispatch = await getDoc(doc(db, 'dispatchOrders', 'sale_online_test'));

    assert.equal(dispatch.exists(), true);
    assert.equal(dispatch.data().saleId, 'sale_online_test');
    assert.equal(dispatch.data().status, 'pending');
  });
});
