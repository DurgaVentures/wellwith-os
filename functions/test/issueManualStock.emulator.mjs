import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {issueManualStock}=await import('../lib/inventory/issueManualStock.js');
initializeApp({projectId:'demo-manual-stock-issue-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['manager','manager','active'],['inventory','inventory_manager','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('products/product').set({name:'Synthetic product',sku:'SYN',status:'active'});
async function batch(id,qty,expiry,warehouse){const record={productId:'product',productName:'Synthetic product',sku:'SYN',batchNo:id,remainingQty:qty,expiryDate:expiry,receivedDate:'2026-01-01',status:'active',warehouseType:warehouse,warehouseId:warehouse};await db.doc('inventoryBatches/'+id).set(record);await db.doc('posStockBatches/'+id).set(record)}
await batch('first',1.5,'2027-01-01','store');await batch('second',4,'2027-06-01','exhibition');await batch('expired',9,'2026-01-01','store');
const input=(more={})=>({productId:'product',quantity:3,movementDate:'2026-12-24',channel:'store',referenceNo:'SYNTHETIC',note:'Synthetic issue',requestId:randomUUID(),...more});
const run=(d,uid='owner')=>issueManualStock.run({data:d,auth:uid?{uid}:undefined});
test('roles, invalid input, expired and mismatched projection deny without writing',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['inventory','cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({quantity:0}),input({quantity:1.5}),input({channel:'exhibition'}),input({movementDate:'2026-02-30'}),input({actor:'owner'})])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run(input({quantity:6})),{code:'failed-precondition'});
 await db.doc('posStockBatches/second').update({remainingQty:3});await assert.rejects(run(input()),{code:'failed-precondition'});await db.doc('posStockBatches/second').update({remainingQty:4});
 assert.equal((await db.doc('inventoryBatches/first').get()).data().remainingQty,1.5);assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('FEFO fractional allocation mirrors exact stock and idempotent receipts',async()=>{
 const d=input(),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(v=>v.replayed).length,1);assert.ok(r.every(v=>v.issued&&v.quantity===3));
 for(const collection of ['inventoryBatches','posStockBatches']){
  assert.equal((await db.doc(collection+'/first').get()).data().remainingQty,0);
  assert.equal((await db.doc(collection+'/second').get()).data().remainingQty,2.5);
  assert.equal((await db.doc(collection+'/expired').get()).data().remainingQty,9);
 }
 const movements=await db.collection('inventoryMovements').get();assert.equal(movements.size,2);assert.deepEqual(movements.docs.map(x=>x.data().quantity).sort(),[1.5,1.5]);assert.ok(movements.docs.every(x=>x.data().type==='manual_issue'));
 await assert.rejects(run({...d,quantity:2}),{code:'already-exists'});await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await db.collection('manualStockIssueRequests').get()).size,1);assert.equal((await db.collection('sales').get()).size,0);
});

test('isolated manual issue uses selected canonical warehouse only; blocked policy and mirror mismatch do not consume stock',async()=>{
 const master={locations:Object.fromEntries(['store','exhibition','online'].map(id=>[id,{id,type:id,status:'active'}])),channelIsolation:{status:'active',version:1}};
 await db.doc('businessSettings/warehouseLocations').set(master);
 await batch('new-store',2,'2027-10-01','store');await batch('new-online',6,'2027-02-01','online');await batch('new-exhibition',4,'2027-02-01','exhibition');await batch('marked-store',8,'2027-01-01','store');
 for(const col of ['inventoryBatches','posStockBatches'])await db.doc(col+'/marked-store').update({openingStockClosedId:'opening-test'});
 const d=input({quantity:2});await run(d);assert.equal((await run(d)).replayed,true);
 for(const col of ['inventoryBatches','posStockBatches']){
  assert.equal((await db.doc(col+'/new-store').get()).data().remainingQty,0);
  assert.equal((await db.doc(col+'/new-online').get()).data().remainingQty,6);
  assert.equal((await db.doc(col+'/new-exhibition').get()).data().remainingQty,4);
  assert.equal((await db.doc(col+'/marked-store').get()).data().remainingQty,8);
 }
 await assert.rejects(run(input({quantity:1})),{code:'failed-precondition'});
 await assert.rejects(run(input({channel:'b2b',quantity:1})),{code:'failed-precondition'});
 await db.doc('posStockBatches/new-online').update({warehouseType:'store'});
 await assert.rejects(run(input({channel:'online',quantity:1})),{code:'failed-precondition'});
 assert.equal((await db.doc('inventoryBatches/new-online').get()).data().remainingQty,6);
 await db.doc('posStockBatches/new-online').update({warehouseType:'online'});
 await run(input({channel:'online',quantity:1}));assert.equal((await db.doc('inventoryBatches/new-online').get()).data().remainingQty,5);
});
