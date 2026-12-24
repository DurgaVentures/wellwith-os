import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, getDoc, runTransaction } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'accounts_test'), { role: 'accounts', status: 'active' });
    await setDoc(doc(db, 'sales', 'sale_payment_test'), {
      invoiceNo: 'INV-2026-27/000010', status: 'completed', total: 100,
      paymentMode: 'Credit', paymentStatus: 'unpaid', paidAmount: 0,
      balanceDue: 100, netBalanceDue: 100, creditNoteAmount: 0,
      customerId: 'customer_test', createdBy: 'owner_test'
    });
  });
});

async function recordReceipt(db, receiptId, amount) {
  const saleRef = doc(db, 'sales', 'sale_payment_test');
  const receiptRef = doc(db, 'customerReceipts', receiptId);
  await runTransaction(db, async tx => {
    const saleSnap = await tx.get(saleRef);
    const priorPaid = Number(saleSnap.data().paidAmount ?? 0);
    const total = Number(saleSnap.data().total ?? 0);
    const nextPaid = Math.round((priorPaid + amount) * 100) / 100;
    const nextDue = Math.max(0, Math.round((total - nextPaid) * 100) / 100);
    tx.update(saleRef, {
      paidAmount: nextPaid, balanceDue: nextDue, netBalanceDue: nextDue,
      paymentStatus: nextDue === 0 ? 'paid' : 'partial',
      lastReceiptId: receiptId, updatedBy: 'accounts_test'
    });
    tx.set(receiptRef, {
      receiptNo: `CR-${receiptId}`, customerId: 'customer_test',
      saleId: 'sale_payment_test', amount, createdBy: 'accounts_test'
    });
  });
}

describe('Customer receipt and sales payment integrity', () => {
  it('denies a formerly valid direct receipt transaction after callable cutover', async () => {
    const db = testEnv.authenticatedContext('accounts_test').firestore();
    await assertFails(recordReceipt(db, 'receipt_valid', 40));
  });

  it('rejects an overpayment against the invoice total', async () => {
    const db = testEnv.authenticatedContext('accounts_test').firestore();
    await assertFails(recordReceipt(db, 'receipt_overpay', 101));
  });

  it('rejects creating a receipt without updating its linked invoice', async () => {
    const db = testEnv.authenticatedContext('accounts_test').firestore();
    await assertFails(setDoc(doc(db, 'customerReceipts', 'receipt_orphan'), {
      receiptNo: 'CR-ORPHAN', customerId: 'customer_test',
      saleId: 'sale_payment_test', amount: 40, createdBy: 'accounts_test'
    }));
  });

  it('denies reusing an existing immutable receipt to alter a sale balance directly', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'customerReceipts', 'existing'), {receiptNo:'CR-EXISTING', customerId:'customer_test', saleId:'sale_payment_test', amount:40, createdBy:'accounts_test'});
    });
    const db = testEnv.authenticatedContext('accounts_test').firestore();
    await assertSucceeds(getDoc(doc(db,'customerReceipts','existing')));
    await assertFails(updateDoc(doc(db,'sales','sale_payment_test'), {paidAmount:40,balanceDue:60,netBalanceDue:60,paymentStatus:'partial',lastReceiptId:'existing',updatedBy:'accounts_test'}));
    assert.equal((await getDoc(doc(db,'sales','sale_payment_test'))).data().paidAmount,0);
  });
});
