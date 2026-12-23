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

const buyer = {id:'buyer', mobile:'9876543210'};
const profile = {name:'Test Buyer', type:'retail', status:'active', mobile:'+91 '+buyer.mobile,
  mobileNormalized:buyer.mobile, state:'Maharashtra', stateCode:'27', totalOrders:6, notes:'preserve'};
const known = () => ({...order(), customer:buyer});
const master = db.doc('customers/buyer');
const refused = {code:'failed-precondition'};

test('saved retail customer uses authoritative master and one receipt under concurrent retries', async()=>{
  await master.set(profile);
  const data=known();
  for(const uid of ['former','phone','missing']) await assert.rejects(run(data,uid),{code:'permission-denied'});
  const [first,retry]=await Promise.all([run(data),run(data)]);
  assert.deepEqual(first,retry);
  assert.match(first.invoiceNo,/\/000002$/);
  const sale=(await db.doc('sales/'+first.saleId).get()).data();
  assert.equal(sale.customerName,profile.name);
  assert.equal(sale.customerId,buyer.id);
  assert.equal(sale.customerMobile,profile.mobile);
  assert.equal(sale.customerStateCode,'27');
  assert.equal(sale.paymentMode,'Cash');
  assert.equal(sale.paidAmount,118);
  assert.equal(sale.balanceDue,0);
  assert.equal(sale.paymentStatus,'paid');
  const updated=(await master.get()).data();
  for(const [key,value] of Object.entries({...profile,totalOrders:7,lastInvoiceNo:first.invoiceNo}))
    assert.equal(updated[key],value,key);
  assert.equal((await db.doc('leads/pos_mobile_'+buyer.mobile).get()).get('customerId'),buyer.id);
  assert.deepEqual(await run({statusRequestId:data.requestId}),{status:'committed',...first});
  assert.deepEqual(await run({statusRequestId:data.requestId},'boss'),{status:'unknown'});
  await assert.rejects(run(data,'boss'),refused);
  await assert.rejects(run({...data,customer:{...buyer,id:'other'}}),refused);
  await assert.rejects(run({...data,customer:undefined}),refused);
  await assert.rejects(run({...data,paymentMode:'Credit'}),refused);
  assert.deepEqual((await db.doc('sales/'+first.saleId).get()).data(),sale);
});

test('reject new, ambiguous, changed or inactive identities and stale cart without partial effects',async()=>{
  const before=(await master.get()).data();
  for(const customer of [null,{...buyer,name:'Override'},{...buyer,alternateMobile:'1234567890'},
    {...buyer,id:'mobile_'+buyer.mobile,name:'New',alternateMobile:''},{...buyer,mobile:'9876543211'}])
    await assert.rejects(run({...known(),customer}),refused);
  for(const patch of [{status:'inactive'},{type:'b2b'},{mobileNormalized:''},{stateCode:'29'},{totalOrders:-1}]) {
    await master.set({...before,...patch});
    await assert.rejects(run(known()),refused);
  }
  await master.set(before);
  const alias=db.doc('customers/alias');
  for(const fields of [{mobileNormalized:buyer.mobile},{mobile:'91'+buyer.mobile}]) {
    await alias.set(fields);
    await assert.rejects(run(known()),refused);
  }
  await alias.set({mobile:'9876543211'});
  for(const lines of [[{...line,expectedPaise:11700}],[{...line,quantity:9}],[line,{...line,productId:'missing'}]])
    await assert.rejects(run({...known(),lines}),refused);
  for(const path of ['inventoryBatches','posStockBatches']) {
    const ref=db.doc(path+'/batch');
    assert.equal((await ref.get()).get('remainingQty'),8);
    await ref.update({remainingQty:7.5});
    await assert.rejects(run(known()),refused);
  }
  for(const path of ['inventoryBatches','posStockBatches']) await db.doc(path+'/batch').update({remainingQty:8});
  assert.deepEqual((await master.get()).data(),before);
  assert.equal(await count('customers'),2);
  assert.equal(await count('sales'),2);
  assert.equal(await count('posCheckoutReceipts'),2);
  assert.equal(await count('inventoryMovements'),2);
});

test('too many candidates fails closed instead of truncating FEFO',async()=>{
  const batch=db.batch();
  for(let i=0;i<150;i++)
    batch.set(db.doc('inventoryBatches/expired'+i),{productId:'p',remainingQty:1,status:'active',expiryDate:'2000-01-01'});
  await batch.commit();
  await assert.rejects(run(known()),refused);
  assert.equal((await master.get()).get('totalOrders'),7);
  assert.equal(await count('sales'),2);
});
