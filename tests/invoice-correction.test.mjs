import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertCorrectable, canCorrectInvoice } from '../src/modules/sales/invoiceCorrection.ts';

const sale = {
  status: 'completed', channel: 'store', invoiceNo: 'INV/1',
  items: [{ productId: 'tea', quantity: 2, unitPrice: 50 }]
};

test('only management enters correction mode', () => {
  for (const role of ['owner', 'manager', 'super_admin']) assert.ok(canCorrectInvoice(role));
  for (const role of ['cashier', 'telecaller', '', 'unknown']) assert.ok(!canCorrectInvoice(role));
});

test('reject unsafe invoices at open and on transaction reread', () => {
  assert.doesNotThrow(() => assertCorrectable(sale));
  for (const change of [
    { invoiceNo: '' }, { status: 'void' }, { channel: 'unknown' },
    { lastSalesReturnId: 'r' }, { lastCreditNoteId: 'c' }, { taxLocked: true },
    { irn: 'issued' }, { gstFiled: true }, { sourceLeadId: 'lead' }, { appOrderId: 'order' },
    { stockFulfilmentStatus: 'shortage_pending' }, { stockShortageLines: [{}] },
    { items: [] }, { items: [...sale.items, ...sale.items] },
    { items: [{ ...sale.items[0], quantity: NaN }] }
  ]) assert.throws(() => assertCorrectable({ ...sale, ...change }));
});
