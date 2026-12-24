import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordSupplierPayment}=await import('../lib/purchases/recordSupplierPayment.js');
initializeApp({projectId:'demo-supplier-pay-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['owner','owner','active'],['manager','manager','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('suppliers/s1').set({name:'Synthetic Supplier',status:'active'});
await db.doc('suppliers/s2').set({name:'Other Supplier',status:'active'});
const invoice={supplierId:'s1',status:'active',invoiceDate:'2026-12-20',totalAmount:100,paidAmount:20,balanceDue:80,purchaseReturnAmount:10,netBalanceDue:70,paymentStatus:'partial',items:[{productId:'synthetic',quantity:1}]};
for(const id of ['a','b','c','d','e','f'])await db.doc('purchaseInvoices/'+id).set({...invoice,purchaseNo:'PUR-'+id,supplierInvoiceNo:'SYN-'+id});
await db.doc('purchaseInvoices/other').set({...invoice,supplierId:'s2'});
await db.doc('purchaseInvoices/broken').set({...invoice,netBalanceDue:80});
await db.doc('supplierPayments/legacy').set({paymentMode:'UPI',referenceNo:' legacy  ref ',paymentNo:'SYN-LEGACY'});
const run=(data,uid='accounts')=>recordSupplierPayment.run({data,auth:uid?{uid}:undefined});
const input=(extra={})=>({supplierId:'s1',paymentDate:'2026-12-23',paymentMode:'UPI',referenceNo:'SYN-'+randomUUID(),requestId:randomUUID(),allocations:[{invoiceId:'a',amount:20}],...extra});
const data=async id=>(await db.doc('purchaseInvoices/'+id).get()).data();
test('reject unauthenticated, read-only manager, inactive profile and malformed payload',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['manager','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({referenceNo:''}),input({allocations:[{invoiceId:'a',amount:0.001}]}),input({allocations:[{invoiceId:'a',amount:20},{invoiceId:'a',amount:10}]}),input({paymentDate:'2026-02-30'}),input({paymentMode:'unknown'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await data('a')).paidAmount,20);
});
test('atomic failure on overpayment, cross-supplier or inconsistent balance and earlier date',async()=>{
 for(const second of [{invoiceId:'b',amount:71},{invoiceId:'other',amount:1},{invoiceId:'broken',amount:1}])await assert.rejects(run(input({allocations:[{invoiceId:'a',amount:10},second]})),{code:'failed-precondition'});
 await assert.rejects(run(input({paymentDate:'2026-12-19'})),{code:'failed-precondition'});
 assert.equal((await data('a')).paidAmount,20);
 assert.equal((await db.collection('supplierPayments').get()).size,1);
});
test('same request across two invoices applies once; credit and original items preserved',async()=>{
 const d=input({allocations:[{invoiceId:'a',amount:70},{invoiceId:'b',amount:30}]}),rr=await Promise.all([run(d),run(d)]);
 assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].total,100);assert.equal(rr[0].paymentNo,rr[1].paymentNo);
 const a=await data('a'),b=await data('b');
 assert.equal(a.paidAmount,90);assert.equal(a.balanceDue,10);assert.equal(a.netBalanceDue,0);assert.equal(a.paymentStatus,'partial');assert.deepEqual(a.items,invoice.items);assert.equal(a.purchaseReturnAmount,10);
 assert.equal(b.paidAmount,50);assert.equal(b.netBalanceDue,40);
 const rows=await db.collection('supplierPayments').where('paymentNo','==',rr[0].paymentNo).get();assert.equal(rows.size,2);assert.equal(rows.docs.reduce((n,x)=>n+x.data().amount,0),100);assert.equal(rows.docs.filter(x=>x.data().voucherTotal===100).length,2);
 await assert.rejects(run({...d,allocations:[{invoiceId:'a',amount:1}]}),{code:'already-exists'});
 await assert.rejects(run(input({referenceNo:d.referenceNo.toLowerCase().replace('-','- '),allocations:[{invoiceId:'c',amount:2}]}),'owner'),{code:'already-exists'});
});
test('legacy duplicates and concurrent different users with same reference denied',async()=>{
 await assert.rejects(run(input({referenceNo:'LEGACY REF',allocations:[{invoiceId:'c',amount:1}]})),{code:'already-exists'});
 const referenceNo='SHARED-SYNTHETIC';
 const rr=await Promise.allSettled([run(input({referenceNo,allocations:[{invoiceId:'c',amount:10}]})),run(input({referenceNo,allocations:[{invoiceId:'d',amount:10}]}),'owner')]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 assert.equal((await data('c')).paidAmount+(await data('d')).paidAmount,50);
});
test('concurrent cash payments cannot overpay same invoice and cash request retry is safe',async()=>{
 const d=input({paymentMode:'Cash',referenceNo:'',allocations:[{invoiceId:'e',amount:50}]});
 const rr=await Promise.allSettled([run(d),run(input({paymentMode:'Cash',referenceNo:'',allocations:[{invoiceId:'e',amount:50}]}),'owner')]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal((await data('e')).netBalanceDue,20);
 if(rr[0].status==='fulfilled')assert.equal((await run(d)).replayed,true);
});

test('oversized legacy reference review fails closed before invoice or voucher changes',async()=>{
 for(let offset=0;offset<1001;offset+=400){const batch=db.batch();for(let n=offset;n<Math.min(offset+400,1001);n++)batch.set(db.doc('supplierPayments/large-'+n),{paymentMode:'Cheque',referenceNo:'L-'+n,paymentNo:'L-'+n});await batch.commit();}
 const before=await data('f');await assert.rejects(run(input({paymentMode:'Cheque',allocations:[{invoiceId:'f',amount:1}]})),{code:'failed-precondition'});
 assert.deepEqual(await data('f'),before);assert.equal((await db.collection('supplierPayments').where('paymentMode','==','Cheque').get()).size,1001);
});
