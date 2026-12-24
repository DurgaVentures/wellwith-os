import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {convertPurchaseOrderInvoice}=await import('../lib/purchases/convertPurchaseOrderInvoice.js');
initializeApp({projectId:'demo-po-invoice-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['inventory','inventory_manager'],['owner','owner'],['accounts','accounts']])await db.doc('users/'+uid).set({role,status:'active'});
await db.doc('suppliers/s1').set({name:'Synthetic supplier',status:'active'});
const stamp=new Timestamp(100,200000),po={poNo:'PO-12345678',status:'issued',supplierId:'s1',supplierName:'Synthetic supplier',supplierGstin:'SYN',orderDate:'2026-12-23',items:[{productId:'p1',productName:'Synthetic product',sku:'SYN',hsn:'1234',unit:'pcs',quantity:2,unitCost:10,gstRate:5}],updatedAt:stamp,revisionCount:0,receivedQty:0};
for(const id of ['o1','o2','o3'])await db.doc('purchaseOrders/'+id).set({...po,poNo:'PO-'+id});
await db.doc('purchaseInvoices/legacy').set({supplierId:'s1',supplierInvoiceNo:'Legacy-001'});
const line={productId:'p1',quantity:2,unitCost:11,gstRate:5};
const input=(extra={})=>({requestId:randomUUID(),orderId:'o1',version:{updatedSeconds:100,updatedNanos:200000,revisionCount:0},supplierInvoiceNo:'SYN-'+randomUUID(),invoiceDate:'2026-12-23',dueDate:'2026-12-30',taxType:'same',items:[line],acknowledgeVariance:true,varianceReason:'Synthetic supplier price change',...extra});
const run=(d,uid='inventory')=>convertPurchaseOrderInvoice.run({data:d,auth:uid?{uid}:undefined});
test('roles, stale version, wrong line or date and unacknowledged variance are denied',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});await assert.rejects(run(input(),'accounts'),{code:'permission-denied'});
 await assert.rejects(run(input({dueDate:'2026-12-22'})),{code:'invalid-argument'});
 for(const d of [input({items:[{...line,quantity:1}]}),input({items:[{...line,productId:'wrong'}]}),input({acknowledgeVariance:false}),input({version:{...input().version,updatedNanos:300000}})])await assert.rejects(run(d),{code:'failed-precondition'});
 assert.equal((await db.collection('purchaseInvoices').get()).size,1);
});
test('one unpaid invoice and immutable variance snapshot; idempotent exact request',async()=>{
 const d=input(),rr=await Promise.all([run(d),run(d)]);assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].invoiceId,rr[1].invoiceId);
 const v=(await db.doc('purchaseInvoices/'+rr[0].invoiceId).get()).data();assert.equal(v.totalAmount,23.1);assert.equal(v.balanceDue,23.1);assert.equal(v.paidAmount,0);assert.equal(v.netBalanceDue,23.1);assert.equal(v.cgstTotal,0.55);assert.equal(v.sgstTotal,0.55);assert.equal(v.items[0].purchaseOrderLineIndex,0);assert.equal(v.items[0].poUnitCost,10);assert.equal(v.poVariance.status,'accepted');assert.equal(v.poVariance.lines[0].invoiceUnitCost,11);
 const p=(await db.doc('purchaseOrders/o1').get()).data();assert.equal(p.linkedPurchaseInvoiceId,rr[0].invoiceId);assert.equal(p.status,'issued');assert.equal(p.receivedQty,0);
 await assert.rejects(run({...d,varianceReason:'Different reason'}),{code:'already-exists'});
 await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await db.collection('supplierPayments').get()).size,0);assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('legacy normalized duplicate and concurrent supplier references across POs cannot create duplicate payable',async()=>{
 await assert.rejects(run(input({orderId:'o2',supplierInvoiceNo:'legacy001'})),{code:'already-exists'});
 const rr=await Promise.allSettled([run(input({orderId:'o2',supplierInvoiceNo:'SHARED-10'})),run(input({orderId:'o3',supplierInvoiceNo:'shared 10'}),'owner')]);assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
});


test('PO conversion and Supplier Ledger creation share the same atomic supplier-reference key',async()=>{
 await db.doc('purchaseOrders/o4').set({...po,poNo:'PO-o4'});
 const {recordSupplierInvoice}=await import('../lib/purchases/recordSupplierInvoice.js');
 const before=(await db.collection('purchaseInvoices').get()).size;
 const receipt={supplierId:'s1',supplierInvoiceNo:' cross-module 01 ',invoiceDate:'2026-12-23',dueDate:'2026-12-30',taxType:'same',notes:'Synthetic',requestId:randomUUID(),items:[{productId:'',productName:'Synthetic manual invoice',hsn:'',quantity:1,unitCost:11,gstRate:5}]};
 const rr=await Promise.allSettled([run(input({orderId:'o4',supplierInvoiceNo:'CROSS-MODULE-01'})),recordSupplierInvoice.run({data:receipt,auth:{uid:'accounts'}})]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 assert.equal((await db.collection('purchaseInvoices').get()).size,before+1);
 const order=await db.doc('purchaseOrders/o4').get();assert.equal(Boolean(order.get('linkedPurchaseInvoiceId')),rr[0].status==='fulfilled');
});
