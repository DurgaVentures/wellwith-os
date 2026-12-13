import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOfflineSaleDocumentId,
  syncOfflineOrderRecords
} from '../src/services/offline/offlineOrderQueue.ts';

function makeOrder(id, createdAt, status = 'pending') {
  return {
    id,
    createdAt,
    createdByUid: 'offline-test-staff',
    channel: 'store',
    status,
    payload: { label: id },
    lastError: '',
    attempts: 0
  };
}

test('offline sale document IDs are stable and reject empty queue IDs', () => {
  assert.equal(getOfflineSaleDocumentId('queue-123'), 'offline_queue-123');
  assert.equal(getOfflineSaleDocumentId('queue-123'), getOfflineSaleDocumentId('queue-123'));
  assert.throws(() => getOfflineSaleDocumentId('  '), /queue ID is required/);
});

test('FIFO sync retries transient failures without allowing later orders to overtake', async () => {
  const queue = [makeOrder('first', '2026-12-13T08:00:00.000Z'), makeOrder('second', '2026-12-13T08:01:00.000Z')];
  const updates = [];
  const updateOrder = async (id, update) => {
    const order = queue.find(item => item.id === id);
    Object.assign(order, update);
    updates.push({ id, ...update });
  };
  const attempted = [];
  const firstPass = await syncOfflineOrderRecords(queue, updateOrder, async order => {
    attempted.push(order.id);
    if (order.id === 'second') throw new Error('temporary network interruption');
    return { saleId: getOfflineSaleDocumentId(order.id), invoiceNo: 'INV-TEST-000001' };
  }, () => true);

  assert.deepEqual(attempted, ['first', 'second']);
  assert.deepEqual(firstPass, { synced: 1, pending: 1, blocked: 0 });
  assert.equal(queue[0].status, 'synced');
  assert.equal(queue[1].status, 'pending');
  assert.equal(queue[1].attempts, 1);

  const secondPass = await syncOfflineOrderRecords(queue, updateOrder, async order => ({
    saleId: getOfflineSaleDocumentId(order.id),
    invoiceNo: 'INV-TEST-000002'
  }), () => true);
  assert.deepEqual(secondPass, { synced: 1, pending: 0, blocked: 0 });
  assert.equal(queue[1].status, 'synced');
  assert.equal(queue[1].invoiceNo, 'INV-TEST-000002');
});

test('permanent stock conflicts block the order and stop later queue entries', async () => {
  const queue = [makeOrder('blocked', '2026-12-13T08:02:00.000Z'), makeOrder('later', '2026-12-13T08:03:00.000Z')];
  const updateOrder = async (id, update) => Object.assign(queue.find(item => item.id === id), update);
  const result = await syncOfflineOrderRecords(queue, updateOrder, async order => {
    if (order.id === 'blocked') throw new Error('Insufficient stock for this product.');
    return { saleId: getOfflineSaleDocumentId(order.id), invoiceNo: 'INV-TEST-000003' };
  }, () => true);
  assert.deepEqual(result, { synced: 0, pending: 0, blocked: 1 });
  assert.equal(queue[0].status, 'blocked');
  assert.equal(queue[1].status, 'pending');
});

test('offline state leaves every queued order pending without attempting a sync', async () => {
  const queue = [makeOrder('offline', '2026-12-13T08:04:00.000Z')];
  let called = false;
  const result = await syncOfflineOrderRecords(queue, async () => {}, async () => {
    called = true;
    return { saleId: 'never', invoiceNo: 'never' };
  }, () => false);
  assert.deepEqual(result, { synced: 0, pending: 1, blocked: 0 });
  assert.equal(called, false);
  assert.equal(queue[0].status, 'pending');
});
