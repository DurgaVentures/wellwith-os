import {test,after} from 'node:test';import assert from 'node:assert/strict';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {executeInvoiceCancellation,cancelUnpaidInvoice} from '../lib/sales/cancelUnpaidInvoice.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18597');
const db=getFirestore(initializeApp({projectId:'demo-invoice-cancel'}));after(()=>db.terminate());
const day='2026-12-26';
const period=db.doc('invoiceCorrectionPeriods/2026-12');
const input=id=>({saleId:id,invoiceNo:'EX-2026-27/'+id,reason:'Duplicate data entry; no goods or payment.',neverSupplied:true});
async function setup(id,more={},stock=8){const d=input(id),sale=db.doc('sales/'+id),batch='batch-'+id,move='out-'+id;
 await Promise.all([sale.set({invoiceNo:d.invoiceNo,channel:'exhibition',transactionChannel:'exhibition',status:'completed',paymentMode:'Credit',paymentStatus:'unpaid',paidAmount:0,total:100,balanceDue:100,netBalanceDue:100,saleDate:day,invoiceIssueDate:day,items:[{productId:'p',quantity:2,stockQuantity:2}],...more}),
 db.doc('inventoryBatches/'+batch).set({productId:'p',remainingQty:stock,unitCost:10,status:'active'}),
 db.doc('posStockBatches/'+batch).set({productId:'p',remainingQty:8,unitCost:10,status:'active'}),
 db.doc('inventoryMovements/'+move).set({sourceId:id,sourceType:'pos_sale',referenceNo:d.invoiceNo,type:'sales_out',productId:'p',batchId:batch,quantity:2,unitCost:10})]);return {d,sale,batch,move};}
test('authorized, atomic, exactly once void preserves number and original items and restores precise stock',async()=>{
 await Promise.all([db.doc('users/admin').set({role:'super_admin',status:'active'}),db.doc('users/cashier').set({role:'cashier',status:'active'}),period.set({period:'2026-12',status:'open',accountingOpen:true,taxOpen:true})]);
 const {d,sale,batch,move}=await setup('000001');
 await assert.rejects(executeInvoiceCancellation(db,'cashier',d,day),/Super administrator/);
 await assert.rejects(cancelUnpaidInvoice.run({data:d}),/Sign in/);
 await assert.rejects(executeInvoiceCancellation(db,'admin',{...d,neverSupplied:false},day),/confirm/);
 const results=await Promise.all([executeInvoiceCancellation(db,'admin',d,day),executeInvoiceCancellation(db,'admin',d,day)]);
 assert.equal(results.filter(r=>!r.alreadyCancelled).length,1);
 const after=(await sale.get()).data();assert.equal(after.status,'cancelled');assert.equal(after.invoiceNo,d.invoiceNo);assert.equal(after.total,100);assert.equal(after.balanceDue,0);assert.equal(after.netBalanceDue,0);assert.equal(after.items[0].stockQuantity,2);
 for(const col of ['inventoryBatches','posStockBatches'])assert.equal((await db.doc(col+'/'+batch).get()).data().remainingQty,10);
 const movements=await db.collection('inventoryMovements').where('sourceId','==',d.saleId).get();assert.equal(movements.size,2);const reversal=movements.docs.find(x=>x.data().type==='invoice_cancel_reversal').data();assert.equal(reversal.reversalOfMovementId,move);assert.equal(reversal.quantity,2);
 assert.equal((await db.doc('invoiceCancellationAudits/'+d.saleId).get()).data().reason,d.reason);
 for(const [n,fields,pattern] of [['000002',{paidAmount:10},/Paid/],['000003',{gstFiledAt:'filed'},/Locked/],['000004',{saleDate:'2026-11-01'},/current/],['000005',{sourceOrderId:'order'},/Linked/]]){
  const f=await setup(n,fields);await assert.rejects(executeInvoiceCancellation(db,'admin',f.d,day),pattern);assert.equal((await f.sale.get()).data().status,'completed');
 }
 const mismatch=await setup('000006',{},7);await assert.rejects(executeInvoiceCancellation(db,'admin',mismatch.d,day),/ledger/);
 const linked=await setup('000007');await db.doc('customerReceipts/linked').set({saleId:linked.d.saleId,amount:1});await assert.rejects(executeInvoiceCancellation(db,'admin',linked.d,day),/financial history/);
 const closed=await setup('000008');await period.update({taxOpen:false});await assert.rejects(executeInvoiceCancellation(db,'admin',closed.d,day),/Owner must verify/);
 assert.equal((await db.collection('invoiceCancellationAudits').get()).size,1);
});

test('opening stock closed source cannot be revived by unpaid invoice cancellation',async()=>{
 await period.update({taxOpen:true});const f=await setup('000009');
 for(const col of ['inventoryBatches','posStockBatches']){
  await db.doc(col+'/'+f.batch).update({openingStockClosedId:'opening-test'});
  await assert.rejects(executeInvoiceCancellation(db,'admin',f.d,day),/opening-stock cutover/);
  assert.equal((await f.sale.get()).data().status,'completed');
  assert.equal((await f.sale.get()).data().balanceDue,100);
  assert.equal((await db.doc('inventoryBatches/'+f.batch).get()).data().remainingQty,8);
  assert.equal((await db.collection('inventoryMovements').where('sourceId','==',f.d.saleId).get()).size,1);
 }
});

test('historical delivered shortage cannot be cancelled even after opening acknowledgment',async()=>{
 const f=await setup('000010',{stockFulfilmentStatus:'historical_fulfilled_at_opening',openingStockHistoricalReconciliationId:'reviewed',stockShortageLines:[{productId:'p',quantity:1}]});
 await assert.rejects(executeInvoiceCancellation(db,'admin',f.d,day),/Linked/);
 assert.equal((await f.sale.get()).data().status,'completed');assert.equal((await db.doc('inventoryBatches/'+f.batch).get()).data().remainingQty,8);
});
