import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageInventoryTransactions}=await import('../lib/inventory/manageInventoryTransactions.js');
initializeApp({projectId:'demo-warehouse-retry-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const role of ['owner','cashier','inventory_manager'])await db.doc('users/'+role).set({role,status:'active'});
const source=db.doc('inventoryBatches/source'),pos=db.doc('posStockBatches/source');
const batch={productId:'synthetic',productName:'Synthetic product',sku:'SYN',batchNo:'SYN-B',remainingQty:10,quantityReceived:10,unitCost:10,status:'active',warehouseId:'store',warehouseType:'store',warehouseName:'Store Warehouse',expiryDate:'2099-12-31',receivedDate:'2026-12-24'};
await source.set(batch);await pos.set(batch);
const payload={action:'warehouse_transfer',transferId:'synthetic-request',sourceBatchId:'source',destination:'exhibition',quantity:4,movementDate:'2026-12-24',note:'Synthetic transfer'};
const run=(data=payload,uid='owner')=>manageInventoryTransactions.run({data,auth:uid?{uid}:undefined});
test('exact retry equals original result, changed payload denied, no duplicate stock',async()=>{
 await assert.rejects(run(payload,''),{code:'unauthenticated'});await assert.rejects(run(payload,'cashier'),{code:'permission-denied'});
 const results=await Promise.all([run(),run()]);assert.equal(results.filter(r=>!r.alreadyProcessed).length,1);assert.equal(results[0].destinationBatchId,results[1].destinationBatchId);
 for(const change of [{quantity:3},{destination:'online'},{movementDate:'2026-12-23'},{note:'Different'}])await assert.rejects(run({...payload,...change}),{code:'already-exists'});
 assert.equal((await source.get()).data().remainingQty,6);assert.equal((await pos.get()).data().remainingQty,6);
 assert.equal((await db.doc('inventoryBatches/'+results[0].destinationBatchId).get()).data().remainingQty,4);
 assert.equal((await db.collection('inventoryMovements').get()).size,2);assert.equal((await db.collection('warehouseTransfers').get()).size,1);
 await db.doc('users/owner').update({status:'inactive'});await assert.rejects(run(),{code:'permission-denied'});
 assert.equal((await source.get()).data().remainingQty,6);
});

test('bulk preview/commit is all-or-nothing and exact retry keeps lot provenance',async()=>{
 const uid='inventory_manager',date=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const a=db.doc('inventoryBatches/bulk-a'),ap=db.doc('posStockBatches/bulk-a'),b=db.doc('inventoryBatches/bulk-b'),bp=db.doc('posStockBatches/bulk-b');
 const data={...batch,remainingQty:10.75,quantityReceived:11,unitCost:10.25,supplier:'Synthetic supplier',supplierId:'supplier-x',mfgDate:'2026-01-01',referenceNo:'invoice-x',expiryDate:'2099-12-31'};
 await Promise.all([a.set(data),ap.set(data),b.set({...data,productId:'different-product',productName:'Different product',remainingQty:8,batchNo:'B2',unitCost:45.5}),bp.set({...data,productId:'different-product',productName:'Different product',remainingQty:8,batchNo:'B2',unitCost:45.5})]);
 await assert.rejects(run({action:'warehouse_bulk_transfer_preview',source:'store',destination:'online',movementDate:date,note:'Missing master',lines:[{sourceBatchId:'bulk-a',quantity:1}]},uid),{code:'failed-precondition'});
 await db.doc('businessSettings/warehouseLocations').set({channelIsolation:{version:1,status:'active'},locations:{store:{id:'store',type:'store',status:'active'},online:{id:'online',type:'online',status:'active'},exhibition:{id:'exhibition',type:'exhibition',status:'active'}}});
 const payload={action:'warehouse_bulk_transfer_preview',source:'store',destination:'online',movementDate:date,note:'Synthetic group',lines:[{sourceBatchId:'bulk-a',quantity:3},{sourceBatchId:'bulk-b',quantity:5}]};
 await assert.rejects(run(payload,'cashier'),{code:'permission-denied'});
 await assert.rejects(run({...payload,lines:[payload.lines[0],payload.lines[0]]},uid),{code:'invalid-argument'});
 await assert.rejects(run({...payload,lines:[{...payload.lines[0],quantity:1.25}]},uid),{code:'invalid-argument'});
 for(const q of [0,-1,NaN,Infinity,1000001,'1'])await assert.rejects(run({...payload,lines:[{...payload.lines[0],quantity:q}]},uid),{code:'invalid-argument'});
 await assert.rejects(run({...payload,lines:Array.from({length:41},(_,i)=>({sourceBatchId:'many-'+i,quantity:1}))},uid),{code:'invalid-argument'});
 await assert.rejects(run({...payload,movementDate:'2000-01-01'},uid),{code:'failed-precondition'});
 await assert.rejects(run({...payload,lines:[...payload.lines.slice(0,1),{sourceBatchId:'bulk-b',quantity:9}]},uid),{code:'failed-precondition'});
 assert.equal((await a.get()).get('remainingQty'),10.75);assert.equal((await b.get()).get('remainingQty'),8);
 await bp.update({remainingQty:7});await assert.rejects(run(payload,uid),{code:'failed-precondition'});await bp.update({remainingQty:8});
 await b.update({openingStockClosedId:'closed'});await assert.rejects(run(payload,uid),{code:'failed-precondition'});await b.set({...data,productId:'different-product',productName:'Different product',remainingQty:8,batchNo:'B2',unitCost:45.5});
 await b.update({exhibitionId:'allocated-event'});await assert.rejects(run(payload,uid),{code:'failed-precondition'});await b.update({exhibitionId:''});
 await b.update({expiryDate:'2020-01-01'});await bp.update({expiryDate:'2020-01-01'});await assert.rejects(run(payload,uid),{code:'failed-precondition'});await b.update({expiryDate:'2099-12-31'});await bp.update({expiryDate:'2099-12-31'});
 await db.doc('businessSettings/warehouseLocations').update({'locations.online.status':'inactive'});await assert.rejects(run(payload,uid),{code:'failed-precondition'});await db.doc('businessSettings/warehouseLocations').update({'locations.online.status':'active'});
 const review=await run(payload,uid);assert.equal(review.ready,true);assert.equal(review.quantity,8);assert.equal(review.rows[0].after,7.75);
 const commit={...payload,action:'warehouse_bulk_transfer',requestId:randomUUID(),reviewDigest:review.reviewDigest};
 // A metadata-only concurrent change must invalidate the entire preview.
 await b.update({unitCost:46});await assert.rejects(run(commit,uid),e=>e.code==='failed-precondition'&&e.details?.notApplied===true);
 assert.equal((await a.get()).get('remainingQty'),10.75);assert.equal((await ap.get()).get('remainingQty'),10.75);assert.equal((await b.get()).get('remainingQty'),8);
 assert.equal((await db.collection('warehouseBulkTransferRequests').get()).size,0);
 const confirmed=await run(payload,uid),request={...commit,reviewDigest:confirmed.reviewDigest};
 const [x,y]=await Promise.all([run(request,uid),run(request,uid)]);assert.equal([x,y].filter(v=>!v.replayed).length,1);assert.deepEqual(x.results,y.results);
 assert.equal((await a.get()).get('remainingQty'),7.75);assert.equal((await ap.get()).get('remainingQty'),7.75);assert.equal((await b.get()).get('remainingQty'),3);assert.equal((await bp.get()).get('remainingQty'),3);
 for(const [i,expectedCost] of [10.25,46].entries()){
  const row=x.results[i],dest=(await db.doc('inventoryBatches/'+row.destinationBatchId).get()).data(),mirror=(await db.doc('posStockBatches/'+row.destinationBatchId).get()).data();
  assert.equal(dest.unitCost,expectedCost);assert.equal(dest.supplierId,'supplier-x');assert.equal(dest.sourceBatchId,row.sourceBatchId);assert.equal(dest.sourceTransferId,row.transferId);assert.equal(dest.expiryDate,'2099-12-31');assert.equal(dest.mfgDate,'2026-01-01');assert.equal(dest.remainingQty,row.quantity);assert.equal(mirror.remainingQty,row.quantity);assert.equal(dest.warehouseId,'online');
  const movement=await db.collection('inventoryMovements').where('sourceId','==',row.transferId).get();assert.equal(movement.size,2);
  const out=movement.docs.find(d=>d.get('type')==='warehouse_transfer_out'),inside=movement.docs.find(d=>d.get('type')==='warehouse_transfer_in');assert.equal(out.get('relatedBatchId'),row.destinationBatchId);assert.equal(inside.get('relatedBatchId'),row.sourceBatchId);assert.ok(out.get('createdAt').isEqual(inside.get('createdAt')));
 }
 await assert.rejects(run({...request,note:'changed'},uid),{code:'already-exists'});
 await db.doc('businessSettings/warehouseLocations').update({'locations.online.status':'inactive'});
 const retry=await run(request,uid);assert.equal(retry.replayed,true);assert.deepEqual(retry.results,x.results);
 assert.equal((await db.collection('warehouseBulkTransferRequests').get()).size,1);
 // Seed a completed historical receipt with the original exact digest. A later India day must still replay it without opening a new transfer.
 const historical={...request,movementDate:new Date(Date.now()+19800000-86400000).toISOString().slice(0,10),requestId:randomUUID()};
 const fingerprint=createHash('sha256').update(JSON.stringify([historical.source,historical.destination,historical.movementDate,historical.note,historical.lines,historical.reviewDigest])).digest('hex');
 const receiptId=createHash('sha256').update(JSON.stringify([uid,historical.requestId.toLowerCase()])).digest('hex');
 const historicalRef=db.doc('warehouseBulkTransferRequests/'+receiptId);
 await historicalRef.set({uid,fingerprint,results:x.results,quantity:8});
 const before=await db.collection('inventoryMovements').get();const oldReplay=await run(historical,uid);assert.equal(oldReplay.replayed,true);assert.deepEqual(oldReplay.results,x.results);
 assert.equal((await db.collection('inventoryMovements').get()).size,before.size);assert.equal((await a.get()).get('remainingQty'),7.75);assert.equal((await b.get()).get('remainingQty'),3);
 await historicalRef.delete();

 assert.equal((await db.collection('sales').get()).size,0);assert.equal((await db.collection('journalEntries').get()).size,0);
});
