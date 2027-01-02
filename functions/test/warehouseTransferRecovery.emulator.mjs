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

test('exact remaining-batch transfer preserves fractional stock, physical estimate, revision and idempotency',async()=>{
 const uid='inventory_manager',date=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const warehouseMaster=db.doc('businessSettings/warehouseLocations');
 await warehouseMaster.set({channelIsolation:{version:1,status:'active'},locations:{store:{id:'store',type:'store',status:'active'},online:{id:'online',type:'online',status:'active'},exhibition:{id:'exhibition',type:'exhibition',status:'active'}}});
 const event=db.doc('exhibitionEvents/synthetic-destination');await event.set({eventName:'Synthetic destination',status:'active',stockScopeVersion:1});
 const fixtures=[{id:'g30',productId:'fractional-gummies-30',sku:'G30',batchNo:'WW-010',quantity:0.26666684,piecesPerPack:30,estimate:8,unitCost:0},{id:'ao15',productId:'fractional-ao-15',sku:'AO15',batchNo:'WW-08',quantity:0.93333333,piecesPerPack:15,estimate:14,unitCost:18.75}];
 const refs=fixtures.map(f=>({inventory:db.doc('inventoryBatches/'+f.id),pos:db.doc('posStockBatches/'+f.id),product:db.doc('products/'+f.productId)}));
 for(const [i,f] of fixtures.entries()){
  const record={...batch,productId:f.productId,productName:f.sku,sku:f.sku,batchNo:f.batchNo,remainingQty:f.quantity,quantityReceived:1,unitCost:f.unitCost,warehouseId:'exhibition',warehouseType:'exhibition',warehouseName:'Shared Exhibition Warehouse',exhibitionId:'',supplier:'Synthetic supplier',supplierId:'supplier-x',referenceNo:'receipt-'+f.id,receivedDate:'2026-12-24',expiryDate:'2099-12-31',lastMovementId:'last-'+f.id};
  await Promise.all([refs[i].inventory.set(record),refs[i].pos.set(record),refs[i].product.set({name:f.sku,sku:f.sku,status:'active',piecesPerPack:f.piecesPerPack,piecePrice:20})]);
 }
 const payload={action:'warehouse_bulk_transfer_preview',source:'exhibition',destination:'exhibition',sourceEventId:'',destinationEventId:event.id,movementDate:date,note:'Synthetic fractional remainder',lines:fixtures.map(f=>({sourceBatchId:f.id,moveEntireRemaining:true}))};
 const deny=(p=payload,actor=uid)=>assert.rejects(run(p,actor),e=>['permission-denied','invalid-argument','failed-precondition'].includes(e.code));
 const before=await db.collection('warehouseBulkTransferRequests').get();
 await deny(payload,'cashier');await deny({...payload,source:'store'});
 await deny({...payload,destinationEventId:''});await deny({...payload,destinationEventId:'unknown-event'});
 await deny({...payload,lines:[{...payload.lines[0],quantity:0.2}]});await deny({...payload,lines:[{sourceBatchId:'g30',quantity:0.26666684}]});await deny({...payload,lines:[{sourceBatchId:'g30',moveEntireRemaining:false}]});await deny({...payload,lines:[payload.lines[0],payload.lines[0]]});
 await refs[0].pos.update({remainingQty:0.26666685});await deny();await refs[0].pos.update({remainingQty:fixtures[0].quantity});
 await refs[0].pos.update({receivedDate:'2026-12-25'});await deny();await refs[0].pos.update({receivedDate:'2026-12-24'});
 await refs[0].pos.update({lastMovementId:'other'});await deny();await refs[0].pos.update({lastMovementId:'last-g30'});
 await refs[0].pos.update({sku:'wrong'});await deny();await refs[0].pos.update({sku:fixtures[0].sku});
 await refs[0].product.update({status:'inactive'});await deny();await refs[0].product.update({status:'active'});
 await refs[0].product.update({piecePrice:0});await deny();await refs[0].product.update({piecePrice:20});
 await refs[0].product.update({piecesPerPack:0});await deny();await refs[0].product.update({piecesPerPack:30});
 for(const qty of [1,0.00000001,0.25]){await refs[0].inventory.update({remainingQty:qty});await refs[0].pos.update({remainingQty:qty});await deny();}
 await refs[0].inventory.update({remainingQty:fixtures[0].quantity});await refs[0].pos.update({remainingQty:fixtures[0].quantity});
 await event.update({status:'closed'});await deny();await event.update({status:'active'});
 await refs[0].inventory.update({expiryDate:'2020-01-01'});await refs[0].pos.update({expiryDate:'2020-01-01'});await deny();
 await refs[0].inventory.update({expiryDate:'2099-12-31'});await refs[0].pos.update({expiryDate:'2099-12-31'});
 const review=await run(payload,uid);
 assert.equal(review.quantity,fixtures.reduce((n,f)=>n+f.quantity,0));for(const [i,f] of fixtures.entries()){const r=review.rows[i];assert.equal(r.quantity,f.quantity);assert.equal(r.available,f.quantity);assert.equal(r.after,0);assert.equal(r.estimatedPieces,f.estimate);assert.equal(r.piecesPerPack,f.piecesPerPack);assert.equal(r.moveEntireRemaining,true);}
 const commit={...payload,action:'warehouse_bulk_transfer',reviewDigest:review.reviewDigest,requestId:randomUUID()};
 // Both paired balances can change consistently but their new revision invalidates every reviewed line.
 await refs[0].inventory.update({remainingQty:0.2333335});await refs[0].pos.update({remainingQty:0.2333335});await deny(commit);
 await refs[0].inventory.update({remainingQty:fixtures[0].quantity});await refs[0].pos.update({remainingQty:fixtures[0].quantity});await deny(commit);
 const second=await run(payload,uid);await refs[0].product.update({piecePrice:21});await deny({...commit,reviewDigest:second.reviewDigest});
 assert.equal((await db.collection('warehouseBulkTransferRequests').get()).size,before.size);for(const [i,f] of fixtures.entries())assert.equal((await refs[i].inventory.get()).get('remainingQty'),f.quantity);
 const fresh=await run(payload,uid),request={...commit,reviewDigest:fresh.reviewDigest};
 const [a,b]=await Promise.all([run(request,uid),run(request,uid)]);assert.equal([a,b].filter(x=>!x.replayed).length,1);assert.deepEqual(a.results,b.results);assert.equal(a.quantity,review.quantity);
 await assert.rejects(run({...request,note:'changed'},uid),{code:'already-exists'});await deny({...request,requestId:randomUUID()});
 for(const [i,f] of fixtures.entries()){
  const result=a.results[i],inventory=(await refs[i].inventory.get()).data(),mirror=(await refs[i].pos.get()).data(),dest=(await db.doc('inventoryBatches/'+result.destinationBatchId).get()).data(),destPos=(await db.doc('posStockBatches/'+result.destinationBatchId).get()).data();
  assert.equal(inventory.remainingQty,0);assert.equal(mirror.remainingQty,0);assert.equal(inventory.status,'depleted');assert.equal(mirror.status,'depleted');
  assert.equal(dest.remainingQty,f.quantity);assert.equal(destPos.remainingQty,f.quantity);assert.equal(inventory.remainingQty+dest.remainingQty,f.quantity);assert.equal(dest.quantityReceived,f.quantity);assert.equal(dest.exhibitionId,event.id);assert.equal(destPos.exhibitionId,event.id);assert.equal(dest.warehouseId,'exhibition');
  assert.equal(dest.unitCost,f.unitCost);assert.equal(dest.batchNo,f.batchNo);assert.equal(dest.receivedDate,'2026-12-24');assert.equal(dest.referenceNo,'receipt-'+f.id);assert.equal(dest.expiryDate,'2099-12-31');assert.equal(dest.sourceBatchId,f.id);assert.equal(dest.sourceTransferId,result.transferId);assert.equal(result.quantity,f.quantity);assert.equal(result.estimatedPieces,f.estimate);
  const movement=await db.collection('inventoryMovements').where('sourceId','==',result.transferId).get();assert.equal(movement.size,2);assert.deepEqual(movement.docs.map(d=>d.get('quantity')),[f.quantity,f.quantity]);assert.equal(movement.docs.find(d=>d.get('type')==='warehouse_transfer_out').get('exhibitionId'),'');assert.equal(movement.docs.find(d=>d.get('type')==='warehouse_transfer_in').get('exhibitionId'),event.id);
 }
 assert.equal((await db.collection('warehouseBulkTransferRequests').get()).size,before.size+1);
});

test('binary floating residue is carried unchanged and never rounded into the displayed piece count',async()=>{
 const date=new Date(Date.now()+19800000).toISOString().slice(0,10),uid='inventory_manager';
 const qty=0.26666684000000003,sourceId='float-remnant',source=db.doc('inventoryBatches/'+sourceId),mirror=db.doc('posStockBatches/'+sourceId);
 const data={...batch,productId:'fractional-gummies-30',productName:'Synthetic gummy',sku:'G30',remainingQty:qty,quantityReceived:1,warehouseId:'store',warehouseType:'store',exhibitionId:'',unitCost:0,lastMovementId:'float-seed'};
 await source.set(data);await mirror.set(data);
 const draft={action:'warehouse_bulk_transfer_preview',source:'store',destination:'online',movementDate:date,note:'Synthetic binary residue',lines:[{sourceBatchId:sourceId,moveEntireRemaining:true}]};
 const review=await run(draft,uid);assert.equal(review.rows[0].quantity,qty);assert.equal(review.rows[0].estimatedPieces,8);
 const response=await run({...draft,action:'warehouse_bulk_transfer',reviewDigest:review.reviewDigest,requestId:randomUUID()},uid);
 assert.equal(response.quantity,qty);assert.equal((await source.get()).get('remainingQty'),0);assert.equal((await mirror.get()).get('remainingQty'),0);assert.equal((await db.doc('inventoryBatches/'+response.results[0].destinationBatchId).get()).get('remainingQty'),qty);assert.equal((await db.doc('posStockBatches/'+response.results[0].destinationBatchId).get()).get('remainingQty'),qty);
});
