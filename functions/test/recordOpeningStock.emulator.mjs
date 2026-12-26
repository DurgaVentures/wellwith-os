import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordOpeningStock}=await import('../lib/inventory/recordOpeningStock.js');
initializeApp({projectId:'demo-opening-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
await db.doc('users/owner').set({status:'active',role:'owner'});
await db.doc('users/cashier').set({status:'active',role:'cashier'});
await db.doc('businessSettings/warehouseLocations').set({locations:Object.fromEntries(['store','online','exhibition'].map(id=>[id,{id,type:id,status:'active'}]))});
await db.doc('products/p').set({status:'active',name:'Test bottle',sku:'T',expiryTracking:true});
await db.doc('products/q').set({status:'active',name:'Test soap',sku:'Q'});
const old={productId:'p',productName:'Test bottle',sku:'T',warehouseId:'store',warehouseType:'store',batchNo:'B1',expiryDate:'2099-12-31',remainingQty:10,status:'active'};
await db.doc('inventoryBatches/old').set({...old,quantityReceived:20,unitCost:70});
await db.doc('posStockBatches/old').set(old);
const other={...old,productId:'q',batchNo:'Q1',warehouseId:'online',warehouseType:'online',remainingQty:5};
await db.doc('inventoryBatches/other').set({...other,unitCost:2});
await db.doc('posStockBatches/other').set(other);
const legacy={...old,batchNo:'L',warehouseId:'',warehouseType:'',remainingQty:0.66666667};
await db.doc('inventoryBatches/legacy').set({...legacy,unitCost:70.1234});
await db.doc('posStockBatches/legacy').set(legacy);
const input=()=>({requestId:randomUUID(),warehouse:'all',note:'Synthetic full physical count',existing:[
{id:'old',productId:'p',expectedQty:10,expectedCost:70,batchNo:'B1',expiryDate:'2099-12-31',countedQty:0,warehouseId:'store',warehouseType:'store'},
{id:'other',productId:'q',expectedQty:5,expectedCost:2,batchNo:'Q1',expiryDate:'2099-12-31',countedQty:0,warehouseId:'online',warehouseType:'online'},
{id:'legacy',productId:'p',expectedQty:0.66666667,expectedCost:70.1234,batchNo:'L',expiryDate:'2099-12-31',countedQty:0,warehouseId:'',warehouseType:''}],newBatches:[{warehouse:'store',productId:'p',batchNo:'B1',mfgDate:'2020-01-01',expiryDate:'2099-12-31',quantity:4,unitCost:81.25},{warehouse:'online',productId:'q',batchNo:'Q2',mfgDate:'2020-01-01',expiryDate:'2099-12-31',quantity:5,unitCost:2}]});
const run=(data,uid='owner')=>recordOpeningStock.run({auth:uid?{uid}:undefined,data});
test('unauthenticated and cashier denied; stale snapshot, orphan and pending shortage fail closed',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 await assert.rejects(run(input(),'cashier'),{code:'permission-denied'});
 const omitted=input();omitted.existing.pop();await assert.rejects(run(omitted),{code:'failed-precondition'});
 const stale=input();stale.existing[0].expectedQty=9;await assert.rejects(run(stale),{code:'failed-precondition'});
 await db.doc('posStockBatches/old').update({remainingQty:9});await assert.rejects(run(input()),{code:'failed-precondition'});
 await db.doc('posStockBatches/old').update({remainingQty:10});
 await db.doc('sales/pending').set({stockFulfilmentStatus:'shortage_pending',stockShortageLines:[{productId:'p',quantity:1}]});
 await assert.rejects(run(input()),{code:'failed-precondition'});
 await db.doc('sales/pending').delete();
 assert.equal((await db.doc('inventoryBatches/old').get()).data().remainingQty,10);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('combined warehouse replacement and duplicate-safe concurrent request; preserve historical valuation',async()=>{
 const p=input(),results=await Promise.all([run(p),run(p)]);
 assert.equal(results.filter(x=>!x.replayed).length,1);assert.equal(results[0].before,15.66666667);assert.equal(results[0].after,9);assert.equal(results[0].valuePaise,33500);
 const batch=(await db.doc('inventoryBatches/old').get()).data();assert.equal(batch.remainingQty,0);assert.equal(batch.unitCost,70);assert.equal(batch.quantityReceived,20);
 const all=(await db.collection('inventoryBatches').get()).docs.map(x=>({id:x.id,...x.data()}));const fresh=all.find(x=>x.id!=='old'&&x.warehouseId==='store');assert.equal(fresh.remainingQty,4);assert.equal(fresh.unitCost,81.25);assert.equal((await db.doc('posStockBatches/'+fresh.id).get()).data().remainingQty,4);
 assert.equal((await db.doc('inventoryBatches/other').get()).data().remainingQty,0);
 assert.equal((await db.doc('inventoryBatches/legacy').get()).data().remainingQty,0);assert.equal((await db.doc('inventoryBatches/legacy').get()).data().unitCost,70.1234);
 assert.equal((await db.doc('inventoryBatches/legacy').get()).data().warehouseId,'');
 assert.equal((await db.collection('inventoryMovements').get()).size,5);
 assert.equal((await db.collection('purchaseInvoices').get()).size,0);
 await assert.rejects(run(input()),{code:'failed-precondition'});
 await assert.rejects(run({...p,note:'different'}),{code:'already-exists'});
});
