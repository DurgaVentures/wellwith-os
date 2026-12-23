import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { storeCashCheckout } from '../lib/pos/storeCashCheckout.js';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-store-cash-'+randomUUID().slice(0,8)});
const db=getFirestore();
after(()=>db.terminate());
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const line={productId:'p',quantity:1,saleUnit:'pack',expectedPaise:11800};
const order=()=>({requestId:randomUUID(),offline:false,channel:'store',eventId:null,saleDate:today,paymentMode:'Cash',paymentConfirmed:true,lines:[line]});
const run=(data,uid='staff')=>storeCashCheckout.run({data,auth:uid?{uid}:undefined});
const count=async path=>(await db.collection(path).get()).size;
await db.doc('products/p').set({status:'active',sku:'SKU',name:'Test',retailPrice:118,piecePrice:29.5,piecesPerPack:4,gstRate:18,purchaseCost:50});
for(const [uid,role,status] of [['staff','cashier','active'],['boss','owner','active'],['former','cashier','inactive'],['phone','telecaller','active']])
  await db.doc('users/'+uid).set({role,status});
for(const c of ['inventoryBatches','posStockBatches'])
  await db.doc(c+'/batch').set({productId:'p',expiryDate:'2099-01-01',remainingQty:10,status:'active'});

test('narrow endpoint rejects every unverified channel, payment and optional workflow before writes',async()=>{
  for(const patch of [
    {channel:'exhibition',eventId:'expo'},{channel:'online'},{channel:'b2b'},{offline:true},
    {paymentMode:'Card'},{paymentMode:'UPI'},{paymentMode:'Split'},{paymentMode:'Credit'},
    {paymentMode:'COD'},{paymentConfirmed:false},{saleDate:'2020-01-01'},
    {customer:{id:'c',mobile:'9999999999'}},{leadId:'x'},{shipping:{}},{dueDate:today},
    {lines:[{...line,saleUnit:'piece',expectedPaise:2950}]},{lines:[{...line,isFree:true,finalPaise:0}]},
    {lines:[{...line,finalPaise:10000}]},{total:118}
  ]) await assert.rejects(run({...order(),...patch}),{code:'failed-precondition'});
  await assert.rejects(run(order(),''),{code:'unauthenticated'});
  for(const uid of ['former','missing','phone']) await assert.rejects(run(order(),uid),{code:'permission-denied'});
  assert.equal(await count('sales'),0);assert.equal(await count('invoiceSequences'),0);
  assert.equal(await count('posCheckoutReceipts'),0);
  for(const c of ['inventoryBatches','posStockBatches']) assert.equal((await db.doc(c+'/batch').get()).data().remainingQty,10);
});
test('same-day store cash creates exactly one sale on duplicate requests and reconciles owner-bound status',async()=>{
  const data=order(); const [a,b]=await Promise.all([run(data),run(data)]);
  assert.deepEqual(a,b);assert.equal(a.saleId,'pos_'+data.requestId);
  assert.match(a.invoiceNo,/^INV-\d{4}-\d{2}\/000001$/);
  const sale=(await db.doc('sales/'+a.saleId).get()).data();
  assert.equal(sale.total,118);assert.equal(sale.channel,'store');assert.equal(sale.paymentMode,'Cash');
  assert.equal(sale.createdBy,'staff');assert.equal(await count('sales'),1);
  for(const c of ['inventoryBatches','posStockBatches']) assert.equal((await db.doc(c+'/batch').get()).data().remainingQty,9);
  assert.deepEqual(await run({statusRequestId:data.requestId}),{status:'committed',saleId:a.saleId,invoiceNo:a.invoiceNo});
  assert.deepEqual(await run({statusRequestId:data.requestId},'boss'),{status:'unknown'});
  await assert.rejects(run({statusRequestId:data.requestId},'former'),{code:'permission-denied'});
  await assert.rejects(run({...data,lines:[{...line,quantity:2}]}),{code:'failed-precondition'});
  assert.equal(await count('sales'),1);assert.equal(await count('posCheckoutReceipts'),1);
});
