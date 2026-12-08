import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateSupplierPayment } from '../src/modules/suppliers/supplierPaymentAllocation.mjs';

const invoice = (id, dueDate, netBalanceDue, status = 'active') => ({
  id, purchaseNo: id, supplierInvoiceNo: id, invoiceDate: '2026-01-01', dueDate, netBalanceDue, status
});

test('allocates payment to earliest due invoice first across multiple invoices', () => {
  const invoices = [invoice('later', '2026-02-20', 500), invoice('earlier', '2026-01-20', 300)];
  const result = allocateSupplierPayment(invoices, 650);
  assert.deepEqual(result.allocations.map(x => [x.invoice.id, x.amount]), [['earlier', 300], ['later', 350]]);
  assert.equal(result.allocatedAmount, 650);
  assert.equal(result.remainingAmount, 0);
});

test('supports a partial payment against the oldest invoice', () => {
  const result = allocateSupplierPayment([invoice('one', '2026-01-01', 900)], 275.25);
  assert.equal(result.allocations[0].amount, 275.25);
  assert.equal(result.allocatedAmount, 275.25);
  assert.equal(result.remainingAmount, 0);
});

test('does not allocate more than invoice balances and exposes excess amount', () => {
  const result = allocateSupplierPayment([invoice('one', '2026-01-01', 100)], 150);
  assert.equal(result.allocatedAmount, 100);
  assert.equal(result.remainingAmount, 50);
});

test('ignores paid, inactive and credit-balance invoices', () => {
  const result = allocateSupplierPayment([
    invoice('paid', '2026-01-01', 0),
    invoice('cancelled', '2026-01-02', 500, 'cancelled'),
    invoice('credit', '2026-01-03', -20)
  ], 100);
  assert.deepEqual(result.allocations, []);
  assert.equal(result.remainingAmount, 100);
});

test('returns an empty plan for zero, negative or invalid payment amounts', () => {
  for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = allocateSupplierPayment([invoice('one', '2026-01-01', 100)], amount);
    assert.deepEqual(result, { allocations: [], allocatedAmount: 0, remainingAmount: 0 });
  }
});

test('rounds allocations to paise', () => {
  const result = allocateSupplierPayment([invoice('one', '2026-01-01', 10.335)], 10.33);
  assert.equal(result.allocatedAmount, 10.33);
  assert.equal(result.allocations[0].amount, 10.33);
});
