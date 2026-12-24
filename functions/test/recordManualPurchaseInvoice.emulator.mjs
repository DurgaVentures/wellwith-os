import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordManualPurchaseInvoice}=await import('../lib/purchases/recordManualPurchaseInvoice.js');
const {recordSupplierInvoice}=await import('../lib/purchases/recordSupplierInvoice.js');
const {editPurchaseInvoiceMetadata}=await import('../lib/purchases/editPurchaseInvoiceMetadata.js');
initializeApp({projectId:'demo-purchase-invoice-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['inventory','inventory_manager','active'],['owner','owner','active'],['accounts','accounts','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('suppliers/s1').set({name:'Synthetic supplier',status:'active',gstin:'SYNTHETIC'});
await db.doc('suppliers/s2').set({name:'Inactive supplier',status:'inactive'});
await db.doc('products/p1').set({name:'Synthetic product',sku:'SYN',unit:'pcs',status:'active'});
await db.doc('products/p2').set({name:'Inactive product',status:'inactive'});
const run=(d,uid='manager')=>recordManualPurchaseInvoice.run({data:d,auth:uid?{uid}:undefined});
const input=(extra={})=>({requestId:randomUUID(),supplierId:'s1',supplierInvoiceNo:'SYN/01',invoiceDate:'2026-12-24',dueDate:'2027-01-24',taxType:'same',notes:'Synthetic',items:[{productId:'p1',quantity:3,unitCost:10.01,gstRate:5}],...extra});
test('deny unauthorized, invalid supplier/product/date, and spoofed money/metadata',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['accounts','cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({supplierInvoiceNo:'---'}),input({invoiceDate:'2026-02-30'}),input({dueDate:'2020-01-01'}),input({taxType:'other'}),input({totalAmount:1}),input({items:[{productId:'p1',quantity:0,unitCost:1,gstRate:5}]}),input({items:[{productId:'p1',quantity:1,unitCost:1,gstRate:5,productName:'Fake'}]})])await assert.rejects(run(d),{code:'invalid-argument'});
 for(const d of [input({supplierId:'s2'}),input({items:[{productId:'p2',quantity:1,unitCost:1,gstRate:5}]})])await assert.rejects(run(d),{code:'failed-precondition'});
 assert.equal((await db.collection('purchaseInvoices').get()).size,0);
});
test('exact line paise and CGST/SGST, atomic concurrent retry, no stock or payment',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs[0].id,rs[1].id);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const p=(await db.doc('purchaseInvoices/'+rs[0].id).get()).data();
 assert.equal(p.taxableTotal,30.03);assert.equal(p.cgstTotal,0.75);assert.equal(p.sgstTotal,0.75);assert.equal(p.totalAmount,31.53);
 assert.equal(p.netBalanceDue,31.53);assert.equal(p.paidAmount,0);assert.equal(p.paymentStatus,'unpaid');assert.equal(p.items[0].productName,'Synthetic product');
 await assert.rejects(run({...d,items:[{productId:'p1',quantity:4,unitCost:10.01,gstRate:5}]}),{code:'already-exists'});
 for(const coll of ['inventoryBatches','posStockBatches','purchaseGoodsReceipts','supplierPayments'])assert.equal((await db.collection(coll).get()).size,0);
});
test('normalized legacy duplicate denied, inter-state total only IGST',async()=>{
 await db.doc('purchaseInvoices/legacy').set({supplierId:'s1',supplierInvoiceNo:'LEG-ACY 5',status:'active'});
 await assert.rejects(run(input({supplierInvoiceNo:'legacy/5'})),{code:'already-exists'});
 const r=await run(input({supplierInvoiceNo:'SYN-02',taxType:'inter'}),'inventory');const p=(await db.doc('purchaseInvoices/'+r.id).get()).data();
 assert.equal(p.cgstTotal,0);assert.equal(p.sgstTotal,0);assert.equal(p.igstTotal,1.5);assert.equal(p.totalAmount,31.53);
});

test('manual purchase and Supplier Ledger race share canonical supplier reference, one payable',async()=>{
 const a=input({supplierInvoiceNo:'CROSS / 1'}),b={...a,requestId:randomUUID(),supplierInvoiceNo:'cross-1',items:a.items.map(x=>({...x,productName:'Synthetic product',hsn:''}))};
 const rr=await Promise.allSettled([run(a,'inventory'),recordSupplierInvoice.run({data:b,auth:{uid:'accounts'}})]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 const found=(await db.collection('purchaseInvoices').get()).docs.filter(x=>String(x.data().supplierInvoiceNo).replace(/[^a-zA-Z0-9]/g,'').toUpperCase()==='CROSS1');assert.equal(found.length,1);
});
test('metadata reference correction and concurrent manual invoice creation cannot both acquire same key',async()=>{
 const old={supplierInvoiceNo:'EDIT-OLD',invoiceDate:'2026-12-24',dueDate:'2027-01-24',notes:'Synthetic'};
 const ref=db.doc('purchaseInvoices/metadata-legacy');await ref.set({...old,purchaseNo:'PUR-META',supplierId:'s1',status:'active',totalAmount:100,paidAmount:0,balanceDue:100,netBalanceDue:100,items:[]});
 const metadata={...old,supplierInvoiceNo:'EDIT-NEW'},create=input({supplierInvoiceNo:'edit / new'});
 const rr=await Promise.allSettled([editPurchaseInvoiceMetadata.run({data:{invoiceId:ref.id,requestId:randomUUID(),before:old,metadata,reason:'Synthetic typo'},auth:{uid:'accounts'}}),run(create,'inventory')]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 const found=(await db.collection('purchaseInvoices').get()).docs.filter(x=>String(x.data().supplierInvoiceNo).replace(/[^a-zA-Z0-9]/g,'').toUpperCase()==='EDITNEW');assert.equal(found.length,1);
});
