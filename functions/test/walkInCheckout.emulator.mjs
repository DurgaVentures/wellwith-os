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
  paymentConfirmed: true,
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

const customer = { id: 'saved', mobile: '9000000001' };
const shipping = {
  address: 'Test street',
  city: 'Test city',
  state: 'Kerala',
  pincode: '600001',
  postOffice: 'Test PO',
};
const buyer = {
  status: 'active',
  name: 'Synthetic',
  mobile: '+91' + customer.mobile,
  mobileNormalized: customer.mobile,
  totalOrders: 7,
  type: 'retail',
  gstin: 'TEST',
  state: 'Karnataka',
  stateCode: '29',
  acquisitionChannel: 'store',
  billingAddress: 'Original',
};
const invoice = async (data, uid) => read('sales/' + (await run(data, uid)).saleId);
const online = () => ({
  ...order(),
  channel: 'online',
  customer,
  shipping,
  lines: [{ ...line, expectedPaise: 23600 }],
});
const tender = (method, paise, reference = '') => ({ method, paise, reference });
const split = () => ({
  ...order(),
  paymentMode: 'Split',
  tenders: [tender('Cash', 4000), tender('UPI', 7800, ' ref ')],
});
const exhibition = () => ({
  ...order(),
  customer,
  channel: 'exhibition',
  eventId: 'show',
  lines: [{ ...line, productId: 'empty' }],
});
const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);

test('paid methods require confirmation, enabled settings and online verification for electronic payments', async () => {
  await set('customers/saved', buyer);
  await set('products/p', { ...product, onlinePrice: 236, b2bPrice: 59 });
  for (const c of ['posStockBatches', 'inventoryBatches'])
    await set(c + '/extra', { productId: 'p', expiryDate: '2099-12-31', remainingQty: 30, status: 'active' });
  for (const data of [
    { ...order(), paymentConfirmed: false },
    { ...order(), paymentMode: 'UPI', offline: true },
    { ...order(), paymentMode: 'COD' },
    { ...online(), shipping: { ...shipping, postOffice: '' } },
    { ...order(), paymentMode: 'Credit', customer, dueDate: '2026-02-30' },
  ])
    await assert.rejects(run(data), { code: 'invalid-argument' });
  await assert.rejects(run({ ...order(), paymentMode: 'Cheque' }), { code: 'failed-precondition' });
  await set('businessSettings/invoice', {
    paymentMethods: ['Cheque', 'Credit', 'Card', 'Cash', 'UPI', 'Bank transfer'],
  });
  for (const paymentMode of ['Cheque', 'Card', 'UPI', 'Bank transfer']) {
    const sale = await invoice({ ...order(), paymentMode });
    assert.equal(sale.paymentStatus, 'paid');
    assert.equal(sale.paidAmount, 118);
    assert.equal(sale.balanceDue, 0);
  }
});

test('split requires two to four positive paid tenders totalling the exact server price', async () => {
  for (const tenders of [
    [tender('Cash', 11800)],
    Array(5).fill(tender('Cash', 2360)),
    [tender('Cash', 0), tender('UPI', 11800)],
    [tender('Credit', 5900), tender('Card', 5900)],
    [tender('Cash', 1.5), tender('UPI', 11798.5)],
  ])
    await assert.rejects(run({ ...split(), tenders }), { code: 'invalid-argument' });
  await assert.rejects(run({ ...split(), tenders: [tender('Cash', 1), tender('UPI', 11798)] }), {
    code: 'failed-precondition',
  });
  assert.deepEqual((await invoice(split())).paymentBreakdown, [
    { method: 'Cash', amount: 40 },
    { method: 'UPI', amount: 78, reference: 'ref' },
  ]);
  const sale = await invoice({
    ...split(),
    tenders: ['UPI', 'Bank transfer', 'Cash', 'Card'].map((m) => tender(m, 2950)),
  });
  assert.equal(sale.paymentBreakdown.length, 4);
});

test('credit fails for stale or duplicate identity, missing customer and past date; offline retry increments history once', async () => {
  const data = {
    ...order(),
    paymentMode: 'Credit',
    customer,
    dueDate: today,
    paymentConfirmed: false,
    offline: true,
  };
  for (const patch of [
    { customer: { ...customer, id: 'missing' } },
    { customer: { ...customer, mobile: '9000000002' } },
    { dueDate: yesterday },
  ])
    await assert.rejects(run({ ...data, ...patch }), { code: 'failed-precondition' });
  await set('customers/duplicate', buyer);
  await assert.rejects(run(data), { code: 'failed-precondition' });
  await set('customers/duplicate', { ...buyer, mobile: '9000000002', mobileNormalized: '9000000002' });
  await set('businessSettings/crmAssignment', {
    enabled: true,
    defaultAssigneeUid: 'phone',
    defaultAssigneeName: 'Test',
  });
  const sale = await invoice(data);
  assert.equal(sale.paymentStatus, 'unpaid');
  assert.equal(sale.balanceDue, 118);
  assert.equal(sale.dueDate, today);
  assert.equal(sale.customerGstin, 'TEST');
  await run(data);
  const master = await read('customers/saved');
  assert.equal(master.totalOrders, 8);
  for (const key of Object.keys(buyer).filter((k) => k !== 'totalOrders'))
    assert.equal(master[key], buyer[key]);
  const lead = await read('leads/pos_mobile_' + customer.mobile);
  assert.equal(lead.assignedToUid, 'phone');
  assert.equal(lead.customerId, customer.id);
});

test('online COD uses shipping state and channel price, preserving customer master and existing lead', async () => {
  const data = { ...online(), paymentMode: 'COD', offline: true, paymentConfirmed: false };
  const before = await read('leads/pos_mobile_' + customer.mobile);
  const sale = await invoice(data);
  assert.equal(sale.paymentStatus, 'unpaid');
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.balanceDue, 236);
  assert.equal(sale.gstSnapshot.igst, 36);
  assert.equal(sale.items[0].gstSnapshot.cgst, 0);
  assert.equal(sale.shippingPostOffice, shipping.postOffice);
  await run(data);
  assert.equal((await read('customers/saved')).state, 'Karnataka');
  assert.equal((await read('customers/saved')).totalOrders, 9);
  assert.deepEqual(await read('leads/pos_mobile_' + customer.mobile), before);
});

test('B2B backdate uses wholesale price and keeps issue date separate', async () => {
  const sale = await invoice({
    ...order(),
    channel: 'b2b',
    customer,
    lines: [{ ...line, expectedPaise: 5900 }],
    saleDate: yesterday,
    saleDateReason: 'Test',
  });
  assert.equal(sale.total, 59);
  assert.equal(sale.saleDateBackdated, true);
  assert.equal(sale.invoiceIssueDate, today);
  assert.equal(sale.saleDateReason, 'Test');
  assert.match(sale.invoiceNo, /^B2B-/);
});

test('assigned telecaller converts open lead atomically, competing request cannot bill it again', async () => {
  const data = { ...online(), leadId: 'opportunity' };
  const lead = {
    customerId: customer.id,
    mobile: customer.mobile,
    stage: 'contacted',
    assignedToUid: 'boss',
    assignedTo: 'Test',
    campaignId: 'camp',
  };
  await set('leads/opportunity', lead);
  await assert.rejects(run(data, 'phone'), { code: 'permission-denied' });
  await assert.rejects(run(data, 'staff'), { code: 'permission-denied' });
  await set('leads/opportunity', { ...lead, assignedToUid: 'phone' });
  await assert.rejects(run({ ...data, lines: [{ ...data.lines[0], quantity: 999 }] }, 'phone'), {
    code: 'failed-precondition',
  });
  assert.equal((await read('leads/opportunity')).stage, 'contacted');
  const duplicate = { ...data, requestId: randomUUID() };
  const results = await Promise.allSettled([run(data, 'phone'), run(duplicate, 'phone')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const sale = await read('sales/crm_opportunity');
  assert.equal(sale.sourceLeadCampaignId, 'camp');
  assert.equal(sale.sourceLeadAssignedToUid, 'phone');
  assert.deepEqual((await read('leads/opportunity')).convertedInvoiceNos, [sale.invoiceNo]);
  assert.equal((await read('leads/opportunity')).stage, 'converted');
});

test('post-commit conversion failure returns a warning, retry repairs once without rebilling', async (t) => {
  const data = exhibition();
  await assert.rejects(run({ ...data, saleDate: yesterday }), { code: 'failed-precondition' });
  const original = db.runTransaction.bind(db);
  let calls = 0;
  const mock = t.mock.method(db, 'runTransaction', (cb) =>
    ++calls === 2 ? Promise.reject(new Error('CRM unavailable')) : original(cb),
  );
  const result = await run(data);
  mock.mock.restore();
  assert.match(result.warning, /Sale succeeded/);
  const sale = await read('sales/' + result.saleId);
  assert.equal(sale.stockFulfilmentStatus, 'shortage_pending');
  assert.equal(sale.crmFollowUp.assignedToUid, 'phone');
  const total = await count('sales');
  assert.equal((await run(data)).warning, undefined);
  await run(data);
  assert.equal(await count('sales'), total);
  const path = 'leads/exh_show_saved';
  assert.equal((await read(path)).estimatedValue, 118);
  const next = await run(exhibition());
  const converted = await read(path);
  assert.deepEqual(converted.convertedInvoiceNos, [result.invoiceNo, next.invoiceNo]);
  assert.equal(converted.estimatedValue, 236);
  await run(data);
  assert.equal((await read(path)).latestSaleId, next.saleId);
});

test('explicit queue provenance keeps original staff separate from sync actor across retries', async () => {
  const data = { ...order(), offline: true, queuedByUid: 'boss' };
  await assert.rejects(run({ ...data, queuedByUid: 'missing' }), { code: 'failed-precondition' });
  const first = await run(data);
  const sale = await read('sales/' + first.saleId);
  assert.equal(sale.offlineQueuedByUid, 'boss');
  assert.equal(sale.createdBy, 'staff');
  assert.deepEqual(await run(data, 'boss'), first);
  await assert.rejects(run({ ...data, queuedByUid: 'staff' }), { code: 'failed-precondition' });
  await assert.rejects(run(data, 'former'), { code: 'permission-denied' });
});

test('recognize matching legacy offline invoice without allocating or changing stock', async () => {
  const data = { ...order(), offline: true, queuedByUid: 'boss' };
  const saleId = 'offline_' + data.requestId;
  await set('sales/' + saleId, {
    channel: 'store',
    offlineQueueId: data.requestId,
    offlineQueuedByUid: 'boss',
    invoiceNo: 'legacy',
    saleDate: today,
    status: 'completed',
    paymentMode: 'Cash',
    items: [{ productId: 'p', quantity: 1, saleUnit: 'pack', unitPrice: 118 }],
  });
  const before = await count('inventoryMovements');
  assert.deepEqual(await run(data), { saleId, invoiceNo: 'legacy' });
  await assert.rejects(run({ ...data, lines: [{ ...line, quantity: 2 }] }), { code: 'failed-precondition' });
  assert.equal(await count('inventoryMovements'), before);
  assert.equal(await read('posCheckoutReceipts/' + data.requestId), undefined);
});
