import assert from 'node:assert/strict';
export async function run({ base, ok, deny, get, put, call, c, t, ref, db, updated, token }) {
  deny(await call(base, c), 'PERMISSION_DENIED');
  deny(await call(base), 'UNAUTHENTICATED');
  const a = await token('accounts_user', 'accounts');
  for (const patch of [
    { stockShortageLines: [{ productId: 'tea', quantity: 1 }] },
    { stockFulfilmentStatus: 'shortage_pending' },
    { items: updated.items.map((i) => ({ ...i, stockFulfilment: { pendingQuantity: 1 } })) },
    { gstLocked: true },
  ]) {
    await put(ref, { ...updated, ...patch });
    deny(await call(base, t), 'FAILED_PRECONDITION');
  }
  await put(ref, updated);
  const first = await ok(base);
  assert.deepEqual(Object.fromEntries(first.rows.map((r) => [r.productId, r.quantity])), {
    tea: 1,
    coffee: 2,
  });
  const save = {
    ...base,
    action: 'save',
    version: first.version,
    batchId: 'coffee',
    quantity: 1,
    disposition: 'restock',
    reason: 'Damaged outer box',
    note: '',
    returnDate: new Date(Date.now() + 19800000).toISOString().slice(0, 10),
  };
  deny(await call(save, a), 'PERMISSION_DENIED');
  deny(await call({ ...save, batchId: 'tea', quantity: 2 }, t), 'FAILED_PRECONDITION');
  const pos = db.doc('posStockBatches/tea');
  await pos.update({ remainingQty: 8 });
  deny(await call(save, t), 'FAILED_PRECONDITION');
  await pos.update({ remainingQty: 9 });
  const series = (await db.collection('correctedReturnSeries').get()).docs[0].ref;
  const prefix = 'CC/' + series.id + '/';
  await series.update({ approved: false });
  deny(await call(save, t), 'FAILED_PRECONDITION');
  await series.update({ approved: true });
  await put('customerCreditNotes/collision', { creditNoteNo: prefix + '00000001' });
  deny(await call(save, t), 'FAILED_PRECONDITION');
  assert.equal((await series.get()).get('last'), 0);
  assert.equal((await get(ref)).balanceDue, 102);
  await db.doc('customerCreditNotes/collision').delete();
  const [one, two] = await Promise.all([ok(save), ok(save)]);
  assert.deepEqual(one, two);
  deny(await call({ ...save, batchId: 'tea' }, t), 'FAILED_PRECONDITION');
  assert.equal((await get(ref)).balanceDue, 72);
  const second = await ok(base);
  assert.equal(second.rows.find((x) => x.productId === 'coffee').returned, 1);
  deny(await call({ ...save, quantity: 2, version: second.version }, t), 'FAILED_PRECONDITION');
  // A historical closed source cannot be revived, even if only one mirror is marked.
  for(const table of ['inventoryBatches','posStockBatches']){
    await db.doc(table+'/coffee').update({openingStockClosedId:'opening-synthetic'});
    const denied=await call({...save,version:second.version},t);deny(denied,'FAILED_PRECONDITION');
    assert.match(denied.body.error.message,/opening-stock cutover/);
    assert.equal((await get(ref)).balanceDue,72);
    assert.equal((await series.get()).get('last'),1);
    assert.equal((await get('inventoryBatches/coffee')).remainingQty,9);
  }
  // Quarantine remains allowed on a closed historical batch without adding saleable units.
  await ok({ ...save, disposition: 'quarantine', version: second.version }, a);
  const last = await ok(base);
  assert.equal(last.rows.length, 1);
  await ok({ ...save, version: last.version, batchId: 'tea' });
  assert.deepEqual((await ok(base)).rows, []);
  for (const table of ['posStockBatches', 'inventoryBatches']) {
    assert.equal((await get(table + '/coffee')).remainingQty, 9);
    assert.equal((await get(table + '/tea')).remainingQty, 10);
  }
  const sale = await get(ref);
  assert.equal(sale.balanceDue, 0);
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.creditNoteAmount, 102);
  for (const table of ['salesReturns', 'customerCreditNotes', 'correctedReturnReceipts'])
    assert.equal((await db.collection(table).get()).size, 3);
  assert.equal((await series.get()).get('last'), 3);
  const notes = await db.collection('customerCreditNotes').get();
  assert.deepEqual(
    notes.docs.map((r) => r.get('creditNoteNo')).sort(),
    [1, 2, 3].map((i) => prefix + String(i).padStart(8, '0')),
  );
  assert.equal(
    notes.docs.reduce((n, r) => n + Math.round(r.data().taxAmount * 100), 0),
    486,
  );
  console.log('Corrected returns passed');
}
