import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageInventoryTransactions}=await import('../lib/inventory/manageInventoryTransactions.js');
initializeApp({projectId:'demo-transfer-retry-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
await db.doc('users/inv').set({role:'inventory_manager',status:'active'});
const b={productId:'p',productName:'Synthetic',sku:'SYN',batchNo:'B',remainingQty:8,status:'active',warehouseId:'store',warehouseType:'store',expiryDate:'2099-01-01',unitCost:1};
await db.doc('inventoryBatches/b').set(b);await db.doc('posStockBatches/b').set(b);
const run=d=>manageInventoryTransactions.run({data:d,auth:{uid:'inv'}});
const input=(extra={})=>({action:'warehouse_transfer',transferId:randomUUID(),sourceBatchId:'b',destination:'exhibition',quantity:3,movementDate:'2026-12-24',note:'SYN',...extra});
test('same transfer ID and exact payload replays original, changed payload rejected',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs.filter(x=>!x.alreadyProcessed).length,1);assert.equal(rs[0].destinationBatchId,rs[1].destinationBatchId);
 assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,5);assert.equal((await db.doc('posStockBatches/b').get()).data().remainingQty,5);assert.equal((await db.doc('inventoryBatches/'+rs[0].destinationBatchId).get()).data().remainingQty,3);
 for(const patch of [{quantity:2},{destination:'online'},{note:'different'}])await assert.rejects(run({...d,...patch}),{code:'already-exists'});
 assert.equal((await db.collection('warehouseTransfers').get()).size,1);
});
test('non-active or mismatched source does not change stock or create transfer',async()=>{
 await db.doc('posStockBatches/b').update({productId:'wrong'});await assert.rejects(run(input()),{code:'failed-precondition'});
 await db.doc('posStockBatches/b').update({productId:'p',status:'quarantine'});await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,5);assert.equal((await db.collection('warehouseTransfers').get()).size,1);
});
