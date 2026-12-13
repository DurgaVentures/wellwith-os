import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateReservedStock } from '../src/services/offline/offlineOutbox.ts';

const batches = () => [
  { batchId: 'later', productId: 'juice', batchNo: 'B-2', expiryDate: '2027-12-31', receivedDate: '2026-12-01', allocatedQty: 8, remainingQty: 8 },
  { batchId: 'earlier', productId: 'juice', batchNo: 'B-1', expiryDate: '2027-06-30', receivedDate: '2026-11-01', allocatedQty: 5, remainingQty: 5 },
  { batchId: 'other', productId: 'tea', batchNo: 'T-1', expiryDate: '2027-01-01', receivedDate: '2026-11-01', allocatedQty: 3, remainingQty: 3 }
];

test('allocates reserved stock FEFO and never changes the source snapshot', () => {
  const source = batches();
  const result = allocateReservedStock(source, [{ productId: 'juice', quantity: 7 }]);
  assert.deepEqual(result.allocations, [
    { batchId: 'earlier', productId: 'juice', quantity: 5, batchNo: 'B-1' },
    { batchId: 'later', productId: 'juice', quantity: 2, batchNo: 'B-2' }
  ]);
  assert.equal(result.batches.find(batch => batch.batchId === 'earlier').remainingQty, 0);
  assert.equal(result.batches.find(batch => batch.batchId === 'later').remainingQty, 6);
  assert.equal(source.find(batch => batch.batchId === 'earlier').remainingQty, 5);
});

test('aggregates duplicate product requirements before allocating', () => {
  const result = allocateReservedStock(batches(), [
    { productId: 'juice', quantity: 2 },
    { productId: 'juice', quantity: 4 }
  ]);
  assert.equal(result.allocations.reduce((sum, item) => sum + item.quantity, 0), 6);
});

test('rejects overselling beyond this device reservation', () => {
  assert.throws(
    () => allocateReservedStock(batches(), [{ productId: 'juice', quantity: 14 }]),
    /Insufficient device-reserved stock/
  );
});

test('rejects invalid stock requirements', () => {
  assert.throws(
    () => allocateReservedStock(batches(), [{ productId: 'juice', quantity: 0 }]),
    /positive quantity/
  );
});
