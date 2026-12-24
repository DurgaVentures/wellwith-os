import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { issuePurchaseOrder } from '../lib/purchases/issuePurchaseOrder.js';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8787');
const db = getFirestore(initializeApp({projectId:'demo-po-issue-'+randomUUID().slice(0,8)}));
after(() => db.terminate());
const staff = (uid,role,status='active') => db.doc('users/'+uid).set({role,status});
const writers = ['inventory_manager','super_admin','owner','manager'];
for (const role of [...writers,'accounts','cashier']) await staff(role,role);
await staff('inactive','owner','inactive');
await staff('malformed',['manager']);
await db.doc('suppliers/s').set({name:'Demo'});
await db.doc('products/p').set({status:'active'});
const run = (data,uid='manager') => issuePurchaseOrder.run({data, auth:uid ? {uid} : undefined});
const order = input => db.doc('purchaseOrders/'+input.orderId);
const issue = input => db.doc('purchaseOrderIssues/'+input.poNo);
let seq = 10000000;
async function seed(overrides={}) {
  const poNo = 'PO-'+(++seq);
  const input = {orderId:'draft'+seq,poNo,revisionCount:0,updatedSeconds:100,updatedNanos:123000,requestId:randomUUID()};
  await order(input).set({poNo,status:'draft',supplierId:'s',supplierName:'Demo',receivedQty:0,
    updatedAt:new Timestamp(100,123000),issuedBy:null,issuedAt:null,
    items:[{productId:'p',productName:'Demo',quantity:2,unitCost:50,gstRate:5}],
    subtotal:100,taxTotal:5,grandTotal:105,...overrides});
  return input;
}
test('exact active profiles and strict request',async()=>{
  const input = await seed();
  await assert.rejects(run(input,''),{code:'unauthenticated'});
  for (const uid of ['accounts','cashier','inactive','malformed','missing'])
    await assert.rejects(run(input,uid),{code:'permission-denied'});
  for (const patch of [{issuedBy:'owner'},{orderId:'a/b'},{updatedNanos:'123000'},{requestId:undefined}])
    await assert.rejects(run({...input,...patch}),{code:'invalid-argument'});
  assert.equal((await order(input).get()).get('status'),'draft');
  assert.equal((await issue(input).get()).exists,false);
  for (const role of writers) assert.equal((await run(await seed(),role)).status,'issued');
});
test('one concurrent issue preserves history and freezes exactly the reviewed draft',async()=>{
  const input = await seed();
  const original = (await order(input).get()).data();
  const revision = {revisionNo:1,reason:'New terms',revisedBy:'owner',before:{items:original.items},after:{items:original.items}};
  await order(input).update({revisionCount:1,revisionHistory:[revision]});
  await assert.rejects(run(input),{code:'failed-precondition'});
  input.revisionCount = 1;
  const draft = (await order(input).get()).data();
  const results = await Promise.allSettled([run(input),run(input,'owner')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'failed-precondition');
  const audit = (await issue(input).get()).data();
  assert.deepEqual(audit.draft,draft);
  assert.deepEqual((await order(input).get()).data(),{...draft,status:'issued',issuedBy:audit.issuedBy,
    issuedAt:audit.issuedAt,updatedAt:audit.issuedAt});
  const winner=results[0].status==='fulfilled'?'manager':'owner';
  assert.equal((await run(input,winner)).replayed,true);
  await assert.rejects(run({...input,requestId:randomUUID()},winner),{code:'failed-precondition'});
  await assert.rejects(run({...input,updatedNanos:124000},winner),{code:'already-exists'});
  assert.deepEqual((await issue(input).get()).data(),audit);
});
test('reject ambiguous and reserved references, wrong versions, invalid lines and linked records',async()=>{
  const input = await seed();
  await assert.rejects(run({...input,updatedNanos:124000}),{code:'failed-precondition'});
  await seed({poNo:input.poNo});
  await assert.rejects(run(input),{code:'already-exists'});
  const reserved = await seed();
  await issue(reserved).create({immutable:true});
  await assert.rejects(run(reserved),{code:'already-exists'});
  for (const patch of [{status:'cancelled'},{receivedQty:1},{linkedPurchaseInvoiceId:'x'},
      {items:[]},{grandTotal:1},{supplierId:'missing'},{revisionHistory:[{}]}])
    await assert.rejects(run(await seed(patch)),{code:'failed-precondition'});
  for (const name of ['purchaseOrderReceipts','purchaseOrderLineProgress','purchaseOrderGoodsReceiptProgress','purchaseInvoices']) {
    const linked = await seed();
    await db.collection(name).add({purchaseOrderId:linked.orderId});
    await assert.rejects(run(linked),{code:'failed-precondition'});
  }
  for (const name of ['inventoryBatches','posStockBatches','inventoryMovements','purchaseGoodsReceipts'])
    assert.equal((await db.collection(name).get()).size,0);
});
