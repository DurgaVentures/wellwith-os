import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { walkInCheckout } from '../lib/pos/walkInCheckout.js';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8787');
initializeApp({ projectId: 'demo-pos-' + randomUUID().slice(0, 8) });
const db = getFirestore();
after(() => db.terminate());
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const set = (path, data) => db.doc(path).set(data);
const read = async (path) => (await db.doc(path).get()).data();
const count = async (path) => (await db.collection(path).get()).size;
const line = { productId: 'p', quantity: 1, saleUnit: 'pack', expectedPaise: 11800 };
const order = () => ({
  channel: 'store',
  eventId: null,
  saleDate: today,
  paymentMode: 'Cash',
  offline: false,
  requestId: randomUUID(),
  lines: [line],
});
const run = (data, uid = 'staff') => walkInCheckout.run({ data, auth: uid ? { uid } : undefined });
const product = {
  status: 'active',
  sku: 'sku',
  name: 'Test',
  retailPrice: 118,
  piecePrice: 29.5,
  piecesPerPack: 4,
  gstRate: 18,
  purchaseCost: 50,
};
await set('products/p', product);
await set('products/empty', product);
for (const [uid, role, status] of [
  ['staff', 'cashier', 'active'],
  ['boss', 'owner', 'active'],
  ['former', 'cashier', 'inactive'],
  ['phone', 'telecaller', 'active'],
])
  await set('users/' + uid, { role, status });
for (const [id, expiryDate, remainingQty] of [
  ['a', '2099-01-01', 10],
  ['z', '2098-01-01', 1],
  ['old', '2001-01-01', 3],
])
  for (const c of ['inventoryBatches', 'posStockBatches'])
    await set(c + '/' + id, { productId: 'p', expiryDate, remainingQty, status: 'active' });

test('reject anonymous, inactive, absent and online-only staff', async () => {
  await assert.rejects(run(order(), ''), { code: 'unauthenticated' });
  for (const uid of ['former', 'missing', 'phone'])
    await assert.rejects(run(order(), uid), { code: 'permission-denied' });
});
test('reject forged, duplicate, malformed and stale inputs before first allocation', async () => {
  for (const patch of [
    { total: 1 },
    { paymentMode: 'Credit' },
    { lines: [line, line] },
    { lines: [{ ...line, quantity: -1 }] },
    { lines: [{ ...line, productId: 'x/y' }] },
  ])
    await assert.rejects(run({ ...order(), ...patch }), { code: 'invalid-argument' });
  for (const patch of [{ saleDate: '2000-01-01' }, { lines: [{ ...line, expectedPaise: 1 }] }])
    await assert.rejects(run({ ...order(), ...patch }), { code: 'failed-precondition' });
  assert.equal(await count('invoiceSequences'), 0);
});
test('concurrent offline retry, FEFO across batches, pieces, inclusive tax and actor binding', async () => {
  const data = {
    ...order(),
    offline: true,
    lines: [{ ...line, saleUnit: 'piece', quantity: 6, expectedPaise: 2950 }],
  };
  const [a, b] = await Promise.all([run(data), run(data)]);
  assert.deepEqual(a, b);
  assert.equal(a.saleId, 'offline_' + data.requestId);
  assert.match(a.invoiceNo, /^INV-\d{4}-\d{2}\/000001$/);
  const sale = await read('sales/' + a.saleId);
  assert.equal(sale.total, 177);
  assert.equal(sale.gstSnapshot.cgst, 13.5);
  for (const c of ['inventoryBatches', 'posStockBatches']) {
    assert.equal((await read(c + '/z')).remainingQty, 0);
    assert.equal((await read(c + '/a')).remainingQty, 9.5);
    assert.equal((await read(c + '/old')).remainingQty, 3);
  }
  assert.equal(await count('inventoryMovements'), 2);
  await assert.rejects(run(data, 'boss'), { code: 'failed-precondition' });
  await assert.rejects(run({ ...data, lines: [line] }), { code: 'failed-precondition' });
});
test('concurrent cashiers get consecutive invoices and both deductions', async () => {
  const results = await Promise.all([run(order()), run(order(), 'boss')]);
  assert.deepEqual(results.map((r) => r.invoiceNo.slice(-6)).sort(), ['000002', '000003']);
  assert.equal((await read('inventoryBatches/a')).remainingQty, 7.5);
});
test('second line shortage and projection drift leave every collection unchanged', async () => {
  const snapshot = () =>
    Promise.all(
      [
        'sales',
        'inventoryMovements',
        'posCheckoutReceipts',
        'invoiceSequences',
        'inventoryBatches',
        'posStockBatches',
      ].map(async (c) => (await db.collection(c).get()).docs.map((d) => d.data())),
    );
  const before = await snapshot();
  await assert.rejects(run({ ...order(), lines: [line, { ...line, productId: 'empty' }] }), {
    code: 'failed-precondition',
  });
  assert.deepEqual(await snapshot(), before);
  await db.doc('posStockBatches/a').update({ remainingQty: 10 });
  const drift = await snapshot();
  await assert.rejects(run(order()), { code: 'failed-precondition' });
  assert.deepEqual(await snapshot(), drift);
  await db.doc('posStockBatches/a').update({ remainingQty: 7.5 });
});
test('only a current exhibition can record pending zero-stock fulfilment', async () => {
  const data = {
    ...order(),
    channel: 'exhibition',
    eventId: 'show',
    lines: [{ ...line, productId: 'empty' }],
  };
  await assert.rejects(run(data), { code: 'failed-precondition' });
  await set('exhibitionEvents/show', {
    status: 'active',
    eventName: 'Test',
    startDate: today,
    endDate: today,
    state: 'Karnataka',
    city: 'Test',
    venue: 'Test',
    pincode: '000000',
  });
  const result = await run(data);
  const sale = await read('sales/' + result.saleId);
  assert.equal(sale.stockFulfilmentStatus, 'shortage_pending');
  assert.deepEqual(sale.stockShortageLines, [{ productId: 'empty', quantity: 1 }]);
  assert.equal(await count('inventoryMovements'), 4);
});
test('lagging counter blocks further sales', async () => {
  const counter = (await db.collection('invoiceSequences').where('series', '==', 'store').get()).docs[0];
  await counter.ref.update({ lastNumber: 1 });
  await assert.rejects(run(order()), { code: 'failed-precondition' });
  assert.equal(await count('sales'), 4);
});

test('abort after staging the sale, movements, receipt and counter rolls everything back', async (t) => {
  const counter = (await db.collection('invoiceSequences').where('series', '==', 'store').get()).docs[0];
  await counter.ref.update({ lastNumber: 3 });
  const original = db.runTransaction.bind(db);
  const data = order();
  t.mock.method(db, 'runTransaction', (callback) =>
    original(async (tx) => {
      const result = await callback(tx);
      assert.equal(result.saleId, 'pos_' + data.requestId);
      throw new Error('simulated abort');
    }),
  );
  await assert.rejects(run(data), /simulated abort/);
  assert.equal(await read('sales/pos_' + data.requestId), undefined);
  assert.equal(await read('posCheckoutReceipts/' + data.requestId), undefined);
  assert.equal((await counter.ref.get()).get('lastNumber'), 3);
  assert.equal(await count('inventoryMovements'), 4);
  for (const c of ['inventoryBatches', 'posStockBatches'])
    assert.equal((await read(c + '/a')).remainingQty, 7.5);
});
