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
  // Reconcile a lost response without writing to sales or decrementing stock.
  assert.deepEqual(await run({ statusRequestId: data.requestId }), {status:'committed', saleId:a.saleId, invoiceNo:a.invoiceNo});
  assert.deepEqual(await run({ statusRequestId: data.requestId }, 'boss'), {status:'unknown'});
  assert.deepEqual(await run({ statusRequestId: randomUUID() }), {status:'unknown'});
  await assert.rejects(run({statusRequestId:data.requestId}, 'former'), {code:'permission-denied'});
  await assert.rejects(run({statusRequestId:data.requestId}, ''), {code:'unauthenticated'});
  await assert.rejects(run({statusRequestId:data.requestId, uid:'boss'}), {code:'invalid-argument'});
  assert.equal(await count('posCheckoutReceipts'), 1);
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
test('even a current exhibition rejects zero stock atomically and records only actual available stock', async () => {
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
  const before=await Promise.all(['sales','invoiceSequences','inventoryMovements','posCheckoutReceipts'].map(count));
  await assert.rejects(run(data), {code:'failed-precondition'});
  assert.deepEqual(await Promise.all(['sales','invoiceSequences','inventoryMovements','posCheckoutReceipts'].map(count)),before);
  for(const c of ['inventoryBatches','posStockBatches'])await set(c+'/expo-stock',{productId:'empty',status:'active',remainingQty:1});
  const result=await run(data),sale=await read('sales/'+result.saleId);
  assert.equal(sale.stockOverride,undefined);assert.equal(sale.stockFulfilmentStatus,undefined);
  assert.equal(await count('inventoryMovements'),5);
  assert.equal((await read('inventoryBatches/expo-stock')).remainingQty,0);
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
  assert.equal(await count('inventoryMovements'), 5);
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
  assert.equal(await read('leads/pos_mobile_' + customer.mobile), undefined);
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

test('exhibition checkout and repeat purchase retain invoice care but create no leads', async () => {
  const data = exhibition();
  await assert.rejects(run({ ...data, saleDate: yesterday }), { code: 'failed-precondition' });
  for(const c of ['inventoryBatches','posStockBatches'])await set(c+'/repeat-expo-stock',{productId:'empty',status:'active',remainingQty:2});
  const result = await run(data);
  assert.equal(result.warning, undefined);
  const sale = await read('sales/' + result.saleId);
  assert.equal(sale.stockFulfilmentStatus,undefined);assert.equal(sale.stockOverride,undefined);
  assert.equal(sale.crmFollowUp.assignedToUid, 'phone');
  const total = await count('sales');
  await run(data);assert.equal(await count('sales'), total);
  const path = 'leads/exh_show_saved';
  assert.equal(await read(path), undefined);
  await run(exhibition());assert.equal(await read(path), undefined);
  assert.equal(await read('leads/pos_mobile_' + customer.mobile), undefined);
});

test('new offline attribution cannot impersonate another operator; verified replay keeps the writer', async () => {
  const data = { ...order(), offline: true, queuedByUid: 'staff' };
  await assert.rejects(run({ ...data, queuedByUid: 'missing' }), { code: 'failed-precondition' });
  await assert.rejects(run({ ...data, queuedByUid: 'boss' }), { code: 'failed-precondition' });
  const first = await run(data);
  const sale = await read('sales/' + first.saleId);
  assert.equal(sale.offlineQueuedByUid, 'staff');
  assert.equal(sale.createdBy, 'staff');
  await assert.rejects(run(data, 'boss'), /another operator/);
  assert.deepEqual(await run(data), first);
  await assert.rejects(run({ ...data, queuedByUid: 'boss' }), { code: 'failed-precondition' });
  await assert.rejects(run(data, 'former'), { code: 'permission-denied' });
});

test('recognize matching legacy offline invoice without allocating or changing stock', async () => {
  const data = { ...order(), offline: true, queuedByUid: 'boss' };
  const saleId = 'offline_' + data.requestId;
  await set('sales/' + saleId, {
    channel: 'store',
    offlineQueueId: data.requestId,
    offlineQueuedByUid: 'boss',
    createdBy: 'boss',
    invoiceNo: 'legacy',
    saleDate: today,
    status: 'completed',
    paymentMode: 'Cash',
    items: [{ productId: 'p', quantity: 1, saleUnit: 'pack', unitPrice: 118 }],
  });
  const before = await count('inventoryMovements');
  await assert.rejects(run(data), /another operator/);
  assert.deepEqual(await run(data, 'boss'), { saleId, invoiceNo: 'legacy' });
  await assert.rejects(run({ ...data, lines: [{ ...line, quantity: 2 }] }, 'boss'), {
    code: 'failed-precondition',
  });
  assert.equal(await count('inventoryMovements'), before);
  assert.equal(await read('posCheckoutReceipts/' + data.requestId), undefined);
});

const newBuyer = (mobile) => ({
  id: 'mobile_' + mobile,
  mobile,
  name: 'Synthetic Buyer',
  alternateMobile: '',
});
const batchPair = async (id, fields) => {
  for (const path of ['inventoryBatches/', 'posStockBatches/'])
    await set(path + id, { status: 'active', ...fields });
};
test('concurrent new buyer sales create one canonical profile and preserve original acquisition', async () => {
  const customer = newBuyer('9000000003');
  const data = { ...order(), customer };
  await assert.rejects(run({ ...data, customer: { ...customer, id: 'saved' } }), {
    code: 'invalid-argument',
  });
  await assert.rejects(run({ ...data, paymentMode: 'Credit', dueDate: today }), { code: 'invalid-argument' });
  await Promise.all([run(data), run({ ...data, requestId: randomUUID() })]);
  const master = await read('customers/' + customer.id);
  assert.equal(master.totalOrders, 2);
  assert.equal(master.mobileNormalized, customer.mobile);
  assert.equal(master.acquisitionChannel, 'store');
  assert.equal(await read('leads/pos_mobile_' + customer.mobile), undefined);
  await assert.rejects(run({ ...order(), customer: { ...customer, name: 'Impostor' } }), {
    code: 'failed-precondition',
  });
});

test('reject legacy alias and roll back new customer, lead and stock on a later line shortage', async () => {
  const customer = newBuyer('9000000004');
  await set('customers/legacy', { name: 'Test', mobile: '+91 ' + customer.mobile, status: 'active' });
  await assert.rejects(run({ ...order(), customer }), { code: 'failed-precondition' });
  const fresh = newBuyer('9000000005');
  const data = { ...order(), customer: fresh, lines: [line, { ...line, productId: 'empty' }] };
  const before = await count('inventoryMovements');
  await assert.rejects(run(data), { code: 'failed-precondition' });
  assert.equal(await read('customers/' + fresh.id), undefined);
  assert.equal(await read('leads/pos_mobile_' + fresh.mobile), undefined);
  assert.equal(await count('inventoryMovements'), before);
});

test('unlinked assigned lead becomes linked to the canonical buyer only on successful conversion', async () => {
  const customer = newBuyer('9000000006');
  const data = { ...online(), customer, leadId: 'unlinked' };
  await set('leads/unlinked', { stage: 'new', assignedToUid: 'phone', mobile: '9000000007' });
  await assert.rejects(run(data, 'phone'), { code: 'failed-precondition' });
  assert.equal(await read('customers/' + customer.id), undefined);
  await set('leads/unlinked', { stage: 'new', assignedToUid: 'phone', mobile: customer.mobile });
  const sale = await invoice(data, 'phone');
  assert.equal(sale.customerId, customer.id);
  assert.equal((await read('leads/unlinked')).customerId, customer.id);
  assert.equal((await read('customers/' + customer.id)).shippingAddress, shipping.address);
});

test('final selling price is distinct from master price and intentional free items consume stock', async () => {
  const custom = (patch) => ({ ...order(), lines: [{ ...line, ...patch }] });
  for (const patch of [
    { finalPaise: 0 },
    { isFree: 'true' },
    { isFree: true, finalPaise: 20 },
    { finalPaise: 1.2 },
    { discount: 25 },
    { finalPaise: 1000000001 },
  ])
    await assert.rejects(run(custom(patch)), { code: 'invalid-argument' });
  await assert.rejects(run(custom({ expectedPaise: 1, finalPaise: 5900 })), { code: 'failed-precondition' });
  await assert.rejects(run(custom({ isFree: true }), 'former'), { code: 'permission-denied' });
  const paid = await invoice(custom({ finalPaise: 5900 }));
  assert.equal(paid.items[0].masterUnitPrice, 118);
  assert.equal(paid.items[0].unitPrice, 59);
  assert.equal(paid.gstSnapshot.totalTax, 9);
  const before = await count('inventoryMovements');
  const free = await invoice(custom({ isFree: true, finalPaise: 0 }));
  assert.equal(free.total, 0);
  assert.equal(free.items[0].lineType, 'free_item');
  assert.equal(free.items[0].costSnapshot.lineCost, 50);
  assert.equal(free.gstSnapshot.totalTax, 0);
  assert.equal(await count('inventoryMovements'), before + 1);
});

test('successive thirds and sixths exactly deplete packs and never leave sellable dust', async () => {
  for (const n of [3, 6]) {
    const productId = 'pieces' + n;
    await set('products/' + productId, { ...product, piecesPerPack: n });
    await batchPair(productId, { productId, remainingQty: 1 });
    const pieces = () => ({
      ...order(),
      lines: [{ productId, saleUnit: 'piece', quantity: 1, expectedPaise: 2950 }],
    });
    let used = 0;
    for (let i = 0; i < n; i++) used += Math.round((await invoice(pieces())).items[0].stockQuantity * 1e8);
    assert.equal(used, 1e8);
    for (const path of ['inventoryBatches/', 'posStockBatches/'])
      assert.equal((await read(path + productId)).remainingQty, 0);
    await assert.rejects(run(pieces()), { code: 'failed-precondition' });
  }
});

test('warehouse disagreement aborts and an event allocation cannot supply a different event', async () => {
  const productId = 'isolated';
  await set('products/' + productId, product);
  await batchPair('isolated', {
    productId,
    remainingQty: 2,
    warehouseType: 'exhibition',
    exhibitionId: 'another',
  });
  const data = { ...exhibition(), lines: [{ ...line, productId }] };
  await assert.rejects(run(data),{code:'failed-precondition'});
  assert.equal((await read('inventoryBatches/isolated')).remainingQty, 2);
  await db.doc('posStockBatches/isolated').update({ warehouseType: 'store' });
  await assert.rejects(run({ ...data, requestId: randomUUID() }), { code: 'failed-precondition' });
});

test('legacy exhibition fallback is disabled by a current event and retains next-day date policy with actual stock only', async () => {
  const customer = newBuyer('9000000008');
  const activeExhibition = {
    enabled: true,
    name: 'Legacy',
    venue: 'Hall',
    city: 'Test',
    state: 'Kerala',
    startDate: today,
    endDate: today,
  };
  await db.doc('businessSettings/invoice').update({ activeExhibition });
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const data = { ...exhibition(), customer, eventId: '', saleDate: tomorrow };
  await assert.rejects(run(data), { code: 'failed-precondition' });
  await db.doc('exhibitionEvents/show').update({ status: 'closed' });
  // Even with no currently active canonical event, an imported event owns its lifecycle.
  await set('exhibitionEvents/importedLegacy', { status:'closed', eventName:'  LEGACY  ', startDate:today, endDate:today, state:'Kerala' });
  const snapshot = async () => Promise.all(['sales','invoiceSequences','posCheckoutReceipts','inventoryBatches','posStockBatches','inventoryMovements','customers','leads'].map(async c => (await db.collection(c).get()).docs.map(d=>[d.id,d.data()])));
  const before = await snapshot();
  await assert.rejects(run(data), {code:'failed-precondition'});
  assert.deepEqual(await snapshot(), before);
  await db.doc('exhibitionEvents/importedLegacy').update({status:'planned'});
  await assert.rejects(run(data), {code:'failed-precondition'});
  assert.deepEqual(await snapshot(), before);
  // An unrelated canonical event (same name/start date but different end date)
  // must not retire a genuine unmatched legacy event.
  await db.doc('exhibitionEvents/importedLegacy').update({status:'closed', endDate:tomorrow});
  await assert.rejects(run(data),{code:'failed-precondition'});assert.deepEqual(await snapshot(),before);
  for(const c of ['inventoryBatches','posStockBatches'])await set(c+'/legacy-expo-stock',{productId:'empty',status:'active',remainingQty:1});
  const result = await run(data);
  assert.equal(result.warning, undefined);
  const sale = await read('sales/' + result.saleId);
  assert.equal(sale.exhibitionName, 'Legacy');
  assert.equal(sale.saleDate,tomorrow);assert.equal(sale.stockOverride,undefined);
  assert.equal(sale.stockFulfilmentStatus,undefined);
  assert.equal(sale.gstSnapshot.igst, 18);
  assert.equal(await read('leads/exh_legacy_' + today + '_' + customer.id), undefined);
  await db.doc('businessSettings/invoice').update({ 'activeExhibition.enabled': false });
  await assert.rejects(run({ ...data, requestId: randomUUID() }), { code: 'failed-precondition' });
});

test('sequence guard checks both printed invoices and metadata after prefix changes', async () => {
  const counter = (await db.collection('invoiceSequences').where('series', '==', 'store').get()).docs[0];
  const last = counter.get('lastNumber');
  const prefix = 'INV-' + counter.get('financialYear') + '/';
  const before = await count('inventoryMovements');
  const bad = async (fields) => {
    await set('sales/integrity', { channel: 'store', ...fields });
    await assert.rejects(run(order()), { code: 'failed-precondition' });
    assert.equal((await counter.ref.get()).get('lastNumber'), last);
    assert.equal(await count('inventoryMovements'), before);
  };
  await bad({ invoiceNo: prefix + String(last + 1).padStart(6, '0') });
  await bad({ invoiceNo: prefix + String(last + 20).padStart(6, '0') });
  for (const invoiceSequenceNumber of [last + 1, last + 2]) {
    await bad({ invoiceNo: 'OLD-000001', invoiceSequenceId: counter.id, invoiceSequenceNumber });
  }
  await set('sales/integrity', { channel: 'store', invoiceNo: 'OLD-000001' });
  const sale = await invoice(order());
  assert.equal(sale.invoiceSequenceNumber, last + 1);
});

test('inactive location cannot supply a sale; equivalent store aliases agree', async () => {
  const productId = 'warehouse';
  await set('products/warehouse', product);
  await batchPair(productId, { productId, remainingQty: 1, warehouseType: 'Physical Store' });
  await db.doc('posStockBatches/warehouse').update({ warehouseType: 'store' });
  const data = { ...order(), lines: [{ ...line, productId }] };
  const path = 'businessSettings/warehouseLocations';
  await set(path, { locations: { store: { status: 'inactive' } } });
  await assert.rejects(run(data), { code: 'failed-precondition' });
  await set(path, { locations: { store: { status: 'active' } } });
  assert.equal((await invoice(data)).items[0].stockQuantity, 1);
});

test('prefix collisions and oversized prefixes fail before allocation', async () => {
  const data = order();
  const path = 'businessSettings/invoice';
  for (const storeInvoicePrefix of ['onl-', 'ABCDEFGHIJKLM']) {
    await db.doc(path).update({ storeInvoicePrefix });
    await assert.rejects(run(data), { code: 'failed-precondition' });
    assert.equal(await read('sales/pos_' + data.requestId), undefined);
  }
  await db.doc(path).update({ storeInvoicePrefix: 'NEW-' });
  assert.match((await invoice(data)).invoiceNo, /^NEW-/);
});

test('two bounded probes with 1200 legacy B2B sales, no counter reset or invoice scan', async (t) => {
  const counter = (await db.collection('invoiceSequences').where('series', '==', 'b2b').get()).docs[0];
  const prefix = 'B2B-' + counter.get('financialYear') + '/';
  const last = counter.get('lastNumber');
  for (let page = 0; page < 4; page++) {
    const batch = db.batch();
    for (let i = 1; i <= 300; i++) {
      const n = last + page * 300 + i;
      batch.create(db.doc('sales/volume_' + n), {
        channel: 'b2b',
        invoiceNo: prefix + String(n).padStart(6, '0'),
        invoiceSequenceId: counter.id,
        invoiceSequenceNumber: n,
      });
    }
    await batch.commit();
  }
  await counter.ref.update({ lastNumber: last + 1200 });
  const reads = [];
  const original = db.runTransaction.bind(db);
  t.mock.method(db, 'runTransaction', (callback) =>
    original(async (tx) => {
      const get = tx.get.bind(tx);
      tx.get = async (ref) => {
        const result = await get(ref);
        if (result.docs) {
          // All query results together include the small product inventory fixture.
          reads.push(result.size);
        }
        return result;
      };
      return callback(tx);
    }),
  );
  const result = await invoice({ ...order(), channel: 'b2b', lines: [{ ...line, expectedPaise: 5900 }] });
  assert.equal(result.invoiceSequenceNumber, last + 1201);
  assert.deepEqual(reads.slice(0, 2), [0, 0]);
  assert.ok(Math.max(...reads) < 10);
  await counter.ref.update({ lastNumber: last });
  reads.length = 0;
  await assert.rejects(
    run({ ...order(), channel: 'b2b', lines: [{ ...line, expectedPaise: 5900 }] }),
    /reconcile/,
  );
  assert.deepEqual(reads.sort(), [1, 1]);
});

test('separate paginated preflight detects legacy duplicates and malformed metadata without mutation', async () => {
  const { auditSeries } = await import('./posSequenceAudit.mjs');
  const sales = db.collection('sales');
  const counter = (await db.collection('invoiceSequences').where('series', '==', 'b2b').get()).docs[0];
  const prefix = 'B2B-' + counter.get('financialYear') + '/';
  const before = counter.data();
  const audit = () => auditSeries(sales, prefix, counter.id, 'b2b', before.lastNumber);
  const summary = await audit();
  assert.equal(summary.highest, before.lastNumber + 1201);
  assert.deepEqual(summary.problems, ['lagging counter']);
  await set('sales/oldDuplicate', { channel: 'b2b', invoiceNo: prefix + '000001' });
  for (const number of [0, '7', 1.5]) {
    await set('sales/oldInvalid' + String(number), {
      channel: 'b2b',
      invoiceNo: 'OLD',
      invoiceSequenceId: counter.id,
      invoiceSequenceNumber: number,
    });
  }
  const after = await audit();
  assert.ok(after.problems.includes('duplicate number'));
  assert.ok(after.problems.includes('invalid number'));
  assert.deepEqual((await counter.ref.get()).data(), before);
});
