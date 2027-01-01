import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordPurchaseGoodsReceipt}=await import('../lib/purchases/recordPurchaseGoodsReceipt.js');
initializeApp({projectId:'demo-grn-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['inventory','inventory_manager','active'],['cashier','cashier','active'],['accounts','accounts','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
for(const id of ['p1','p2','p3'])await db.doc('products/'+id).set({name:'Synthetic '+id,sku:id,unit:'pcs',status:'active',expiryTracking:true});
const items=[{productId:'p1',quantity:10,unitCost:20},{productId:'p2',quantity:5,unitCost:30}];
const invoice={purchaseNo:'PUR-SYN',supplierId:'s1',supplierName:'Synthetic supplier',supplierInvoiceNo:'SYN',status:'active',items,totalAmount:350,paidAmount:0,balanceDue:350,netBalanceDue:350};await db.doc('purchaseInvoices/i1').set(invoice);
const today=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));const receivedDate=today.year+'-'+today.month+'-'+today.day;
const line=(index,productId,qty,batchNo)=>({lineIndex:index,expectedProductId:productId,quantity:qty,batchNo,mfgDate:'2020-01-01',expiryDate:'2099-01-01',note:''});
const input=(extra={})=>({invoiceId:'i1',requestId:randomUUID(),warehouseId:'store',receivedDate,lines:[line(0,'p1',3,'SYN-A'),line(1,'p2',2,'SYN-B')],...extra});
const run=(d,uid='manager')=>recordPurchaseGoodsReceipt.run({data:d,auth:uid?{uid}:undefined});
const count=async name=>(await db.collection(name).get()).size;
test('role, duplicate line/batch, missing expiry, overreceipt and invalid date deny whole receipt',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','accounts','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 await assert.rejects(run(input({lines:[line(0,'p1',3,'SYN-A'),line(0,'p1',2,'SYN-B')]})),{code:'invalid-argument'});
 for(const d of [input({receivedDate:'2099-01-01'}),input({lines:[line(0,'p1',3,'SYN-A'),{...line(1,'p2',2,'SYN-B'),expiryDate:''}]}),input({lines:[line(0,'p1',3,'SYN-A'),line(1,'p2',6,'SYN-B')]}),input({lines:[line(0,'p1',3,'SYN-A'),line(1,'p3',2,'SYN-B')]})])await assert.rejects(run(d));
 for(const n of ['inventoryBatches','posStockBatches','purchaseGoodsReceipts','inventoryMovements','purchaseReceiptProgress','purchaseGoodsReceiptRequests'])assert.equal(await count(n),0);
});
test('complete mult-line receipt atomic and concurrent replay single group; financial record unchanged',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs.filter(x=>!x.replayed).length,1);assert.equal(rs[0].receiptNo,rs[1].receiptNo);assert.equal(rs[0].lines.length,2);
 for(const n of ['inventoryBatches','posStockBatches','purchaseGoodsReceipts','inventoryMovements','purchaseReceiptProgress'])assert.equal(await count(n),2);
 assert.equal(await count('purchaseGoodsReceiptRequests'),1);assert.deepEqual((await db.doc('purchaseInvoices/i1').get()).data(),invoice);
 for(const res of rs[0].lines){const b=(await db.doc('inventoryBatches/'+res.batchId).get()).data(),pos=(await db.doc('posStockBatches/'+res.batchId).get()).data();assert.equal(b.remainingQty,res.qty);assert.equal(pos.remainingQty,res.qty);assert.equal(b.warehouseId,'store');const m=(await db.doc('inventoryMovements/'+res.movementId).get()).data();assert.equal(m.goodsReceiptId,res.receiptId);assert.equal(m.quantity,res.qty);}
 await assert.rejects(run({...d,warehouseId:'online'}),{code:'already-exists'});
});
test('existing batch append preserves mirror; wrong warehouse or inconsistent pair fails whole group',async()=>{
 const g=await run(input({lines:[line(0,'p1',2,'SYN-A')]}));const batchId=g.lines[0].batchId;
 assert.equal((await db.doc('inventoryBatches/'+batchId).get()).data().remainingQty,5);assert.equal((await db.doc('posStockBatches/'+batchId).get()).data().remainingQty,5);
 await assert.rejects(run(input({warehouseId:'online',lines:[line(0,'p1',1,'SYN-A')]})),{code:'failed-precondition'});
 const firstCount=await count('purchaseGoodsReceipts');
 await db.doc('posStockBatches/'+batchId).update({remainingQty:4});
 await assert.rejects(run(input({lines:[line(1,'p2',1,'NEW-B'),line(0,'p1',1,'SYN-A')]})),{code:'failed-precondition'});
 assert.equal(await count('purchaseGoodsReceipts'),firstCount);assert.equal((await db.doc('purchaseReceiptProgress/i1_1').get()).data().receivedQty,2);
});
test('PO-linked receipt requires matching delivered quantity and exact linked progress',async()=>{
 const poInvoice={...invoice,purchaseNo:'PUR-PO',purchaseOrderId:'po1',items:[{productId:'p3',quantity:5,unitCost:20,purchaseOrderId:'po1',purchaseOrderLineIndex:0}]};await db.doc('purchaseInvoices/ipo').set(poInvoice);
 await db.doc('purchaseOrders/po1').set({items:[{productId:'p3',quantity:5}]});
 await db.doc('purchaseOrderLineProgress/po1_0').set({purchaseOrderId:'po1',lineIndex:0,orderedQty:5,receivedQty:3});
 await assert.rejects(run(input({invoiceId:'ipo',lines:[line(0,'p3',4,'PO-A')]})),{code:'failed-precondition'});
 const r=await run(input({invoiceId:'ipo',lines:[line(0,'p3',3,'PO-A')]}),'inventory');assert.equal(r.recorded,true);
 const p=(await db.doc('purchaseOrderGoodsReceiptProgress/po1_0').get()).data();assert.equal(p.receivedQty,3);assert.equal(p.purchaseInvoiceId,'ipo');
 await assert.rejects(run(input({invoiceId:'ipo',lines:[line(0,'p3',1,'PO-B')]})),{code:'failed-precondition'});
 assert.equal((await db.doc('purchaseReceiptProgress/ipo_0').get()).data().receivedQty,3);
});

test('warehouse master deactivation prevents new receipt into inactive destination',async()=>{
 await db.doc('businessSettings/warehouseLocations').set({locations:{exhibition:{id:'exhibition',status:'inactive'},store:{id:'store',status:'active'},online:{id:'online',status:'active'}}});
 const before=await count('inventoryMovements');
 await assert.rejects(run(input({warehouseId:'exhibition',lines:[line(0,'p1',1,'SYN-INACTIVE')]})),{code:'failed-precondition'});
 assert.equal(await count('inventoryMovements'),before);
});

test('damaged split retains full receipt and invoice, only saleable stock enters batches and movements',async()=>{
 const ref=db.doc('purchaseInvoices/damaged');await ref.set(invoice);
 const d=input({invoiceId:'damaged',lines:[{...line(0,'p1',4,'DAMAGE-A'),damagedQty:1},{...line(1,'p2',2,'DAMAGE-B'),damagedQty:2}]});
 for(const bad of [-1,5,0.5,'1',null])await assert.rejects(run({...d,requestId:randomUUID(),lines:[{...d.lines[0],damagedQty:bad}]}),{code:'invalid-argument'});
 const arr=await Promise.all([run(d),run(d)]);assert.equal(arr.filter(x=>!x.replayed).length,1);
 const [good,all]=arr[0].lines;
 assert.equal(good.qty,4);assert.equal(good.saleableQty,3);assert.equal(good.damagedQty,1);
 for(const c of ['inventoryBatches','posStockBatches'])assert.equal((await db.doc(c+'/'+good.batchId).get()).data().remainingQty,3);
 assert.equal((await db.doc('inventoryMovements/'+good.movementId).get()).data().quantity,3);
 const receipt=(await db.doc('purchaseGoodsReceipts/'+good.receiptId).get()).data();
 assert.equal(receipt.quantity,4);assert.equal(receipt.damagedQty,1);assert.equal(receipt.saleableQty,3);assert.equal(receipt.damageStatus,'pending_supplier_resolution');assert.equal(receipt.warehouseId,'store');assert.equal(receipt.unitCost,20);
 assert.equal(all.qty,2);assert.equal(all.saleableQty,0);assert.equal(all.damagedQty,2);assert.equal(all.batchId,'');assert.equal(all.movementId,'');
 assert.equal((await db.doc('purchaseGoodsReceipts/'+all.receiptId).get()).data().batchNo,'DAMAGE-B');
 for(const c of ['inventoryBatches','posStockBatches','inventoryMovements'])assert.equal((await db.collection(c).where('batchNo','==','DAMAGE-B').get()).size,0);
 assert.equal((await db.doc('purchaseReceiptProgress/damaged_0').get()).data().receivedQty,4);
 assert.equal((await db.doc('purchaseReceiptProgress/damaged_1').get()).data().receivedQty,2);
 assert.deepEqual((await ref.get()).data(),invoice);
 await assert.rejects(run({...d,lines:[{...d.lines[0],damagedQty:2},d.lines[1]]}),{code:'already-exists'});
 const append=await run(input({invoiceId:'damaged',lines:[{...line(0,'p1',1,'DAMAGE-A'),damagedQty:1}]}));
 assert.equal(append.lines[0].saleableQty,0);assert.equal((await db.doc('inventoryBatches/'+good.batchId).get()).data().remainingQty,3);
 assert.equal((await db.doc('purchaseReceiptProgress/damaged_0').get()).data().receivedQty,5);
});

test('receipt into an opening-closed historical batch cannot increase saleable stock or progress',async()=>{
 const ref=db.doc('purchaseInvoices/closed-batch');await ref.set(invoice);
 const initial=await run(input({invoiceId:'closed-batch',lines:[line(0,'p1',2,'CLOSED-A')]}));
 const batchId=initial.lines[0].batchId;
 for(const col of ['inventoryBatches','posStockBatches']){
  await db.doc(col+'/'+batchId).update({openingStockClosedId:'opening-test'});
  await assert.rejects(run(input({invoiceId:'closed-batch',lines:[line(0,'p1',1,'CLOSED-A')]})),/opening-stock cutover/);
  assert.equal((await db.doc('inventoryBatches/'+batchId).get()).data().remainingQty,2);
  assert.equal((await db.doc('purchaseReceiptProgress/closed-batch_0').get()).data().receivedQty,2);
  assert.deepEqual((await ref.get()).data(),invoice);
 }
});

test('verified opening epoch creates distinct warehouse/cost lots for repeat printed batch without reopening historical source',async()=>{
 const oldInvoice={...invoice,purchaseNo:'PUR-OLD',items:[{productId:'p1',quantity:10,unitCost:20}]};
 await db.doc('purchaseInvoices/epoch-old').set(oldInvoice);
 const old=await run(input({invoiceId:'epoch-old',lines:[line(0,'p1',2,'EPOCH-BATCH')]})),oldId=old.lines[0].batchId;
 const openingId=createHash('sha256').update(JSON.stringify(['all'])).digest('hex');
 for(const col of ['inventoryBatches','posStockBatches'])await db.doc(col+'/'+oldId).update({remainingQty:0,status:'depleted',openingStockClosedId:openingId});
 const master={locations:Object.fromEntries(['store','online','exhibition'].map(id=>[id,{id,type:id,status:'active'}])),channelIsolation:{version:1,status:'active',openingStockId:openingId}};
 const n1={...invoice,purchaseNo:'PUR-NEW1',items:[{productId:'p1',quantity:5,unitCost:32}],totalAmount:160,netBalanceDue:160,balanceDue:160};
 const n2={...invoice,purchaseNo:'PUR-NEW2',items:[{productId:'p1',quantity:4,unitCost:42}],totalAmount:168,netBalanceDue:168,balanceDue:168};
 await db.doc('purchaseInvoices/epoch-new1').set(n1);await db.doc('purchaseInvoices/epoch-new2').set(n2);
 const d=input({invoiceId:'epoch-new1',lines:[{...line(0,'p1',3,'EPOCH-BATCH'),damagedQty:1}]});
 await db.doc('businessSettings/warehouseLocations').set({...master,channelIsolation:{version:2,status:'active',openingStockId:openingId}});
 await assert.rejects(run(d),/routing is incomplete/);
 await db.doc('businessSettings/warehouseLocations').set(master);
 await assert.rejects(run(d),/cutover record missing/);
 await db.doc('openingStockBalances/'+openingId).set({openingId,warehouse:'all',recorded:true});
 await db.doc('businessSettings/warehouseLocations').update({'locations.store.type':'online'});
 await assert.rejects(run(d),/routing is incomplete/);
 await db.doc('businessSettings/warehouseLocations').set(master);
 const results=await Promise.all([run(d),run(d)]);assert.equal(results.filter(x=>!x.replayed).length,1);
 const a=results[0].lines[0],b=(await run(input({invoiceId:'epoch-new2',warehouseId:'online',lines:[line(0,'p1',4,'EPOCH-BATCH')]}))).lines[0];
 assert.notEqual(a.batchId,b.batchId);assert.notEqual(a.batchId,oldId);assert.notEqual(b.batchId,oldId);
 const same=(await run(input({invoiceId:'epoch-new1',lines:[line(0,'p1',2,'EPOCH-BATCH')]}))).lines[0];
 assert.notEqual(same.batchId,a.batchId);assert.notEqual(same.batchId,oldId);
 for(const col of ['inventoryBatches','posStockBatches']){
  assert.equal((await db.doc(col+'/'+oldId).get()).data().remainingQty,0);
  for(const [lot,qty,warehouse] of [[a,2,'store'],[b,4,'online'],[same,2,'store']]){
   const row=(await db.doc(col+'/'+lot.batchId).get()).data();assert.equal(row.batchNo,'EPOCH-BATCH');assert.equal(row.remainingQty,qty);assert.equal(row.warehouseId,warehouse);assert.equal(row.openingStockEpochId,openingId);
  }
 }
 for(const [lot,cost,inv] of [[a,32,'epoch-new1'],[same,32,'epoch-new1'],[b,42,'epoch-new2']]){
  const row=(await db.doc('inventoryBatches/'+lot.batchId).get()).data();assert.equal(row.unitCost,cost);assert.equal(row.purchaseInvoiceId,inv);assert.equal(row.goodsReceiptId,lot.receiptId);
 }
 assert.deepEqual((await db.doc('purchaseInvoices/epoch-new1').get()).data(),n1);
 assert.deepEqual((await db.doc('purchaseInvoices/epoch-new2').get()).data(),n2);
 assert.equal((await db.doc('purchaseReceiptProgress/epoch-new1_0').get()).data().receivedQty,5);
});

test('direct receipt into exact event uses separate lot, replay cannot switch destination and closed event rejects',async()=>{
 const openingId=createHash('sha256').update(JSON.stringify(['all'])).digest('hex');
 await db.doc('businessSettings/warehouseLocations').set({locations:Object.fromEntries(['store','online','exhibition'].map(id=>[id,{id,type:id,status:'active'}])),channelIsolation:{version:1,status:'active',openingStockId:openingId}});
 await db.doc('openingStockBalances/'+openingId).set({openingId,warehouse:'all',recorded:true});
 await db.doc('purchaseInvoices/evt').set({...invoice,purchaseNo:'PUR-EVT',items:[{productId:'p1',quantity:10,unitCost:20}],totalAmount:200});
 for(const id of ['event-a','event-b'])await db.doc('exhibitionEvents/'+id).set({eventName:id,status:'active',stockScopeVersion:1});
 const d=input({invoiceId:'evt',warehouseId:'exhibition',exhibitionId:'event-a',lines:[line(0,'p1',2,'SAME-BATCH')]});
 const a=await run(d);assert.equal(a.exhibitionId,'event-a');assert.equal((await run(d)).replayed,true);await assert.rejects(run({...d,exhibitionId:'event-b'}),{code:'already-exists'});
 const b=await run({...d,requestId:randomUUID(),exhibitionId:'event-b'});assert.notEqual(a.lines[0].batchId,b.lines[0].batchId);
 for(const [receipt,id] of [[a,'event-a'],[b,'event-b']])for(const [collection,record] of [['inventoryBatches',receipt.lines[0].batchId],['posStockBatches',receipt.lines[0].batchId],['inventoryMovements',receipt.lines[0].movementId],['purchaseGoodsReceipts',receipt.lines[0].receiptId]])assert.equal((await db.doc(collection+'/'+record).get()).get('exhibitionId'),id);
 await db.doc('exhibitionEvents/event-b').update({status:'closed'});await assert.rejects(run({...d,requestId:randomUUID(),exhibitionId:'event-b'}),{code:'failed-precondition'});
 await assert.rejects(run({...d,requestId:randomUUID(),warehouseId:'store'}),{code:'invalid-argument'});
 assert.equal((await run({...d,requestId:randomUUID(),exhibitionId:'event-a'})).exhibitionId,'event-a');
});
