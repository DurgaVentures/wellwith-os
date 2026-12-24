import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {createSalesReturn}=await import('../lib/returns/createSalesReturn.js');
initializeApp({projectId:'demo-sales-return-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['accounts','accounts','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const line={productId:'p1',productName:'Synthetic product',quantity:5,unitPrice:20,lineTotal:100,gstRate:5,unit:'pcs'};
const sale={status:'completed',channel:'store',customerId:'c1',customerName:'Synthetic Customer',saleDate:'2026-12-23',total:100,paidAmount:20,balanceDue:80,netBalanceDue:80,creditNoteAmount:0,customerCreditBalance:0,paymentMode:'Credit',items:[line]};
const batch={productId:'p1',productName:'Synthetic product',sku:'SYN',batchNo:'B',remainingQty:2,status:'active',expiryDate:'2099-01-01',warehouseType:'store',warehouseId:'store'};
async function seed(id,override={},lineOverride={}){await db.doc('sales/s'+id).set({...sale,invoiceNo:'SYN-'+id,...override,items:[{...line,...lineOverride}]});await db.doc('inventoryMovements/m'+id).set({type:'sales_out',referenceNo:'SYN-'+id,sourceId:'s'+id,batchId:'b'+id,productId:'p1',productName:'Synthetic product',sku:'SYN',quantity:5});await db.doc('inventoryBatches/b'+id).set(batch);await db.doc('posStockBatches/b'+id).set(batch);}
for(const id of ['1','2','3','4'])await seed(id);
await seed('5',{}, {stockQuantity:10});
await seed('6',{paidAmount:100,balanceDue:0,netBalanceDue:0,paymentMode:'Cash'});
const input=(extra={})=>({requestId:randomUUID(),saleId:'s1',sourceMovementId:'m1',quantity:2,returnDate:'2026-12-24',reason:'Customer changed mind',disposition:'restock',note:'Synthetic return',unitPrice:20,gstRate:5,...extra});
const run=(d,uid='manager')=>createSalesReturn.run({data:d,auth:uid?{uid}:undefined});
const get=async path=>(await db.doc(path).get()).data();
test('role, wrong source/price, excessive quantity, pack conversion and mirror mismatch denied',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing','accounts'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({sourceMovementId:'m2'}),input({unitPrice:21}),input({quantity:6}),input({saleId:'s5',sourceMovementId:'m5'})])await assert.rejects(run(d),{code:'failed-precondition'});
 await db.doc('posStockBatches/b4').update({remainingQty:1});
 await assert.rejects(run(input({saleId:'s4',sourceMovementId:'m4'})),{code:'failed-precondition'});
 assert.equal((await db.collection('salesReturns').get()).size,0);
});
test('atomic restock and credit note exactly once; canonical gross, tax and balance',async()=>{
 const d=input(),rr=await Promise.all([run(d),run(d)]);assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].returnNo,rr[1].returnNo);
 const s=await get('sales/s1');assert.equal(s.creditNoteAmount,40);assert.equal(s.balanceDue,40);assert.equal(s.netBalanceDue,40);assert.equal(s.creditNoteByProduct.p1,40);assert.equal(s.paidAmount,20);assert.equal(s.customerCreditBalance,0);
 assert.equal((await get('inventoryBatches/b1')).remainingQty,4);assert.equal((await get('posStockBatches/b1')).remainingQty,4);
 const credits=await db.collection('customerCreditNotes').get();assert.equal(credits.size,1);const v=credits.docs[0].data();assert.equal(v.totalAmount,40);assert.equal(v.taxableAmount,38.10);assert.equal(v.taxAmount,1.90);
 await assert.rejects(run({...d,quantity:1}),{code:'already-exists'});await assert.rejects(run(input({quantity:4})),{code:'failed-precondition'});
});
test('accounts quarantine creates ledger credit but no stock; paid sale retains customer credit',async()=>{
 const d=input({saleId:'s6',sourceMovementId:'m6',disposition:'quarantine',quantity:1}),r=await run(d,'accounts');assert.equal(r.saved,true);
 const s=await get('sales/s6');assert.equal(s.customerCreditBalance,20);assert.equal(s.balanceDue,0);assert.equal(s.paymentStatus,'paid');assert.equal(s.paidAmount,100);
 assert.equal((await get('inventoryBatches/b6')).remainingQty,2);assert.equal((await get('posStockBatches/b6')).remainingQty,2);
});
test('reciprocal RTO guard and prior return quantity prevent overlap; no gateway record',async()=>{
 await db.doc('rtoStockReceipts/r3').set({saleId:'s3',sourceMovementId:'m3',batchId:'b3',productId:'p1',quantity:4});
 await db.doc('rtoStockReceiptProgress/m3').set({saleId:'s3',sourceMovementId:'m3',batchId:'b3',productId:'p1',sourceQuantity:5,receivedQty:4});
 await assert.rejects(run(input({saleId:'s3',sourceMovementId:'m3'})),{code:'failed-precondition'});
 assert.equal((await get('inventoryBatches/b3')).remainingQty,2);assert.equal((await db.collection('customerReceipts').get()).size,0);
});
