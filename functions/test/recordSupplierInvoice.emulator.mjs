import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordSupplierInvoice}=await import('../lib/purchases/recordSupplierInvoice.js');
initializeApp({projectId:'demo-supplier-inv-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['owner','owner','active'],['manager','manager','active'],['inventory','inventory_manager','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('suppliers/s1').set({name:'Synthetic Supplier',status:'active',gstin:'SYN'});
await db.doc('suppliers/s2').set({name:'Inactive Supplier',status:'inactive'});
await db.doc('products/p1').set({name:'Synthetic product',sku:'SYN-SKU',unit:'box'});
await db.doc('purchaseInvoices/legacy').set({supplierId:'s1',supplierInvoiceNo:' legacy- 01 ',totalAmount:100});
const run=(data,uid='accounts')=>recordSupplierInvoice.run({data,auth:uid?{uid}:undefined});
const line={productId:'',productName:'Manual description',hsn:'1234',quantity:2,unitCost:10.01,gstRate:5};
const input=(extra={})=>({supplierId:'s1',supplierInvoiceNo:randomUUID(),invoiceDate:'2026-12-23',dueDate:'2026-12-30',taxType:'same',notes:'SYN',requestId:randomUUID(),items:[line],...extra});
test('access and invalid input rejected, no writes',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['manager','inventory','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({dueDate:'2026-12-22'}),input({items:[{...line,unitCost:1.001}]}),input({items:[{...line,quantity:1.5}]}),input({items:[{...line,gstRate:101}]}),input({items:[{...line,productName:''}]})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await db.collection('purchaseInvoices').get()).size,1);
});
test('manual and master lines preserve editable description and HSN, calculate exact payable once',async()=>{
 const d=input({items:[line,{...line,productId:'p1',productName:'Edited product invoice description',hsn:'5678',quantity:1,unitCost:5,gstRate:18}]});
 const rr=await Promise.all([run(d),run(d)]);assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].id,rr[1].id);
 const v=(await db.doc('purchaseInvoices/'+rr[0].id).get()).data();
 assert.equal(v.taxableTotal,25.02);assert.equal(v.totalAmount,26.92);assert.equal(v.cgstTotal,0.95);assert.equal(v.sgstTotal,0.95);
 assert.equal(v.items[0].productName,line.productName);assert.equal(v.items[0].sku,'');assert.equal(v.items[1].sku,'SYN-SKU');assert.equal(v.items[1].unit,'box');assert.equal(v.items[1].hsn,'5678');assert.equal(v.items[1].productName,'Edited product invoice description');
 assert.equal(v.paidAmount,0);assert.equal(v.balanceDue,26.92);assert.equal(v.netBalanceDue,26.92);assert.equal(v.paymentStatus,'unpaid');
 assert.equal((await db.collection('supplierPayments').get()).size,0);assert.equal((await db.collection('stockMovements').get()).size,0);
 await assert.rejects(run({...d,notes:'Changed'}),{code:'already-exists'});
});
test('legacy and concurrent equivalent invoice references cannot duplicate; inactive or missing entities denied',async()=>{
 await assert.rejects(run(input({supplierInvoiceNo:'LEGACY01'})),{code:'already-exists'});
 await assert.rejects(run(input({supplierId:'s2'})),{code:'failed-precondition'});
 await assert.rejects(run(input({items:[{...line,productId:'missing'}]})),{code:'failed-precondition'});
 const rr=await Promise.allSettled([run(input({supplierInvoiceNo:'SYN-123'})),run(input({supplierInvoiceNo:'syn 123'}),'owner')]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
});

test('oversized supplier legacy review fails closed without creating a payable',async()=>{
 await db.doc('suppliers/large').set({name:'Synthetic high volume supplier',status:'active'});
 for(let offset=0;offset<1001;offset+=400){const batch=db.batch();for(let n=offset;n<Math.min(offset+400,1001);n++)batch.set(db.doc('purchaseInvoices/large-'+n),{supplierId:'large',supplierInvoiceNo:'L-'+n,totalAmount:1});await batch.commit();}
 await assert.rejects(run(input({supplierId:'large'})),{code:'failed-precondition'});
 assert.equal((await db.collection('purchaseInvoices').where('supplierId','==','large').get()).size,1001);
});
