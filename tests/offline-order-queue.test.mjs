import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueueOfflineOrder,
  getOfflineOrderQueue,
  getOfflineSaleDocumentId,
  syncOfflineOrderQueue
} from '../src/services/offline/offlineOrderQueue.ts';

test('offline sale document IDs are stable and reject empty queue IDs', () => {
  assert.equal(getOfflineSaleDocumentId('queue-123'), 'offline_queue-123');
  assert.equal(getOfflineSaleDocumentId('queue-123'), getOfflineSaleDocumentId('queue-123'));
  assert.throws(() => getOfflineSaleDocumentId('  '), /queue ID is required/);
});

test('IndexedDB queue preserves FIFO order and retries transient failures without skipping later orders', async () => {
  assert.ok(typeof indexedDB !== 'undefined', 'Node runtime must provide IndexedDB for this test');
  const first = await enqueueOfflineOrder({
    createdByUid: 'offline-test-staff',
    channel: 'store',
    payload: { label: 'first' },
    now: new Date('2026-12-13T08:00:00.000Z')
  });
  const second = await enqueueOfflineOrder({
    createdByUid: 'offline-test-staff',
    channel: 'store',
    payload: { label: 'second' },
    now: new Date('2026-12-13T08:01:00.000Z')
  });
  const initial = await getOfflineOrderQueue();
  assert.deepEqual(
    initial.filter(order => order.id === first.id || order.id === second.id).map(order => order.id),
    [first.id, second.id]
  );

  const firstAttempts: string[] = [];
  const firstPass = await syncOfflineOrderQueue(async order => {
    firstAttempts.push(order.id);
    if (order.id === second.id) throw new Error('temporary network interruption');
    return { saleId: getOfflineSaleDocumentId(order.id), invoiceNo: 'INV-TEST-000001' };
  }, () => true);

  assert.deepEqual(firstAttempts, [first.id, second.id]);
  assert.equal(firstPass.synced, 1);
  assert.equal(firstPass.pending, 1);
  const afterFailure = await getOfflineOrderQueue();
  assert.equal(afterFailure.find(order => order.id === first.id)?.status, 'synced');
  assert.equal(afterFailure.find(order => order.id === second.id)?.status, 'pending');

  const secondPass = await syncOfflineOrderQueue(async order => ({
    saleId: getOfflineSaleDocumentId(order.id),
    invoiceNo: order.id === second.id ? 'INV-TEST-000002' : 'INV-TEST-000001'
  }), () => true);
  assert.equal(secondPass.synced, 1);
  assert.equal((await getOfflineOrderQueue()).find(order => order.id === second.id)?.status, 'synced');
});

test('permanent stock conflicts are blocked and prevent later queue entries from overtaking them', async () => {
  const blocked = await enqueueOfflineOrder({
    createdByUid: 'offline-test-staff',
    channel: 'store',
    payload: { label: 'blocked' },
    now: new Date('2026-12-13T08:02:00.000Z')
  });
  const later = await enqueueOfflineOrder({
    createdByUid: 'offline-test-staff',
    channel: 'store',
    payload: { label: 'later' },
    now: new Date('2026-12-13T08:03:00.000Z')
  });
  const result = await syncOfflineOrderQueue(async order => {
    if (order.id === blocked.id) throw new Error('Insufficient stock for this product.');
    return { saleId: getOfflineSaleDocumentId(order.id), invoiceNo: 'INV-TEST-000003' };
  }, () => true);
  assert.equal(result.blocked, 1);
  const queue = await getOfflineOrderQueue();
  assert.equal(queue.find(order => order.id === blocked.id)?.status, 'blocked');
  assert.equal(queue.find(order => order.id === later.id)?.status, 'pending');
});
