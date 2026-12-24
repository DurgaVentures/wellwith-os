import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordRtoStockReceipt}=await import('../lib/inventory/recordRtoStockReceipt.js');
initializeApp({projectId:'demo-rto-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['inventory','inventory_manager'],['owner','owner'],['accounts','accounts']])await db.doc('users/'+uid).set({role,status:'active'});
const batch={productId:'p1',productName:'Synthetic product',sku:'SYN',batchNo:'B-SYN',warehouseId:'online',warehouseType:'online',expiryDate:'2099-01-01',remainingQty:2,status:'active'};
for(const id of ['1','2','3','4']){
 await db.doc('sales/s'+id).set({channel:'online',status:'completed',invoiceNo:'SYN-'+id,total:50});
 await db.doc('dispatchOrders/d'+id).set({saleId:'s'+id,invoiceNo:'SYN-'+id,status:'returned',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'});
 await db.doc('inventoryMovements/m'+id).set({type:'sales_out',sourceId:'s'+id,referenceNo:'SYN-'+id,batchId:'b'+id,productId:'p1',productName:'Synthetic product',sku:'SYN',quantity:5});
 await db.doc('inventoryBatches/b'+id).set(batch);await db.doc('posStockBatches/b'+id).set(batch);
}
const run=(d,uid='inventory')=>recordRtoStockReceipt.run({data:d,auth:uid?{uid}:undefined});
const input=(extra={})=>({requestId:randomUUID(),dispatchId:'d1',sourceMovementId:'m1',quantity:2,condition:'sealed_intact',disposition:'saleable',receivedDate:'2026-12-24',remarks:'Synthetic returned item',...extra});
test('unauthorized, wrong sale allocation, condition, excessive quantity and mismatch denied',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});await assert.rejects(run(input(),'accounts'),{code:'permission-denied'});
 for(const d of [input({sourceMovementId:'m2'}),input({condition:'damaged'}),input({quantity:6})])await assert.rejects(run(d),{code:'failed-precondition'});
 await db.doc('posStockBatches/b4').update({remainingQty:1});
 await assert.rejects(run(input({dispatchId:'d4',sourceMovementId:'m4'})),{code:'failed-precondition'});assert.equal((await db.collection('rtoStockReceipts').get()).size,0);
});
test('saleable RTO atomically increments both mirrors exactly once',async()=>{
 const d=input(),rr=await Promise.all([run(d),run(d)]);assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].receiptId,rr[1].receiptId);
 assert.equal((await db.doc('inventoryBatches/b1').get()).data().remainingQty,4);assert.equal((await db.doc('posStockBatches/b1').get()).data().remainingQty,4);assert.equal((await db.doc('rtoStockReceiptProgress/m1').get()).data().receivedQty,2);
 await assert.rejects(run({...d,quantity:1}),{code:'already-exists'});await assert.rejects(run(input({quantity:4})),{code:'failed-precondition'});
});
test('quarantine records no stock change; damaged or expired cannot become saleable',async()=>{
 await db.doc('dispatchOrders/d2').update({rtoReceivedCondition:'damaged',rtoStockDisposition:'quarantine'});
 const d=input({dispatchId:'d2',sourceMovementId:'m2',condition:'damaged'});
 await assert.rejects(run(d),{code:'failed-precondition'});
 const r=await run({...d,disposition:'quarantine'});assert.equal(r.saved,true);
 assert.equal((await db.doc('inventoryBatches/b2').get()).data().remainingQty,2);assert.equal((await db.doc('posStockBatches/b2').get()).data().remainingQty,2);
});
test('sales-return overlap cannot increase stock twice; RTO does not create payable or credit note',async()=>{
 await db.doc('salesReturns/return3').set({sourceMovementId:'m3',saleId:'s3',batchId:'b3',productId:'p1',quantity:4});
 await db.doc('salesReturnProgress/m3').set({originalMovementId:'m3',saleId:'s3',sourceQuantity:5,batchId:'b3',productId:'p1',returnedQty:4});
 await assert.rejects(run(input({dispatchId:'d3',sourceMovementId:'m3'})),{code:'failed-precondition'});
 assert.equal((await db.doc('inventoryBatches/b3').get()).data().remainingQty,2);assert.equal((await db.collection('customerCreditNotes').get()).size,0);
});


test('same source sale return and RTO race cannot restock more than original allocation',async()=>{
 const {createSalesReturn}=await import('../lib/returns/createSalesReturn.js');
 await db.doc('sales/s5').set({channel:'online',status:'completed',invoiceNo:'SYN-5',customerId:'c1',saleDate:'2026-12-23',total:50,paidAmount:0,balanceDue:50,netBalanceDue:50,creditNoteAmount:0,customerCreditBalance:0,paymentMode:'Credit',items:[{productId:'p1',productName:'Synthetic product',quantity:5,unitPrice:10,lineTotal:50,gstRate:5,unit:'pcs'}]});
 await db.doc('dispatchOrders/d5').set({saleId:'s5',invoiceNo:'SYN-5',status:'returned',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'});
 await db.doc('inventoryMovements/m5').set({type:'sales_out',sourceId:'s5',referenceNo:'SYN-5',batchId:'b5',productId:'p1',productName:'Synthetic product',sku:'SYN',quantity:5});
 await db.doc('inventoryBatches/b5').set(batch);await db.doc('posStockBatches/b5').set(batch);
 const ret={requestId:randomUUID(),saleId:'s5',sourceMovementId:'m5',quantity:3,returnDate:'2026-12-24',reason:'Customer changed mind',disposition:'restock',note:'Synthetic cross-path return',unitPrice:10,gstRate:5};
 const results=await Promise.allSettled([run(input({dispatchId:'d5',sourceMovementId:'m5',quantity:3})),createSalesReturn.run({data:ret,auth:{uid:'owner'}})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='failed-precondition').length,1);
 assert.equal((await db.doc('inventoryBatches/b5').get()).get('remainingQty'),5);
 assert.equal((await db.doc('posStockBatches/b5').get()).get('remainingQty'),5);
 const rto=(await db.doc('rtoStockReceiptProgress/m5').get()).get('receivedQty')??0;
 const salesReturn=(await db.doc('salesReturnProgress/m5').get()).get('returnedQty')??0;
 assert.equal(rto+salesReturn,3);
});
