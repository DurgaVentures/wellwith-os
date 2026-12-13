import test from 'node:test';
import assert from 'node:assert/strict';
import { planOfflineDeviceReservations } from '../src/services/offline/reservationPlanner.ts';

const stockBatches = [
  { batchId: 'juice-exp-early', productId: 'juice', batchNo: 'J-1', expiryDate: '2027-03-31', receivedDate: '2026-10-01', remainingQty: 12 },
  { batchId: 'juice-exp-late', productId: 'juice', batchNo: 'J-2', expiryDate: '2027-12-31', receivedDate: '2026-11-01', remainingQty: 20 },
  { batchId: 'tea-one', productId: 'tea', batchNo: 'T-1', expiryDate: '2027-06-30', receivedDate: '2026-10-15', remainingQty: 10 }
];
const requests = [
  { deviceId: 'terminal-a', preparedByUid: 'staff-a', invoiceCount: 50, stockRequirements: [{ productId: 'juice', quantity: 10 }, { productId: 'tea', quantity: 4 }] },
  { deviceId: 'terminal-b', preparedByUid: 'staff-b', invoiceCount: 40, stockRequirements: [{ productId: 'juice', quantity: 15 }, { productId: 'tea', quantity: 3 }] }
];

test('plans non-overlapping invoice ranges and independent device stock allocations', () => {
  const plan = planOfflineDeviceReservations({ stockBatches, alreadyReservedByBatch: {}, currentLastInvoiceNumber: 120, requests });
  assert.deepEqual(plan.devices.map(device => [device.firstSequenceNumber, device.lastSequenceNumber]), [[121, 170], [171, 210]]);
  assert.equal(plan.firstSequenceNumber, 121);
  assert.equal(plan.lastSequenceNumber, 210);
  const usedByBatch = new Map();
  for (const device of plan.devices) {
    const seenInDevice = new Set();
    for (const batch of device.batches) {
      assert.equal(seenInDevice.has(batch.batchId), false, 'a batch appears only once per device');
      seenInDevice.add(batch.batchId);
      usedByBatch.set(batch.batchId, (usedByBatch.get(batch.batchId) ?? 0) + batch.allocatedQty);
    }
  }
  for (const [batchId, allocated] of usedByBatch) {
    const source = stockBatches.find(batch => batch.batchId === batchId);
    assert.ok(allocated <= source.remainingQty, 'combined terminal allocations cannot exceed physical stock');
  }
  assert.equal(plan.devices[0].batches.reduce((sum, batch) => sum + batch.allocatedQty, 0), 14);
  assert.equal(plan.devices[1].batches.reduce((sum, batch) => sum + batch.allocatedQty, 0), 18);
});

test('subtracts stock already reserved by other terminals', () => {
  const plan = planOfflineDeviceReservations({
    stockBatches,
    alreadyReservedByBatch: { 'juice-exp-early': 8 },
    currentLastInvoiceNumber: 0,
    requests: [
      { ...requests[0], stockRequirements: [{ productId: 'juice', quantity: 4 }] },
      { ...requests[1], stockRequirements: [{ productId: 'juice', quantity: 4 }] }
    ]
  });
  assert.equal(plan.devices[0].batches[0].batchId, 'juice-exp-early');
  assert.equal(plan.devices[0].batches[0].allocatedQty, 4);
  assert.equal(plan.devices[1].batches[0].batchId, 'juice-exp-late');
  assert.equal(plan.devices[1].batches[0].allocatedQty, 4);
});

test('rejects insufficient stock rather than over-allocating a device', () => {
  assert.throws(
    () => planOfflineDeviceReservations({
      stockBatches,
      alreadyReservedByBatch: {},
      currentLastInvoiceNumber: 0,
      requests: [
        { ...requests[0], stockRequirements: [{ productId: 'juice', quantity: 20 }] },
        { ...requests[1], stockRequirements: [{ productId: 'juice', quantity: 20 }] }
      ]
    }),
    /Not enough unreserved stock/
  );
});

test('requires exactly two distinct devices and bounded invoice ranges', () => {
  assert.throws(
    () => planOfflineDeviceReservations({ stockBatches, alreadyReservedByBatch: {}, currentLastInvoiceNumber: 0, requests: [requests[0]] }),
    /exactly two terminals/
  );
  assert.throws(
    () => planOfflineDeviceReservations({ stockBatches, alreadyReservedByBatch: {}, currentLastInvoiceNumber: 0, requests: [requests[0], { ...requests[1], deviceId: 'terminal-a' }] }),
    /same device/
  );
  assert.throws(
    () => planOfflineDeviceReservations({ stockBatches, alreadyReservedByBatch: {}, currentLastInvoiceNumber: 0, requests: [requests[0], { ...requests[1], invoiceCount: 501 }] }),
    /between 1 and 500/
  );
});
