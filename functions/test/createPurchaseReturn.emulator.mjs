import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {createPurchaseReturn}=await import('../lib/returns/createPurchaseReturn.js');
initializeApp({projectId:'demo-purchase-return-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['inventory','inventory_manager'],['owner','owner'],['accounts','accounts']])await db.doc('users/'+uid).set({role,status:'active'});
const inv={status:'active',supplierId:'supplier',supplierName:'Synthetic supplier',purchaseNo:'PUR-SYN',supplierInvoiceNo:'SYN',totalAmount:105,paidAmount:100,balanceDue:5,purchaseReturnAmount:0,netBalanceDue:5,taxType:'same',items:[{productId:'p1',quantity:10,unitCost:10,gstRate:5,unit:'pcs'}]};
async function seed(i){await db.doc('purchaseInvoices/i'+i).set(inv);const batch={productId:'p1',productName:'Synthetic product',sku:'SYN',batchNo:'SYN-'+i,remainingQty:5,status:'active',warehouseType:'store',warehouseId:'store',expiryDate:'2099-01-01',purchaseInvoiceId:'i'+i,supplierId:'supplier',goodsReceiptId:'r'+i,unitCost:10};await db.doc('inventoryBatches/b'+i).set(batch);await db.doc('posStockBatches/b'+i).set(batch);await db.doc('purchaseGoodsReceipts/r'+i).set({purchaseInvoiceId:'i'+i,batchId:'b'+i,productId:'p1',lineIndex:0,quantity:5,receivedDate:'2026-12-23'});}
for(const i of ['1','2','3'])await seed(i);
const get=async p=>(await db.doc(p).get()).data();
const input=(extra={})=>({requestId:randomUUID(),batchId:'b1',invoiceId:'i1',receiptId:'r1',quantity:2,returnDate:'2026-12-24',reason:'Quality rejection',supplierReference:'SYN',note:'Synthetic return',unitCost:10,gstRate:5,...extra});
const run=(d,uid='inventory')=>createPurchaseReturn.run({data:d,auth:uid?{uid}:undefined});
test('role, wrong receipt, cost, quantity and mirror mismatch denied atomically',async()=>{await assert.rejects(run(input(),''),{code:'unauthenticated'});await assert.rejects(run(input(),'accounts'),{code:'permission-denied'});for(const d of [input({receiptId:'r2'}),input({unitCost:11}),input({quantity:6})])await assert.rejects(run(d),{code:'failed-precondition'});await db.doc('posStockBatches/b2').update({remainingQty:4});await assert.rejects(run(input({batchId:'b2',invoiceId:'i2',receiptId:'r2'})),{code:'failed-precondition'});assert.equal((await db.collection('purchaseReturns').get()).size,0);});
test('concurrent same request creates exactly one debit note and preserves paid/balance and supplier credit',async()=>{const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs.filter(x=>!x.replayed).length,1);assert.equal(rs[0].returnNo,rs[1].returnNo);assert.equal((await get('inventoryBatches/b1')).remainingQty,3);assert.equal((await get('posStockBatches/b1')).remainingQty,3);const p=await get('purchaseInvoices/i1');assert.equal(p.purchaseReturnAmount,21);assert.equal(p.netBalanceDue,-16);assert.equal(p.paidAmount,100);assert.equal(p.balanceDue,5);assert.equal((await db.collection('supplierDebitNotes').get()).size,1);await assert.rejects(run({...d,quantity:1}),{code:'already-exists'});await run(input({quantity:3}));assert.equal((await get('inventoryBatches/b1')).remainingQty,0);assert.equal((await get('purchaseInvoices/i1')).purchaseReturnAmount,52.5);});
test('existing receipt total and accounting divergence fail closed, no payment',async()=>{await db.doc('purchaseGoodsReceipts/r3').update({quantity:1});await assert.rejects(run(input({batchId:'b3',invoiceId:'i3',receiptId:'r3'})),{code:'failed-precondition'});assert.equal((await get('inventoryBatches/b3')).remainingQty,5);assert.equal((await db.collection('supplierPayments').get()).size,0);});

test('existing debit-note amount match is insufficient when canonical return link is corrupted',async()=>{
 const n=input({quantity:1,batchId:'b3',invoiceId:'i3',receiptId:'r3'});await db.doc('purchaseGoodsReceipts/r3').update({quantity:5});
 await run(n);
 const debit=(await db.collection('supplierDebitNotes').where('purchaseInvoiceId','==','i3').get()).docs[0];
 await debit.ref.update({purchaseReturnId:'wrong'});
 const before=(await get('inventoryBatches/b3')).remainingQty;
 await assert.rejects(run(input({batchId:'b3',invoiceId:'i3',receiptId:'r3',quantity:1})),{code:'failed-precondition'});
 assert.equal((await get('inventoryBatches/b3')).remainingQty,before);
 assert.equal((await run(n)).replayed,true);
});

test('damaged received units cannot increase source batch return and debit limit',async()=>{
 await seed('4');await db.doc('purchaseGoodsReceipts/r4').update({saleableQty:2,damagedQty:3});
 const request=input({batchId:'b4',invoiceId:'i4',receiptId:'r4',quantity:3});
 await assert.rejects(run(request),{code:'failed-precondition'});
 assert.equal((await get('inventoryBatches/b4')).remainingQty,5);assert.equal((await get('purchaseInvoices/i4')).purchaseReturnAmount,0);
 await run({...request,requestId:randomUUID(),quantity:2});assert.equal((await get('inventoryBatches/b4')).remainingQty,3);
 await assert.rejects(run({...request,requestId:randomUUID(),quantity:1}),{code:'failed-precondition'});
});

test('event-scoped supplier return binds receipt and inventory mirror; closed event fails closed',async()=>{
 await seed('event');
 const scope={warehouseId:'exhibition',warehouseType:'exhibition',exhibitionId:'event-a',exhibitionName:'Event A'};
 for(const collection of ['inventoryBatches','posStockBatches'])await db.doc(collection+'/bevent').update(scope);
 await db.doc('purchaseGoodsReceipts/revent').update(scope);
 await db.doc('exhibitionEvents/event-a').set({stockScopeVersion:1,status:'active'});
 const d=input({batchId:'bevent',invoiceId:'ievent',receiptId:'revent',quantity:1});
 await db.doc('posStockBatches/bevent').update({exhibitionId:'event-b'});await assert.rejects(run(d),{code:'failed-precondition'});
 await db.doc('posStockBatches/bevent').update({exhibitionId:'event-a'});await db.doc('purchaseGoodsReceipts/revent').update({exhibitionId:'event-b'});await assert.rejects(run(d),{code:'failed-precondition'});
 await db.doc('purchaseGoodsReceipts/revent').update({exhibitionId:'event-a'});
 await run(d);assert.equal((await get('inventoryBatches/bevent')).remainingQty,4);const r=(await db.collection('purchaseReturns').where('purchaseInvoiceId','==','ievent').get()).docs[0].data();assert.equal(r.exhibitionId,'event-a');assert.equal((await get('inventoryMovements/'+r.inventoryMovementId)).exhibitionId,'event-a');
 await db.doc('exhibitionEvents/event-a').update({status:'closed'});await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});assert.equal((await get('inventoryBatches/bevent')).remainingQty,4);assert.equal((await run(d)).replayed,true);
});
