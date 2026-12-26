import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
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
